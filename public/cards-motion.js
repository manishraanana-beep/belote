// Fluidité des cartes : render() reconstruit l'écran (innerHTML), donc une carte qui change de place
// sautait. snapshot() mémorise la position visible avant, play() anime l'ancienne vers la nouvelle
// (propriété `translate`, qui se compose avec le `transform` final de la carte).
// L'arrivée d'une carte au centre reste gérée par animateTrick (non modifié).
import { state } from "./store.js";

const MAIN_MS = 280; // la main se resserre
const TRI_MS = 320; // tri de la main (même cartes, autre ordre)
const EASE = "cubic-bezier(.22,.61,.36,1)";
const snap = { hand: new Map(), trick: new Map() };
const handSlides = new WeakMap();
export const desktopCards = () => matchMedia("(min-width: 900px) and (hover: hover) and (pointer: fine)").matches;

// Positions de mise en page, indépendantes de l'animation en cours ou du survol.
// Sur ordinateur, une mise à jour du score ne doit jamais relancer le mouvement.
const handLayout = el => {
  const r = el.parentElement.getBoundingClientRect();
  const css = getComputedStyle(el);
  return [Math.round(r.left), Math.round(r.top), el.offsetLeft, el.offsetTop,
    el.offsetWidth, el.offsetHeight, css.getPropertyValue("--o"), css.getPropertyValue("--y")].join("|");
};

const center = (el) => {
  const r = el.getBoundingClientRect();
  return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
};
const trickKey = (el) => `${/p\d/.exec(el.className)?.[0] ?? ""}:${el.querySelector("img")?.alt ?? ""}`;

// À appeler juste avant app.innerHTML = html. getBoundingClientRect inclut l'animation en cours :
// une carte en plein mouvement repart donc de sa position actuelle.
export function snapshot(stable = false) {
  snap.hand.clear();
  snap.trick.clear();
  for (const el of document.querySelectorAll(".hand .hcard")) {
    const c = center(el);
    if (c && el.dataset.card) snap.hand.set(el.dataset.card, stable ? { ...c, layout: handLayout(el) } : c);
  }
  for (const el of document.querySelectorAll(".trick:not(.collecting) .tcard")) {
    const c = center(el);
    if (c) snap.trick.set(trickKey(el), c);
  }
}

const slide = (el, from, ms, stable = false) => {
  if (stable) {
    if (from.layout === handLayout(el)) return;
    handSlides.get(el)?.cancel();
  }
  const to = center(el);
  if (!to) return;
  const dx = from.x - to.x,
    dy = from.y - to.y;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  const anim = el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }], { duration: ms, easing: EASE });
  handSlides.set(el, anim);
  el.style.willChange = "translate";
  anim.onfinish = anim.oncancel = () => {
    if (handSlides.get(el) === anim) {
      handSlides.delete(el);
      el.style.removeProperty("will-change");
    }
  };
};

// À appeler juste après app.innerHTML = html.
export function play(stable = false) {
  if (!snap.hand.size && !snap.trick.size) return;
  if (document.body.classList.contains("calm") || state?.player?.settings?.animations === false) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const hand = document.querySelector(".hand");
  if (hand && !hand.classList.contains("dealing")) {
    const cards = [...hand.querySelectorAll(".hcard")];
    const sameSet = cards.length === snap.hand.size && cards.every((el) => snap.hand.has(el.dataset.card));
    for (const el of cards) {
      const from = snap.hand.get(el.dataset.card);
      if (from) slide(el, from, sameSet ? TRI_MS : MAIN_MS, stable);
    }
  }
  if (!stable && !document.querySelector(".trick.collecting")) {
    for (const el of document.querySelectorAll(".trick .tcard")) {
      const from = snap.trick.get(trickKey(el));
      if (from) slide(el, from, MAIN_MS);
    }
  }
}

// Carte refusée : petite secousse horizontale (200 ms).
export function shake(el) {
  if (!el || document.body.classList.contains("calm") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.animate({ translate: ["0px 0px", "-6px 0px", "6px 0px", "-3px 0px", "0px 0px"] }, { duration: 200, easing: EASE });
}


// Les éléments animés ne doivent pas être retirés du document lors d'un changement
// de tour, d'un ACK websocket, d'une annonce ou d'un rafraîchissement du profil.
// Le nouvel HTML fournit le reste de l'interface ; les ancres et cartes sont conservées.
const direct = (node, selector) => Array.from(node?.children ?? []).find(el => el.matches(selector));
export function replaceChildrenKeeping(parent, fresh, pairs = []) {
  const map = new Map(pairs.filter(([next, old]) => next && old));
  const retained = new Set(map.values());
  for (const node of Array.from(parent.childNodes)) if (!retained.has(node)) node.remove();
  let cursor = parent.firstChild;
  for (const incoming of Array.from(fresh.childNodes)) {
    const kept = map.get(incoming);
    const node = kept || incoming;
    if (node !== cursor) parent.insertBefore(node, cursor);
    cursor = node.nextSibling;
  }
}
export function reconcileCardNodes(parent, fresh, isTrick = false) {
  const byCard = new Map(Array.from(parent.children).map(el => [el.dataset.card, el]));
  const pairs = [];
  for (const next of Array.from(fresh.children)) {
    const old = byCard.get(next.dataset.card);
    if (!old) continue;
    // Le nœud réel et sa suite d'animation restent intacts. Les classes "seen" et
    // "flying" sont propres à l'animation d'arrivée, pas à l'état réseau.
    const flying = isTrick && old.classList.contains("flying");
    const seen = isTrick && old.classList.contains("seen");
    old.className = next.className;
    if (flying) old.classList.add("flying");
    if (seen) old.classList.add("seen");
    for (const attr of ["aria-label","aria-pressed"]) {
      const value = next.getAttribute(attr);
      if (value !== null) old.setAttribute(attr, value);
      else old.removeAttribute(attr);
    }
    pairs.push([next, old]);
  }
  parent.className = fresh.className;
  replaceChildrenKeeping(parent, fresh, pairs);
}
export function patchDesktopGame(current, fresh, beforeCollect) {
  const oldArena = direct(current, ".arena"), newArena = direct(fresh, ".arena");
  const oldDock = direct(current, ".dock"), newDock = direct(fresh, ".dock");
  const oldCenter = direct(oldArena, ".center"), newCenter = direct(newArena, ".center");
  const oldHand = direct(oldDock, ".hand"), newHand = direct(newDock, ".hand");
  if (!oldArena || !newArena || !oldDock || !newDock || !oldCenter || !newCenter || !oldHand || !newHand) return false;

  const oldTrick = direct(oldCenter, ".trick"), newTrick = direct(newCenter, ".trick");
  if (oldTrick && newTrick) {
    const oldCollecting = oldTrick.classList.contains("collecting");
    const newCollecting = newTrick.classList.contains("collecting");
    if (!oldCollecting && newCollecting) beforeCollect?.(oldTrick);
    reconcileCardNodes(oldTrick, newTrick, true);
    replaceChildrenKeeping(oldCenter, newCenter, [[newTrick,oldTrick]]);
  } else {
    replaceChildrenKeeping(oldCenter, newCenter);
  }
  reconcileCardNodes(oldHand, newHand);
  replaceChildrenKeeping(oldDock, newDock, [[newHand,oldHand]]);
  const oldFelt = direct(oldArena,".felt"), newFelt = direct(newArena,".felt");
  replaceChildrenKeeping(oldArena, newArena, [[newFelt,oldFelt],[newCenter,oldCenter]]);
  const oldAmbient = direct(current,".ambient"), newAmbient = direct(fresh,".ambient");
  current.className = fresh.className;
  replaceChildrenKeeping(current, fresh, [[newAmbient,oldAmbient],[newArena,oldArena],[newDock,oldDock]]);
  return true;
}
