// Session : le jeton renvoyé par le serveur (en-tête X-Session-Token) est gardé et renvoyé en Authorization, ce qui évite de
// dépendre du cookie (web view iPad/iPhone qui ne le conserve pas toujours : retour à l'écran de connexion).
const SESSION_KEY = "beloteSession";
// Adresse publique des liens partagés (WhatsApp, parrainage, invitations) : l'app mobile charge le site depuis l'adresse
// technique de Railway, qu'on ne veut pas montrer aux joueurs.
const siteOrigin = () => (/\.up\.railway\.app$/.test(location.hostname) ? "https://www.beloteprestige.com" : location.origin);
let authTokenSeq = 0; // incrémenté à chaque jeton reçu d'une réponse /api/auth/*
let authBusy = 0; // connexions / inscriptions / déconnexions en cours : on ne se reconnecte pas avant leur fin
const sessionToken = () => {
  try {
    return localStorage.getItem(SESSION_KEY) || "";
  } catch {
    return "";
  }
};
{
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const tok = sessionToken();
    let sameOrigin = false;
    try {
      sameOrigin = new URL(typeof input === "string" ? input : input.url, location.href).origin === location.origin;
    } catch {}
    if (tok && sameOrigin && typeof input === "string") {
      const h = init?.headers instanceof Headers ? Object.fromEntries(init.headers) : { ...(init?.headers ?? {}) };
      // Ne jamais remplacer une autorisation déjà fournie (clé du back-office, par exemple).
      if (!Object.keys(h).some((k) => k.toLowerCase() === "authorization")) init = { ...init, headers: { ...h, Authorization: `Bearer ${tok}` } };
    }
    const seqAtStart = authTokenSeq;
    const isAuth = sameOrigin && /\/api\/auth\//.test(typeof input === "string" ? input : input.url);
    if (isAuth) authBusy++;
    let r;
    try {
      r = await nativeFetch(input, init);
    } finally {
      if (isAuth) setTimeout(() => authBusy--, 150); // laisse le temps à adopt() de s'exécuter avant la reconnexion
    }
    const nt = sameOrigin ? r.headers.get("X-Session-Token") : null;
    try {
      const path = new URL(typeof input === "string" ? input : input.url, location.href).pathname;
      if (/^\/api\/(session|auth\/)/.test(path)) dbg(`${path} → ${r.status} · jeton envoyé ${tok ? "oui" : "non"} · reçu ${nt ? "oui" : "non"}`);
    } catch {}
    // Un jeton reçu d'une réponse /api/auth/* (connexion) plus récente que cette requête ne doit jamais être écrasé
    // par la réponse d'un /api/session lancé avant elle (course constatée sur iPad : nouvel invité qui prend la place).
    if (nt && (isAuth || seqAtStart === authTokenSeq)) {
      if (isAuth) authTokenSeq++;
      try {
        localStorage.setItem(SESSION_KEY, nt);
      } catch {}
    } else if (nt) dbg("jeton de /api/session ignoré : un jeton plus récent existe");
    return r;
  };
}
import { cardImage, cardSrcset, cardAttrs, CARD_SIZES } from "./cards.js";
import { nextTip } from "./tips.js";
import { $, e, SUITS, SUIT_NAMES, HAND_ORDER, TRUMP_STRENGTH, PLAIN_STRENGTH, RANKS, BIDS, REACTIONS, REPORT_REASONS, fmt, coins, signed, stakeRisk, DEFAULT_RULES, isRed, amountLabel, cardName, avatarUrl, avatar, myFrame, framed, btn, suitHtml, toast, perf, cmd, api, cardSound, chime, buzz, SFX, tone, modal, closeModal, icon, readLocal, writeLocal, ask, AVATARS, STAKES, unlockAudio, when, myTz } from "./ui.js";
import { dbg, dbgInit } from "./debug-connexion.js";
import { state, setState, ws, setWs, page, setPage, authConfig, setAuthConfig, shopConfig, setShopConfig, sound, setSound, vibra, setVibra, pendingAcks } from "./store.js";
import { snapshot as snapCards, play as playCards, shake as shakeCard, desktopCards, patchDesktopGame } from "./cards-motion.js";
// Les 32 cartes sont chargées et décodées d'avance : une carte jouée s'affiche aussitôt, jamais en rectangle blanc.
const CARD_CACHE = [];
setTimeout(() => {
  for (const s of "SHDC") for (const r of ["7", "8", "9", "10", "J", "Q", "K", "A"]) {
    const img = new Image();
    img.decoding = "async";
    img.sizes = CARD_SIZES;
    img.srcset = cardSrcset(r + s); // précharge la taille adaptée à l'écran (légère ou HD)
    img.src = cardImage(r + s);
    img.decode?.().catch(() => {});
    CARD_CACHE.push(img);
  }
}, 300);

// ———————————————————————————————————————————————————————————— utilitaires

// ———————————————————————————————————————————————————————————— état local
let retry = 0,
  expectAccount = false, // connexion à l'instant : la session du compte doit être reconnue avant de rouvrir le canal
  sessionTries = 0,
  sheet = null, // menu | chat | auction | scores | lastTrick
  selected = null,
  bidAmount = null,
  lastMultiplier = 1,
  lastRenderedDeal = null,
  dealing = false,
  collection = null,
  collectedCards = new Set(), // cartes des plis déjà ramassés : jamais réaffichées au centre (évite le flash en fin de ramassage)
  lastTrickKey = null,
  collectionTimer = null,
  seenChat = 0,
  pendingInvite = null,
  cropper = null,
  bidSuit = null,
  resetToken = null,
  seenInvites = 0,
  lastReactionSeen = null,
  pendingName = null; // pseudo choisi à l'inscription, envoyé dès la nouvelle session ouverte
try {
  const raw = decodeURIComponent(location.hash.slice(1));
  if (raw.startsWith("{")) pendingInvite = JSON.parse(raw);
} catch {}

// Compare l'état précédent et le nouveau pour jouer le bon effet.
// Carte jouée pour vous : la seule carte possible, ou celle présélectionnée avant votre tour.
function autoPlay(tries = 0) {
  const t = state?.table,
    g = t?.game;
  if (!g || g.phase !== "playing") return;
  const me = t.seats.findIndex((s) => s?.id === state.player.id);
  if (g.turn !== me || sentCard?.version === g.version || playedOnDown) return;
  if (collection) return tries < 10 && setTimeout(() => autoPlay(tries + 1), 400);
  const pre = selected && g.legal.includes(selected) ? selected : null;
  if (selected && !pre) {
    selected = null;
    toast("Votre carte présélectionnée n’est pas autorisée : choisissez-en une autre");
    render();
  }
  const c = pre ?? (g.legal.length === 1 ? g.legal[0] : null);
  if (!c) return;
  selected = null;
  markSent(c, g.version);
  cmd("action", { version: g.version, action: { type: "play", card: c } });
  render();
}
function gameEffects(prevT, nextT) {
  const a = prevT?.game,
    b = nextT?.game;
  if (!b || !nextT || prevT?.id !== nextT.id) return;
  if (b.phase === "playing" && a?.version !== b.version) setTimeout(autoPlay, 500);
  const me = nextT.seats.findIndex((x) => x?.id === state?.player?.id);
  if (me < 0) return;
  if (!a) return;
  if ((b.phase === "playing" || b.phase === "bidding") && b.turn === me && (a.turn !== me || a.phase !== b.phase)) SFX.myTurn();
  if ((b.tricks?.length ?? 0) > (a.tricks?.length ?? 0) && b.deal === a.deal) {
    const w = b.tricks.at(-1)?.winner;
    if (w !== undefined && w % 2 === me % 2) setTimeout(SFX.trickUs, 1200);
  }
  // Annonce « Belote ! » (1re carte roi/dame d'atout) puis « Rebelote ! » (la 2e).
  const calls = b.beloteCalls ?? [];
  const before = b.deal === a.deal ? (a.beloteCalls?.length ?? 0) : 0;
  if (calls.length > before) {
    const c = calls.at(-1);
    const word = calls.filter((x) => x.seat === c.seat).length >= 2 ? "Rebelote" : "Belote";
    SFX.belote();
    sayVoice(word, nextT.seats[c.seat]?.voice);
    beloteBanner(word, nextT.seats[c.seat]?.name);
  }
  if ((b.multiplier ?? 1) > (a.multiplier ?? 1)) (SFX.counter(), say((b.multiplier ?? 1) >= 4 ? "Surcontré !" : "Contré !"));
  // Fin de donne : capot de notre équipe.
  if ((b.history?.length ?? 0) > (a.history?.length ?? 0)) {
    const h = b.history.at(-1);
    // Capot : tous les plis pour la même équipe (preneur ou défense). La voix pour tout le monde,
    // la fête seulement quand c'est notre équipe.
    const w = h?.tricks?.map((x) => x.winner % 2) ?? [];
    const allOne = w.length === 8 && w.every((x) => x === w[0]);
    if (h?.capot || allOne) {
      const ours = (allOne ? w[0] : h.contract.seat % 2) === me % 2;
      if (ours) {
        SFX.capot();
        capotBanner();
      }
      setTimeout(() => say("Capot !"), 300);
    }
  }
  if (b.phase === "finished" && a.phase !== "finished") {
    const won = b.scores[me % 2] > b.scores[1 - (me % 2)];
    setTimeout(won ? SFX.win : SFX.lose, 300);
    if (won) setTimeout(coinRain, 400);
  }
}
// « BELOTE ! » / « REBELOTE ! » au milieu de l'écran, avec le nom du joueur.
function beloteBanner(word, name) {
  const label = `${word} !${name ? ` · ${name}` : ""}`;
  if (!state?.player?.settings?.animations) return toast(label);
  const el = document.createElement("div");
  el.className = "capot-pop belote-pop";
  el.setAttribute("role", "status");
  el.innerHTML = `<b>${e(word.toUpperCase())} !</b>${name ? `<small>${e(name)}</small>` : ""}`;
  document.body.append(el);
  setTimeout(() => el.remove(), 1800);
}
// « CAPOT ! » en grand au milieu de l'écran.
function capotBanner() {
  if (!state?.player?.settings?.animations) return;
  const el = document.createElement("div");
  el.className = "capot-pop";
  el.setAttribute("role", "status");
  el.innerHTML = "<b>CAPOT !</b><small>Tous les plis</small>";
  document.body.append(el);
  setTimeout(() => el.remove(), 2600);
}
// Pluie de jetons sur l'écran de victoire.
function coinRain() {
  if (!state?.player?.settings?.animations) return;
  const el = document.createElement("div");
  el.className = "coin-rain";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = Array.from({ length: 26 }, (_, i) => `<i class="c${i % 13}"></i>`).join("");
  document.body.append(el);
  let n = 0;
  const tick = setInterval(() => (SFX.coin(), ++n >= 6 && clearInterval(tick)), 160);
  setTimeout(() => el.remove(), 3400);
  countUp();
}
// Le gain affiché défile de 0 jusqu'au montant.
function countUp() {
  setTimeout(() => {
    for (const el of document.querySelectorAll(".final.win .money-gain b, .final.win [data-countup]")) {
      const end = Number(el.dataset.countup ?? el.textContent.replace(/[^0-9]/g, ""));
      if (!end) continue;
      const sign = el.textContent.trim().startsWith("+") ? "+" : "";
      const t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / 1200);
        el.textContent = sign + fmt(Math.round(end * (1 - Math.pow(1 - k, 3))));
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }, 150);
}
// Arrivée d'une carte au centre : elle part de la main (ou de l'avatar du joueur) et se pose en glissant.
let lastPlayRect = null;
function animateTrick() {
  if (!state.player.settings.animations) return;
  for (const el of document.querySelectorAll(".trick:not(.collecting) .tcard:not(.seen):not(.flying)")) {
    const rel = Number(/p(\d)/.exec(el.className)?.[1] ?? 0);
    let from = null;
    if (rel === 0 && lastPlayRect && performance.now() - lastPlayRect.at < 1500) from = lastPlayRect;
    else from = document.querySelector(rel === 0 ? ".hand" : `.seat.p${rel} .seat-avatar`)?.getBoundingClientRect();
    // Le point d'arrivée doit être celui de la carte posée, pas sa position durant playIn.
    el.style.animation = "none";
    const to = el.getBoundingClientRect();
    if (!from || !to.width) { el.classList.add("seen"); el.style.removeProperty("animation"); continue; }
    const dx = from.left + from.width / 2 - (to.left + to.width / 2),
      dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const start = rel === 0 ? Math.min(1.25, (from.width || to.width) / to.width) : 0.45;
    el.classList.add("flying");
    el.style.animation = "none";
    const anim = el.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) rotate(${rel === 0 ? -8 : rel === 1 ? -25 : 25}deg) scale(${start})`, opacity: rel === 0 ? 1 : 0.4 },
        { transform: "none", opacity: 1 },
      ],
      { duration: rel === 0 ? 440 : 500, easing: "cubic-bezier(.22,.61,.36,1)" },
    );
    // Carte posée : marquée « seen » avant de retirer le blocage, sinon l'animation CSS playIn se rejoue (saut).
    anim.onfinish = anim.oncancel = () => {
      el.classList.remove("flying");
      el.classList.add("seen");
      el.style.removeProperty("animation");
    };
    cardSound(rel === 0 ? 1 : 0.55);
  }
}

// ———————————————————————————————————————————————————————————— modales

function ruleText(r) {
  return [
    `${r.target} points`,
    r.scoring === "added" ? "points + contrat" : "contrat seul",
    `contre ${r.flyingCounter ? "à la volée" : "à son tour"}`,
    `capot ${r.capotValue}`,
    `tour ${r.turnSeconds} s`,
  ].join(" · ");
}
function rulesModal(r = DEFAULT_RULES, action = "") {
  modal(
    `<div class="modal-head"><span class="modal-icon">📜</span><h2>Les règles de la table</h2></div>
    <ul class="rule-list">
      <li><b>${r.target}</b> points pour gagner · ${r.scoring === "added" ? "points réalisés + contrat" : "contrat seul"}</li>
      <li>Enchères de 80 à 160, puis capot (${r.capotValue})</li>
      <li>Contre ${r.flyingCounter ? "<b>à la volée</b> : les deux adversaires peuvent contrer à tout moment" : "à son tour"} · surcontre pendant ${r.counterWindowSeconds} s</li>
      <li>Contré ×2, surcontré ×4 · belote jamais multipliée, ${r.beloteRetained ? "conservée" : "perdue"} à la chute</li>
      <li>Atout : V 9 A 10 R D 8 7 · hors atout : A 10 R D V 9 8 7 · dix de der</li>
      <li>Fournir, couper, surcouper, monter à l’atout ; sans surcoupe possible, carte libre (pas de sous-coupe) ; partenaire maître : défausse libre</li>
      <li>Tour de ${r.turnSeconds} s · absence : un robot joue après ${r.reconnectSeconds} s, jusqu’à votre retour</li>
    </ul>${action}`,
    "sheet-modal",
  );
}

// ———————————————————————————————————————————————————————————— lobby
let inviteSeat = null;
// Invitation reçue : grande fenêtre au milieu de l'écran (sauf si une autre fenêtre est ouverte).
function invitePopup(i) {
  if ($("#modal").open) return toast(`📨 ${i.from} vous invite à « ${i.table} »`);
  modal(`<div class="call-pop invite-pop">${avatar(i.fromAvatar)}<h2>${e(i.from)} vous invite !</h2>
    <p>${e(i.table)} · ${i.stake ? stakeLabel(i.stake, i.fee) : "partie gratuite"} · ${i.rules.target} points</p>
    <div class="row">${btn("Refuser", "inviteDecline", "line-btn", `data-id="${i.id}"`)}${btn("Rejoindre", "inviteOpen", "gold-btn", `data-id="${i.id}"`)}</div></div>`, "sheet-modal");
}
function invitesBlock() {
  const inv = state.player.invites;
  if (!inv.length) return "";
  return `<section class="invites">${inv.map((i) => `<article class="invite-card ${i.vip ? "vip" : ""}">
    <span class="inv-icon">${i.vip ? "👑" : "🃏"}</span>
    <div><b>${e(i.from)} vous invite</b><small>${e(i.table)} · ${i.stake ? stakeLabel(i.stake, i.fee) : "partie gratuite"} · ${i.free} place${i.free > 1 ? "s" : ""} libre${i.free > 1 ? "s" : ""} · ${i.rules.target} pts</small></div>
    ${btn("Voir", "inviteOpen", "pill small", `data-id="${i.id}"`)}${btn("✕", "inviteDecline", "chip-btn ghost", `data-id="${i.id}" aria-label="Refuser"`)}
  </article>`).join("")}</section>`;
}
// ———————————————————————————————————————————————————————————— boutique Prestige
// Les points de classement ne sont ni un solde ni une monnaie.
function rankingBadge(inGame = false) {
  const pts = fmt(state.player.ranking?.points ?? 200);
  const content = `<span class="rating-shield" aria-hidden="true">★</span><span class="rating-value"><b>${pts}</b><small>POINTS</small></span><span class="rating-diamonds" aria-label="Diamants">💎 <b>${fmt(state.player.shop?.diamonds ?? 0)}</b></span>`;
  // Pendant le jeu, l'écusson est informatif : aucune navigation accidentelle hors de la partie.
  return inGame
    ? `<span class="rating-badge rating-in-game" role="img" aria-label="Classement : ${pts} points">${content}</span>`
    : `<button type="button" class="rating-badge" data-action="go" data-page="classement" aria-label="Classement : ${pts} points">${content}${icon("chevron", "tiny")}</button>`;
}
function coinHead(extra = "") {
  return `<span class="shop-logo"><img src="/decor/logo.webp" alt="Belote Prestige"></span>
    <div class="rating-head">${rankingBadge()}</div>${extra}`;
}
// Trois gammes (plan jetons/boutique, 30/10) : Classique, Rare, Prestige.
const SHOP_GAMMES = [["Classique", "Classique"], ["Rare", "Rare"], ["Prestige", "Prestige"]];
const CITY_ORDER = ["paris", "cannes", "monaco", "dubai", "vegas"];
const CITY_TITLE = { paris: "Titi parisien", cannes: "Star de la Croisette", monaco: "Habitué du Rocher", dubai: "Étoile du désert", vegas: "Roi de Las Vegas" };
const shopItem = (id) => state.player.shop?.items.find((x) => x.id === id);
const ownedShop = (kind) => (state.player.shop?.items ?? []).filter((x) => x.owned && (!kind || x.kind === kind));
const favEmojis = () => (state.player.shop?.favorites ?? []).map(shopItem).filter(Boolean);
// App iPhone/iPad (Capacitor iOS) : les prix des packs viennent uniquement d'Apple (StoreKit, devise du joueur), jamais écrits en dur.
const isIosApp = () => !!(window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform?.() === "ios");
let applePrices = {}; // id du pack (« pack-10000 ») → prix localisé fourni par l'App Store
async function loadApplePrices() {
  const plugin = isIosApp() ? window.Capacitor.Plugins?.NativePurchases : null;
  const ids = [...(shopConfig?.packs ?? []), ...(shopConfig?.euroOffers ?? [])].map((x) => x.id.replace(/-/g, "_"));
  if (!plugin?.getProducts || !ids.length) return;
  try {
    const r = await plugin.getProducts({ productIdentifiers: ids, productType: "inapp" });
    applePrices = Object.fromEntries((r?.products ?? []).filter((x) => x.priceString).map((x) => [x.identifier.replace(/_/g, "-"), x.priceString]));
  } catch {}
}
// Libellé du bouton d'achat : prix Apple sur iOS (« Acheter » tant qu'il n'est pas connu), prix du serveur ailleurs.
const packPrice = (pk) => (isIosApp() ? applePrices[pk.id] ?? "Acheter" : pk.price);
// Équivalent en euros d'un prix en jetons (au tarif du plus petit pack), seulement quand les achats sont ouverts ; jamais sur iOS.
const euroOf = (n) => {
  if (isIosApp()) return "";
  const pk = shopConfig?.purchases ? [...(shopConfig.packs ?? [])].filter((x) => x.priceCents && !x.founder).sort((a, b) => a.credits - b.credits)[0] : null;
  return pk ? ` <small class="euro">≈ ${((n * pk.priceCents) / pk.credits / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}</small>` : "";
};
// iPhone (appli native) avec achats fermés : aucune offre payante affichée (règle 2.1 d’Apple).
const iosShopClosed = () => isIosApp() && !(shopConfig?.purchases || shopConfig?.test);
const jetons = (n) => `${fmt(n).replace(/\s/g, "\u00a0")} jetons`;
function itemStatus(it) {
  if (!it.owned) return "available";
  const p = state.player;
  const on = it.kind === "emoji" ? p.shop.favorites.includes(it.id) : p.progress.equipped[it.kind] === it.id;
  return on ? "equipped" : "owned";
}
const EFFECT_ICON = { "effect-confettis": "🎉", "effect-jetons": "🪙", "effect-feu": "🎆" };
// Visuel d'un objet : son image, sinon une icône (effets) ou les emojis du pack (réactions).
const itemArt = (it) =>
  it.img
    ? shopImg(it.img)
    : it.kind === "effect"
      ? `<b class="art-emoji">${EFFECT_ICON[it.id] ?? "✨"}</b>`
      : it.kind === "reaction"
        ? `<span class="art-pack">${(it.includes ?? []).slice(0, 4).map((id) => `<img src="/shop/emoji/${id}.webp" alt="" loading="lazy" decoding="async">`).join("")}</span>`
        : "";
const STATUS_LABEL = { available: "Disponible", owned: "Possédé", equipped: "Équipé" };
const itemCard = (it) => {
  const st = itemStatus(it);
  return `<article class="shop-card item k-${it.kind} st-${st}"><h3>${e(it.name)}</h3><span class="sart sa-${it.cat}">${itemArt(it)}</span>${st === "available" ? `<p class="price"><i class="coin"></i>${jetons(it.price)}${euroOf(it.price)}</p>` : `<p class="status ${st}">${st === "equipped" ? icon("check", "tiny") : ""}${STATUS_LABEL[st]}</p>`}${btn("Voir", "shopItem", "shop-voir", `data-id="${it.id}"`)}</article>`;
};
// Carte « collection » d'une ville : tapis + dos + cadre, progression et titre une fois complète.
function cityCard(v) {
  const items = CITY_ORDER.includes(v) ? (state.player.shop?.items ?? []).filter((x) => x.ville === v) : [];
  const done = items.length && items.every((x) => x.owned);
  const n = items.filter((x) => x.owned).length;
  return `<article class="shop-card ville-card ${done ? "done" : ""}"><h3>${e(CITY_NAME_FR[v])}</h3>
    <span class="sart sa-ville">${items.map((x) => shopImg(x.img,x.owned ? "on" : "off")).join("")}</span>
    <p class="status">${done ? `🏆 ${e(CITY_TITLE[v])}` : `${n} / ${items.length} objets`}</p>
    ${btn("Voir", "shopCat", "shop-voir", `data-cat="${v}"`)}</article>`;
}
const CITY_NAME_FR = { paris: "Paris", cannes: "Cannes", monaco: "Monaco", dubai: "Dubaï", vegas: "Las Vegas" };
// Le catalogue en version classée : les objets possédés ou débloqués restent utilisables.
// Aucun achat de jetons, de points ou d'objet non attribué n'est proposé par cet écran.
const BOUTIQUE_CATS = [
  { id: "felt", name: "Tables", subtitle: "Tapis et décors" },
  { id: "back", name: "Cartes", subtitle: "Dos de cartes" },
  { id: "avatar", name: "Avatars", subtitle: "Portraits et cadres" },
  { id: "emoji", name: "Emojis", subtitle: "Réactions et effets" },
];
const AVATAR_LABELS = { marc: "Marc", isabelle: "Isabelle", david: "David", claire: "Claire", pierre: "Pierre", lea: "Léa", raoul: "Raoul", tony: "Tony", rosa: "Rosa" };
const PROG_TABLE_ART = { "felt-emeraude": "/decor/salle-table.webp", "felt-ocean": "/decor/salle-table-ocean.webp", "felt-bordeaux": "/decor/salle-table-bordeaux.webp", "felt-lagon": "/decor/salle-table-lagon.webp", "felt-velours": "/decor/salle-table-velours.webp" };
const PROG_BACK_ART = { "back-prune": "/decor/dos.svg?v=bleu", "back-bordeaux-classique": "/shop/backs/back-bordeaux-classique.webp", "back-bleu-deco": "/shop/backs/back-bleu-deco.webp", "back-ivoire-retro": "/shop/backs/back-ivoire-retro.webp" };
const REACTION_NAMES = { bravo: "Bravo", merci: "Merci", belle: "Belle partie", dommage: "Pas de chance", rire: "Mort de rire", feu: "En feu", wow: "Surprise", coeur: "Cœur" };
function boutiqueItems() {
  const p = state.player, owned = p.progress?.cosmetics ?? [], catalog = p.shop?.items ?? [];
  const fromProgress = owned.filter(x => ["felt","back"].includes(x.kind) && x.unlock?.type !== "shop" && !["felt-ocean","felt-bordeaux","back-soleil","back-nuit"].includes(x.id) && !catalog.some(c => c.id === x.id)).map(x => ({...x, source:"progress", img: PROG_TABLE_ART[x.id] || PROG_BACK_ART[x.id] || null}));
  const fromShop = catalog.filter(x => !(x.kind === "emoji" && !x.price)).map(x => ({...x, source:"shop"}));
  const portraits = AVATARS.map(id => ({id, name:AVATAR_LABELS[id], kind:"avatar", source:"avatar", owned:true, img:avatarUrl(id)}));
  const reactions = REACTIONS.map(x => ({...x, name:REACTION_NAMES[x.id] ?? x.text, kind:"emoji", source:"reaction", owned:true}));
  // Catalogue épuré : les récompenses de progression n'apparaissent que gagnées ; un objet de la boutique
  // apparaissent tous (chacun a désormais sa propre image) ; doublons de nom retirés.
  const reward = id => state.player.season?.rewards?.some(r => r.id === id);
  const seen = new Set();
  const shown = [...fromProgress.filter(x => x.owned), ...fromShop]
    .filter(x => { const k = x.kind + ":" + x.name; if (seen.has(k)) return false; seen.add(k); return true; });
  return [...portraits, ...reactions, ...shown];
}
// Classement par mode d'obtention, jamais par le fait de le posséder.
function shopTier(it) {
  return it.source === "shop" || ["prestige","founder"].includes(it.unlock?.type) ? "premium" : "free";
}
function shopGroup(it) {
  return ["frame","avatar"].includes(it.kind) ? "avatar" : ["emoji","reaction","effect"].includes(it.kind) ? "emoji" : it.kind;
}
function shopActive(it) {
  if (!it.owned) return false;
  const p = state.player;
  if (it.source === "avatar") return p.avatar === it.id;
  if (it.kind === "avatar") return p.avatar === it.id.slice(7);
  if (it.source === "reaction" || it.kind === "reaction") return false;
  return it.kind === "emoji" ? (p.shop?.favorites ?? []).includes(it.id) : p.progress?.equipped?.[it.kind] === it.id;
}
function shopStateLabel(it) {
  if (shopActive(it)) return it.kind === "emoji" ? "Favori" : "Équipé";
  if (it.source === "reaction") return "Inclus";
  if (it.source === "avatar" || it.unlock?.type === "free") return "Gratuit";
  if (it.owned) return "Disponible";
  if (it.source === "progress") return it.unlock?.type === "challenge" ? "À venir" : (it.unlock?.label || "À débloquer");
  if (!(it.source === "shop" && it.diamonds)) return "À débloquer";
  const offer = shopConfig?.purchases ? (shopConfig.euroOffers ?? []).find((o) => o.items.length === 1 && o.items[0] === it.id) : null;
  return offer ? `💎 ${it.diamonds} ou ${packPrice(offer)}` : `💎 ${it.diamonds}`;
}
// Logo officiel superposé aux cinq dos payants, sans altérer les fichiers originaux.
const PRESTIGE_BACK_BRANDS = Object.freeze({"/shop/backs/back-vert.webp":"paris","/shop/backs/back-bleu.webp":"cannes","/shop/backs/back-violet.webp":"monaco","/shop/backs/back-rouge.webp":"dubai","/shop/backs/back-ivoire.webp":"vegas"});
const shopImg = (src, cls = "") => {
  const city = PRESTIGE_BACK_BRANDS[src];
  return city
    ? `<span class="shop-branded-back branded-${city} ${cls}" aria-hidden="true"></span>`
    : `<img class="${cls}" src="${e(src)}" alt="" loading="lazy" decoding="async" draggable="false">`;
};
function shopCategoryArt(cat) {
  // Photos et illustrations des véritables objets du catalogue.
  if (cat === "felt") return `<span class="category-table-art">${shopImg("/shop/felts/felt-violet.webp")}${shopImg("/shop/felts/felt-vert.webp","table-second")}</span>`;
  if (cat === "back") return `<span class="category-stack">${["vert","violet","ivoire"].map((x,i) => shopImg("/shop/backs/back-"+x+".webp", "fan-"+i)).join("")}</span>`;
  if (cat === "avatar") return `<span class="category-portraits">${["claire","marc","raoul"].map((x,i) => shopImg(avatarUrl(x), "portrait-"+i)).join("")}</span>`;
  return `<span class="category-emojis">${["emo-02","emo-07","emo-04"].map((x,i) => shopImg("/shop/emoji/"+x+".webp", "emo-"+i)).join("")}</span>`;
}
function shopVisual(it) {
  if (it.source === "reaction") return `<span class="catalog-big-emoji" aria-hidden="true">${it.emoji}</span>`;
  if (it.source === "progress" && it.kind === "back" && !it.img) return `<span class="catalog-pattern ${it.id}"><i class="swatch ${it.id}"></i><i class="swatch ${it.id}"></i><i class="swatch ${it.id}"></i></span>`;
  if (it.kind === "frame" && it.img) return shopImg(it.img, "catalog-frame-only"); // cadre seul, sans visage
  if (it.kind === "frame") return `<span class="pv-avatar ${it.id}"><span class="seat-avatar">${avatar(state.player.avatar)}</span></span>`;
  if (it.kind === "reaction") return `<span class="catalog-pack">${(it.includes ?? []).slice(0,4).map(id => shopImg("/shop/emoji/"+id+".webp")).join("")}</span>`;
  if (it.kind === "effect") return `<span class="catalog-big-emoji" aria-hidden="true">${EFFECT_ICON[it.id] ?? "✨"}</span>`;
  return it.img ? shopImg(it.img, it.kind === "felt" && it.source === "progress" ? "catalog-scene" : "") : "";
}
function shopCatalogCard(it) {
  const active = shopActive(it), label = shopStateLabel(it);
  const status = active ? "equipped" : it.owned ? "owned" : "locked";
  return `<button type="button" class="catalog-card kind-${it.kind} ${active ? "is-equipped" : ""}" data-action="shopDetail" data-id="${e(it.id)}" data-source="${it.source}" aria-label="${e(it.name)} · ${e(label)} · Aperçu">
    <span class="catalog-art">${shopVisual(it)}${active ? '<span class="catalog-check" aria-hidden="true">✓</span>' : ""}${!it.owned?'<span class="catalog-lock" aria-hidden="true">'+icon("lock","tiny")+'</span>':""}</span>
    <span class="catalog-copy"><b>${e(it.name)}</b><span class="catalog-bottom"><small class="catalog-status status-${status}">${e(label)}</small><span class="catalog-arrow" aria-hidden="true">${icon("chevron","tiny")}</span></span></span>
  </button>`;
}
const MEMBERSHIP_PLANS = [
  { id:"free", name:"Gratuit", price:"0 €", art:"/decor/f-classique.webp", emblem:"♠", hook:"Votre saison commence ici", benefits:["Parties gratuites illimitées","3 récompenses par saison","10 paliers de progression","Classement identique pour tous"] },
  { id:"prestige", name:"Prestige", price:"4,99 €", art:"/decor/royal-member-prestige.webp", emblem:"♦", hook:"La collection de la saison", benefits:["10 récompenses par saison, dont les 3 gratuites","Tapis et dos de cartes à débloquer","Cadres et réactions de la collection","Objets acquis conservés"] },
  { id:"royal", name:"Royal", price:"9,99 €", art:"/decor/royal-member-royal.webp", emblem:"♛", hook:"Le privilège des collectionneurs", benefits:["15 récompenses par saison, dont les 10 Prestige","Un cadeau Royal au choix chaque mois","Choix parmi les anciennes collections et les objets premium","Objets acquis conservés"] },
];
function membershipArtwork(plan) {
  return `<span class="membership-art" aria-hidden="true">${shopImg(plan.art)}</span>`;
}
function membershipPrice(plan) {
  return `<span class="membership-price"><b>${plan.price}</b>${plan.id === "free" ? "" : "<small>/ mois</small>"}</span>`;
}
function membershipPreview(plan) {
  return `<button type="button" data-action="shop" data-plan="${plan.id}" class="membership-preview membership-${plan.id}">
    ${membershipArtwork(plan)}
    <span class="membership-copy"><span class="membership-name">${plan.name}</span>${membershipPrice(plan)}
    <span class="membership-hook">${plan.id==="royal"?"15 récompenses + 1 cadeau au choix":"10 récompenses par saison"}</span>
    <span class="membership-link">Voir les avantages ${icon("chevron","tiny")}</span></span>
  </button>`;
}
function membershipSection() {
  return `<section class="membership-section" aria-labelledby="membership-heading"><div class="membership-section-head"><div><h2 id="membership-heading">Abonnements</h2><small>Prochainement disponibles</small></div><button class="shop-compare" type="button" data-action="shop">Comparer ${icon("chevron","tiny")}</button></div>
    <div class="membership-previews">${MEMBERSHIP_PLANS.filter(p => p.id !== "free").map(membershipPreview).join("")}</div>
  </section>`;
}
function membershipDetail(plan) {
  return `<article class="membership-detail membership-${plan.id}">
    <div class="membership-detail-hero">${membershipArtwork(plan)}<div class="membership-copy"><h3 class="membership-name">${plan.name}</h3><span class="membership-hook">${plan.hook}</span>${membershipPrice(plan)}</div></div>
    <ul class="membership-benefits">${plan.benefits.map(label=>`<li>${icon("check","tiny")}<span>${e(label)}</span></li>`).join("")}</ul>
    <p class="membership-status">${plan.id === "free" ? "Disponible aujourd’hui" : "Offre en préparation"}</p>
  </article>`;
}
function boutiquePage() {
  const cat = BOUTIQUE_CATS.find(c => c.id === page.params.cat);
  const ownedOnly = page.params.f === "owned";
  const items = boutiqueItems();
  const filtered = items.filter(it => (!cat || shopGroup(it) === cat.id) && (!ownedOnly || it.owned))
    .sort((a,b) => Number(shopActive(b))-Number(shopActive(a)) || Number(b.owned)-Number(a.owned));
  const root = !cat && !ownedOnly;
  const count = items.filter(it=>it.owned).length;
  const catTabs = `<nav class="boutique-tabs" aria-label="Rayons de la boutique">${[{id:"all",name:"Tout"},...BOUTIQUE_CATS].map(c => `<button type="button" data-action="shopCat" data-cat="${c.id}" aria-pressed="${(cat?.id ?? "all") === c.id}" class="${(cat?.id ?? "all") === c.id ? "on" : ""}">${c.name}</button>`).join("")}</nav>`;
  const collection = `<div class="shop-toolbar"><div class="boutique-filter" role="group" aria-label="Objets affichés"><button type="button" data-action="shopFilter" data-f="all" aria-pressed="${!ownedOnly}" class="${!ownedOnly?"on":""}">Tous les objets</button><button type="button" data-action="shopFilter" data-f="owned" aria-pressed="${ownedOnly}" class="${ownedOnly?"on":""}">Mes objets</button></div><span class="shop-count">${filtered.length} objet${filtered.length!==1?"s":""}</span></div>`;
  const groups = id => id === "avatar" ? [["avatar","Avatars"],["frame","Cadres"]] : id === "emoji" ? [["emoji","Emojis"],["reaction","Packs de réactions"],["effect","Effets de victoire"]] : [[null,null]];
  const section = (list,title) => list.length ? `<div class="catalog-section">${title?`<h3 class="catalog-subheading">${e(title)}</h3>`:""}<div class="boutique-catalog">${list.map(shopCatalogCard).join("")}</div></div>` : "";
  const tierSection = (list,id,tier) => {
    const matches = list.filter(x => shopTier(x) === tier);
    if (!matches.length) return "";
    const subgroups = groups(id).filter(([kind])=>matches.some(x=>!kind||x.kind===kind));
    const free = tier === "free";
    return `<section class="catalog-tier tier-${tier}"><div class="catalog-tier-heading"><h2>${free?"Objets gratuits":"Objets payants"}</h2>${free?"":`<small>Diamants ou euros selon disponibilité</small>`}</div>${subgroups.map(([kind,title])=>section(matches.filter(x=>!kind||x.kind===kind),subgroups.length>1?title:"")).join("")}</section>`;
  };
  const byTier = (list,id) => tierSection(list,id,"free")+tierSection(list,id,"premium");
  const content = root ? `<div class="boutique-categories">${BOUTIQUE_CATS.map(c=>`<button type="button" data-action="shopCat" data-cat="${c.id}" class="boutique-category category-${c.id}"><span class="category-art">${shopCategoryArt(c.id)}</span><span class="category-copy"><span><b>${c.name}</b><small>${c.subtitle}</small></span><span class="category-link" aria-hidden="true">${icon("chevron")}</span></span></button>`).join("")}</div>` : cat ? byTier(filtered,cat.id) : BOUTIQUE_CATS.map(c=>{const list=filtered.filter(x=>shopGroup(x)===c.id);return list.length?`<section class="catalog-rayon"><h2>${e(c.name)}</h2>${byTier(list,c.id)}</section>`:"";}).join("");
  const header = root
    ? `<div class="shop-toolbar shop-root-toolbar"><h2>Votre style de jeu</h2><button type="button" class="shop-collection-btn" data-action="shopFilter" data-f="owned">${icon("cards")}<span>Ma collection</span><small>${count}</small>${icon("chevron","tiny")}</button></div>`
    : `<div class="shop-toolbar shop-back-toolbar"><button type="button" class="shop-back-link" data-action="go" data-page="boutique">${icon("back","tiny")} Boutique</button></div>${catTabs}${collection}`;
  return shell(`<div class="shop-head boutique-head">${coinHead()}<header class="boutique-intro"><h1>${root?"Boutique Prestige":cat?.name??"Ma collection"}</h1><p class="diamond-balance">💎 ${fmt(state.player.shop?.diamonds ?? 0)} diamant${(state.player.shop?.diamonds ?? 0) > 1 ? "s" : ""} · 1 toutes les 10 victoires</p></header></div>
    ${header}
    ${content || '<div class="boutique-empty">Aucun objet dans ce rayon de votre collection.<br>Découvrez les autres objets en sélectionnant « Tous les objets ».</div>'}
    ${isIosApp() && shopConfig?.apple ? `<p class="shop-restore">${btn("Restaurer mes achats", "restorePurchases", "text-link")}</p>` : ""}
  `, {backBtn:false,tabs:true,cls:"page-boutique page-coinhead shop-redesign"});
}
function boutiqueFind(id,source) { return boutiqueItems().find(x => x.id === id && x.source === source); }
function boutiqueDetail(id, source) {
  const it = boutiqueFind(id,source);
  if (!it) return;
  const active = shopActive(it), p = state.player;
  const basic = it.source === "reaction", pack = it.kind === "reaction";
  let action = "";
  if (basic) action = '<p class="catalog-detail-note">Cette réaction est déjà disponible pendant vos parties.</p>';
  else if (pack && it.owned) action = '<p class="catalog-detail-note">Réactions débloquées. Retrouvez-les dans vos emojis favoris.</p>';
  else if (it.kind === "emoji" && it.owned) action = btn(active ? "Retirer des favoris" : "Ajouter aux favoris", "boutiqueApply", "gold-btn wide", `data-id="${e(id)}" data-source="${source}"`, !active && (p.shop?.favorites ?? []).length >= 8);
  else if (active) action = '<p class="catalog-detail-active">✓ Équipé</p>';
  else if (it.owned) action = btn("Utiliser", "boutiqueApply", "gold-btn wide", `data-id="${e(id)}" data-source="${source}"`);
  else if (it.source === "shop" && it.diamonds) {
    const have = p.shop?.diamonds ?? 0;
    action = have >= it.diamonds
      ? btn(`Débloquer pour 💎 ${it.diamonds}`, "diamondBuy", "gold-btn wide", `data-id="${e(id)}"`)
      : `<p class="catalog-detail-note">${icon("lock")} Il vous manque ${it.diamonds - have} 💎. Un diamant toutes les 10 victoires.</p>`;
    action += euroOffers(it);
  }
  else action = `<p class="catalog-detail-note">${icon("lock")} ${e(shopStateLabel(it))}</p>`;
  const preview = (it.source === "shop" && ["felt","back","emoji","frame","reaction","effect","avatar"].includes(it.kind)) || it.source === "avatar" || it.source === "progress" && (it.kind === "frame" || it.kind === "back" && it.img) ? shopPreview(it) : `<div class="catalog-detail-art kind-${it.kind}">${shopVisual(it)}</div>`;
  modal(`<div class="shop-modal boutique-detail"><header class="catalog-detail-head"><h2>${e(it.name)}</h2><span class="catalog-status status-${active?"equipped":it.owned?"owned":"locked"}">${e(shopStateLabel(it))}</span></header>${preview}<div class="catalog-detail-actions">${action}</div></div>`,"sheet-modal shop-item-modal");
}
// Avatars aussi vendus en euros (Apple / Google, ou carte sur le site), seulement quand les achats sont ouverts.
function euroOffers(it) {
  const c = shopConfig ?? {};
  // Bouton seulement là où le paiement marche : Apple dans l'appli iPhone, Google dans l'appli Android, carte (Stripe) sur le site.
  const android = !!(window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform?.() === "android");
  const can = c.test || (c.purchases && (isIosApp() ? c.apple : android ? c.google : c.stripe));
  if (!can) return c.purchases && (c.euroOffers ?? []).some((o) => o.items.includes(it.id)) ? '<p class="catalog-detail-note">Achat en euros dans l’appli iPhone ou Android.</p>' : "";
  const offers = (c.euroOffers ?? []).filter((o) => o.items.includes(it.id));
  return `<div class="euro-offers">${offers.map((o) => btn(`${o.items.length > 1 ? o.name + " · " : "Acheter · "}${packPrice(o)}`, "buy", "line-btn wide", `data-pack="${o.id}"`)).join("")}</div>`;
}
function boutiqueApply(id, source) {
  const it = boutiqueFind(id,source);
  if (!it?.owned || source === "reaction" || it.kind === "reaction") return;
  const done = () => { closeModal(); toast(it.kind === "emoji" ? "Favoris mis à jour" : "Personnalisation mise à jour"); render(); };
  if (source === "avatar") ask("profile", {avatar:id},done);
  else if (it.kind === "avatar") ask("profile", {avatar:id.slice(7)},done);
  else if (it.kind === "emoji") {
    const fav = state.player.shop.favorites ?? [];
    if (!fav.includes(id) && fav.length >= 8) return toast("8 emojis favoris au maximum");
    ask("shopFavorites",{ids:fav.includes(id)?fav.filter(x=>x!==id):[...fav,id]},done);
  } else ask("equip",{id},done);
}
// Aperçu « en situation » : l'article tel qu'il apparaîtra pendant une partie.
function shopPreview(it) {
  const p = state.player;
  if (it.kind === "avatar") return `<div class="pv-scene felt-scene"><div class="pv-seat">${avatar(it.source === "shop" ? it.id.slice(7) : it.id, "pv-av")}<b>${e(p.name)}</b></div></div>`;
  if (it.kind === "back") return `<div class="pv-scene felt-scene"><div class="pv-backs-fan">${[0, 1, 2, 3, 4].map((i) => shopImg(it.img,`b${i}`)).join("")}</div></div>`;
  if (it.kind === "felt") return `<div class="pv-scene"><div class="pv-table"><img class="pv-felt-img" src="${it.img}" alt=""><span class="pv-cards">${["AS", "10H", "KD", "9C"].map((c) => `<img ${cardAttrs(c)} alt="">`).join("")}</span></div></div>`;
  // Cadre : sur la table, aperçu avec son avatar — visible par toute la table, comme en jeu.
  if (it.kind === "frame") return `<div class="pv-scene felt-scene"><div class="pv-avatar ${it.id}"><div class="seat-avatar">${avatar(p.avatar)}</div></div><b>${e(p.name)}</b></div>`;
  if (it.kind === "effect") return `<div class="pv-scene felt-scene pv-effect"><span class="pv-effect-icon">${it.id === "effect-jetons" ? "🪙" : it.id === "effect-feu" ? "🎆" : "🎉"}</span></div>`;
  if (it.kind === "reaction") return `<div class="pack-emojis">${(it.includes ?? []).map((emoId) => `<img src="/shop/emoji/${emoId}.webp" alt="">`).join("")}</div>`;
  return `<div class="pv-scene felt-scene"><div class="pv-seat">${avatar(p.avatar, "pv-av")}<b>${e(p.name)}</b><span class="pv-emo"><img src="${it.img}" alt=""></span></div></div>`;
}
function shopItemModal(id) {
  const it = shopItem(id);
  if (!it) return;
  const st = itemStatus(it);
  const fav = state.player.shop.favorites;
  const action =
    st === "available"
      ? btn(`Acheter · ${jetons(it.price)}`, "shopBuyAsk", "gold-btn wide", `data-id="${it.id}"`)
      : it.kind === "emoji"
        ? st === "equipped"
          ? btn("Retirer de mes favoris", "shopUse", "line-btn wide", `data-id="${it.id}"`)
          : btn(fav.length >= 8 ? "Favoris complets (8 au maximum)" : "Utiliser · ajouter aux favoris", "shopUse", "gold-btn wide", `data-id="${it.id}"`, fav.length >= 8)
        : it.kind === "reaction"
          ? `<p class="status owned big">${icon("check", "tiny")} Réactions débloquées</p>`
          : st === "equipped"
            ? `<p class="status equipped big">${icon("check", "tiny")} Équipé</p>`
            : btn("Utiliser", "shopUse", "gold-btn wide", `data-id="${it.id}"`);
  modal(
    `<div class="shop-modal"><h2>${e(it.name)}</h2><p class="muted">${e(state.player.shop.categories.find((c) => c.id === it.cat)?.name ?? "")}</p>
      ${it.kind === "felt" || it.kind === "reaction" || it.kind === "effect" || it.kind === "frame" ? "" : `<div class="shop-modal-art sa-${it.cat}">${shopImg(it.img)}</div>`}
      ${shopPreview(it)}
      <div class="shop-modal-meta"><span><i class="coin"></i>${jetons(it.price)}${euroOf(it.price)}</span><span class="status ${st}">${STATUS_LABEL[st]}</span></div>
      ${action}
      ${it.kind !== "reaction" && state.player.account ? btn("🎁 Offrir à un ami", "shopGiftAsk", "line-btn wide", `data-id="${it.id}"`) : ""}
      ${it.kind === "felt" && state.player.progress.equipped.felt?.startsWith("tapis-") ? btn("Revenir au tapis vert d’origine", "feltDefault", "line-btn wide") : ""}
      <p class="muted small">${it.kind === "back" || it.kind === "felt" ? "Visible uniquement sur votre écran : les autres joueurs gardent leurs propres choix." : it.kind === "emoji" || it.kind === "reaction" ? "Apparaît quelques secondes près de votre avatar, sans masquer les cartes." : it.kind === "effect" ? "Joué à la table en cas de victoire, visible par tous les joueurs." : "Visible par tous les joueurs à votre table."} Purement cosmétique, aucun avantage de jeu.</p></div>`,
    "sheet-modal shop-item-modal",
  );
}
function shopFundsModal(it, missing) {
  const w = state.player.wallet;
  const free = [
    btn("🎯 Défis du jour", "challenges", "menu-item"),
  ].join("");
  modal(
    `<div class="confirm"><span class="confirm-icon">🪙</span><h2>Solde insuffisant</h2>
    <p>${e(it.name)} coûte <b>${jetons(it.price)}</b>. Il vous manque <b>${jetons(missing)}</b>.</p>
    <p class="muted small">Les jetons engagés dans une partie en cours ne peuvent pas être dépensés.</p>
    <h3 class="wallet-sub">Gratuit d’abord</h3>
    <div class="menu-list wide">${free}</div>
    ${packSuggest(missing)}
    ${btn("Plus tard", "close", "line-btn wide")}</div>`,
    "confirm-modal",
  );
}
// Offrir un objet à un ami : jamais de jetons envoyés, juste un objet (+ un petit mot).
function shopGiftAsk(id) {
  const it = shopItem(id);
  const friends = state.player.friends ?? [];
  modal(
    `<div class="confirm"><div class="shop-modal-art sa-${it.cat} small">${itemArt(it)}</div><h2>Offrir ${e(it.name)}</h2>
    <p class="muted small">${jetons(it.price)}${euroOf(it.price)} débités de votre solde ; votre ami reçoit l’objet, jamais des jetons.</p>
    ${
      friends.length
        ? `<form id="gift-form" class="stack" data-id="${it.id}">
        <label>À qui ?<select name="to" required>${friends.map((f) => `<option value="${f.id}">${e(f.name)}</option>`).join("")}</select></label>
        <label>Petit mot <small>facultatif</small><textarea name="note" maxlength="140" rows="2" placeholder="Pour toi !"></textarea></label>
        <button class="gold-btn wide">Offrir</button>
      </form>`
        : `<p class="muted">Ajoutez des amis pour pouvoir leur offrir un objet.</p>${btn("Mes amis", "friends", "line-btn wide")}`
    }
    ${btn("Annuler", "close", "line-btn wide")}</div>`,
    "confirm-modal",
  );
}
function shopBuyAsk(id) {
  const it = shopItem(id),
    p = state.player;
  if (!p.account) {
    go("register");
    return toast("Créez un compte pour acheter dans la boutique");
  }
  const avail = p.wallet.available / 2;
  if (avail < it.price) return shopFundsModal(it, it.price - avail);
  modal(
    `<div class="confirm"><div class="shop-modal-art sa-${it.cat} small">${itemArt(it)}</div><h2>Acheter ${e(it.name)} ?</h2>
    <div class="buy-lines"><div><span>Prix</span><b>${jetons(it.price)}</b></div><div><span>Solde disponible</span><b>${jetons(avail)}</b></div><div class="after"><span>Solde après achat</span><b>${jetons(avail - it.price)}</b></div></div>
    <div class="stack">${btn("Confirmer l’achat", "shopBuy", "gold-btn wide", `data-id="${it.id}"`)}${btn("Annuler", "close", "line-btn wide")}</div></div>`,
    "confirm-modal",
  );
}
let shopBuying = false;
function shopBuy(id) {
  if (shopBuying) return; // double appui : une seule requête
  shopBuying = true;
  setTimeout(() => (shopBuying = false), 3000);
  ask("shopBuy", { id }, () => {
    shopBuying = false;
    tone([523, 659, 784], 0.08, 0.05);
    toast("Achat réussi !");
    reopenWhen(id, (it) => it.owned);
  });
}
// La fiche se rouvre dès que l'état synchronisé du serveur reflète l'achat ou l'équipement.
function reopenWhen(id, ready, tries = 40) {
  const it = shopItem(id);
  if ((it && ready(it)) || tries <= 0) return shopItemModal(id);
  setTimeout(() => reopenWhen(id, ready, tries - 1), 75);
}
function shopUse(id) {
  const it = shopItem(id);
  if (it.kind === "avatar") cmd("profile", { avatar: id });
  else if (it.kind === "emoji") {
    const fav = state.player.shop.favorites;
    cmd("shopFavorites", { ids: fav.includes(id) ? fav.filter((x) => x !== id) : [...fav, id] });
  } else cmd("equip", { id });
  toast(it.kind === "emoji" ? "Favoris mis à jour" : "C’est équipé !");
  const before = itemStatus(it);
  reopenWhen(id, (x) => itemStatus(x) !== before);
}

// Astuce de joueur : une par moment (table, donne), stable d'un rafraîchissement à l'autre.
const tipCache = new Map();
function tipLine(key) {
  if (!tipCache.has(key)) tipCache.set(key, nextTip());
  const tip = tipCache.get(key);
  return `<p class="tip-line"><span>💡 Astuce · ${e(tip.category)}</span>${e(tip.text)}</p>`;
}

// ———————————————————————————————————————————————————————————— salon d'attente
// Joueurs connectés à proposer : une touche les invite ; sans réponse, un robot prend la place.
function onlineBlock(t, me, free) {
  const list = state.online ?? [];
  if (t.quick || me < 0 || !free || !list.length) return ""; // personne d'autre en ligne : rien d'affiché
  return `<h2 class="section">Joueurs en ligne <small class="muted">(${list.length})</small></h2>
    <div class="list online-list">${
      list
        .map((o) => `<div class="online-row">${avatar(o.avatar)}<span><b>${e(o.name)}</b><small>${o.friend ? "Ami · " : ""}${o.busy ? "En partie" : "Disponible"}</small></span>${o.invited ? '<span class="tag-ok">Invité ✓</span>' : btn("Inviter", "inviteOnline", "gold-btn small", `data-id="${o.id}"`, o.busy)}</div>`)
        .join("") || '<p class="empty">Personne d’autre n’est connecté pour l’instant.</p>'
    }</div>
    ${t.fillBots && !t.stake ? `<p class="hint mid">Sans réponse sous ${15} s, des robots complètent la table et la partie démarre.</p>` : ""}`;
}
// ———————————————————————————————————————————————————————————— table de jeu
function sheetView(g, t, me) {
  if (!sheet) return "";
  const close = btn("✕", "closeSheet", "sheet-close", 'aria-label="Fermer"');
  let body = "";
  if (sheet === "react")
    body = `${favEmojis().length ? `<h3>Mes emojis</h3><div class="react-grid emo-grid">${favEmojis().map((it) => btn(`<img src="${it.img}" alt="${e(it.name)}">`, "sendReaction", "react-btn emo", `data-id="${it.id}"`)).join("")}</div>` : ""}<h3>Réactions</h3><div class="react-grid">${REACTIONS.map((r) => btn(`<b>${r.emoji}</b>${r.text ? `<small>${e(r.text)}</small>` : ""}`, "sendReaction", "react-btn", `data-id="${r.id}"`)).join("")}</div><p class="muted small">Messages prédéfinis : impossible d’y décrire sa main. Une réaction toutes les quelques secondes.</p>`;
  if (sheet?.startsWith("player:")) body = playerSheet(sheet.slice(7));
  if (sheet === "menu") {
    const tile = (ic, label, action) => btn(`<span class="pm-icon" aria-hidden="true">${icon(ic)}</span><span class="pm-tile-label">${label}</span>${icon("chevron","pm-chevron")}`, action, "menu-item pm-tile");
    const preference = (ic, label, enabled, on, off, action) => btn(`<span class="pm-icon" aria-hidden="true">${icon(ic)}</span><span class="pm-pref-label"><b>${label}</b><small>${enabled ? on : off}</small></span><span class="pm-switch ${enabled ? "on" : ""}" aria-hidden="true"></span>`, action, "menu-item pm-preference", `role="switch" aria-checked="${!!enabled}" aria-label="${label}"`);
    const utility = (ic, label, action, danger = false) => btn(`<span class="pm-icon" aria-hidden="true">${icon(ic)}</span><span>${label}</span>${icon("chevron","pm-chevron")}`, action, `menu-item pm-utility ${danger ? "danger" : ""}`);
    body = `<header class="pm-head"><span class="pm-emblem" aria-hidden="true">${icon("cards")}</span><h3 id="game-menu-title">Menu de la partie</h3></header>
    <div class="pm-tiles">
      ${tile("cards", "Annonces de la donne", "auction")}
      ${tile("chart", "Scores des donnes", "scores")}
      ${tile("chat", "Discussion", "chat")}
      ${tile("doc", "Règles de la table", "rulesInfo")}
    </div>
    <h4 class="pm-group-title">Préférences de jeu</h4>
    <div class="pm-preferences">
      ${preference("sound", "Sons", sound, "Activés", "Coupés", "sound")}
      ${"vibrate" in navigator ? preference("bolt", "Vibrations", vibra, "Activées", "Coupées", "vibra") : ""}
      ${preference("star", "Animations", state.player.settings.animations, "Activées", "Réduites", "toggleAnim")}
    </div>
    ${t.money ? `<div class="menu-info">${coins(t.money.stake)} mise · ${fmt(t.money.seats.find((x) => x.seat === me)?.engaged ?? 0)} engagés</div>` : ""}
    <div class="pm-utilities">
      ${t.vip && t.owner === state.player.id ? utility("link", "Copier le lien d’invitation", "copyInvite") : ""}
      ${utility("help", "Signaler un problème", "report")}
      ${g.phase === "finished" ? "" : utility("logout", "Quitter la partie", "quitGame", true)}
    </div>`;
  }
  if (sheet === "auction")
    body = `<h3>Annonces · donne ${g.deal}</h3><ol class="auction-list">${(g.auction ?? []).map((a) => `<li class="${a.seat % 2 === me % 2 ? "us" : "them"}">${avatar(t.seats[a.seat]?.avatar)}<b>${e(t.seats[a.seat]?.name)}</b><span>${a.type === "bid" ? `${amountLabel(a.amount)} ${suitHtml(a.suit)}` : a.type === "pass" ? "Passe" : a.type === "counter" ? "Contre !" : "Surcontre !"}</span></li>`).join("") || '<li class="empty">Aucune annonce pour l’instant.</li>'}</ol>`;
  if (sheet === "scores")
    body = `<h3>Scores · objectif ${t.rules.target}</h3><div class="score-table"><div class="st-head"><span>Donne</span><span>Contrat</span><span>Nous</span><span>Eux</span></div>${g.history.slice(-6).map((h) => `<div class="st-row"><span>${h.deal}</span><span>${amountLabel(h.contract.amount)} ${suitHtml(h.contract.suit)} ${h.made ? "✓" : "✗"}</span><b>${h.score[me % 2]}</b><b>${h.score[1 - (me % 2)]}</b></div>`).join("") || '<p class="empty">Les scores apparaîtront après la première donne.</p>'}<div class="st-total"><span>Total</span><span></span><b>${g.scores[me % 2]}</b><b>${g.scores[1 - (me % 2)]}</b></div></div>`;
  if (sheet === "chat") {
    seenChat = t.chat.length;
    const live = g.phase !== "finished";
    body = `<h3>Discussion</h3><div class="chat-log">${t.chat.filter((m) => !state.player.hidden.includes(m.pid)).slice(-30).map((m) => `<p class="${m.pid === state.player.id ? "mine" : ""}"><b>${e(m.name)}${m.pid && m.pid !== state.player.id ? ` ${btn("⋯", "player", "mini", `data-id="${m.pid}" aria-label="Options"`)}` : ""}</b>${e(m.text)}</p>`).join("") || '<p class="empty">Un petit mot pour la table ?</p>'}</div>
      <div class="reactions">${REACTIONS.map((r) => btn(e(r.text || r.emoji), "reaction", "chip-btn", `data-text="${e(r.text || r.emoji)}"`)).join("")}</div>
      ${live ? '<p class="muted small">Pendant la donne, seuls les messages prédéfinis sont permis.</p>' : '<form id="chat-form" class="chat-form"><input name="text" maxlength="280" placeholder="Votre message…" aria-label="Message" autocomplete="off" required><button class="pill small">Envoyer</button></form>'}`;
  }
  if (sheet === "lastTrick") {
    const p = g.tricks.at(-1);
    const c = contractInfo(g, t, me);
    body = p
      ? `<h3>Dernier pli</h3>${c ? `<p class="lt-contract ${c.ours ? "us" : "them"}">${c.team} — ${c.amount} ${suitHtml(c.suit)}${c.mult > 1 ? ` · ${multLabel(c.mult)}` : ""}</p>` : ""}
        <div class="lt-cards">${p.cards.map((x) => `<figure class="${x.seat === p.winner ? "winner" : ""}"><img ${cardAttrs(x.card)} alt="${cardName(x.card)}"><figcaption>${e(t.seats[x.seat]?.name)}</figcaption></figure>`).join("")}</div>
        <p class="lt-winner">★ <b>${e(t.seats[p.winner]?.name)}</b> remporte ${p.points} points</p><p class="muted small">Touchez pour fermer</p>`
      : '<h3>Dernier pli</h3><p class="empty">Aucun pli joué pour l’instant.</p>';
  }
  return `<div class="sheet-backdrop ${sheet === "lastTrick" ? "centered" : ""}" data-action="closeSheet"><section class="sheet sheet-${sheet}" role="dialog" aria-modal="true"${sheet === "menu" ? ' aria-labelledby="game-menu-title"' : ""}>${close}${body}</section></div>`;
}
function playerSheet(id) {
  const t = state.table;
  const s = t?.seats.find((x) => x?.id === id) ?? state.player.friends.find((f) => f.id === id);
  const name = s?.name ?? "Joueur";
  const friend = state.player.friends.some((f) => f.id === id);
  const hidden = state.player.hidden.includes(id);
  const blocked = state.player.blocked.includes(id);
  return `<div class="player-card">${avatar(s?.avatar, "lg")}<div><h3>${e(name)}</h3><small class="muted">${e(s?.tag ?? "")}</small></div></div>
    <div class="menu-list">
      ${friend || blocked ? "" : btn("👥 Demander en ami", "friendRequest", "menu-item", `data-id="${id}"`)}
      ${btn(hidden ? "👁️ Afficher ses messages et réactions" : "🙈 Masquer ses messages et réactions", "hide", "menu-item", `data-id="${id}" data-on="${!hidden}"`)}
      ${btn(blocked ? "✅ Débloquer" : "⛔ Bloquer", "block", "menu-item", `data-id="${id}" data-on="${!blocked}"`)}
      ${btn("🚩 Signaler", "reportPlayer", "menu-item danger", `data-id="${id}" data-name="${e(name)}"`)}
    </div><p class="muted small">Bloquer n’interrompt pas la partie en cours et ne change rien aux jetons engagés.</p>`;
}
// ———————————————————————————————————————————————————————————— pages (maquettes « Contrée »)
// Raccourcis de l'accueil : médaillon doré avec une icône dessinée, libellé dessous.
const QICONS = {
  gift: '<rect x="9" y="22" width="30" height="20" rx="3" fill="#c0392b"/><rect x="7" y="15" width="34" height="9" rx="2.5" fill="#e74c3c"/><rect x="21" y="15" width="6" height="27" fill="#ffd36a"/><path d="M24 15c-3-7-11-8-11-3s7 3 11 3zm0 0c3-7 11-8 11-3s-7 3-11 3z" fill="none" stroke="#ffd36a" stroke-width="3" stroke-linejoin="round"/>',
  wheel: '<circle cx="24" cy="24" r="17" fill="#1e7f6e"/><path d="M24 24V7a17 17 0 0 1 14.7 8.5zM24 24l14.7 8.5A17 17 0 0 1 24 41zM24 24 9.3 32.5A17 17 0 0 1 9.3 15.5z" fill="#e74c3c"/><circle cx="24" cy="24" r="17" fill="none" stroke="#ffd36a" stroke-width="3"/><circle cx="24" cy="24" r="4" fill="#ffd36a"/><path d="M24 2l-4 7h8z" fill="#fff3c0"/>',
  friends: '<circle cx="17" cy="17" r="6.5" fill="#ffd36a"/><path d="M5 38c1-8 6-12 12-12s11 4 12 12z" fill="#ffd36a"/><circle cx="32" cy="19" r="5.5" fill="#7fd1c0"/><path d="M27 27.5c1.5-.9 3.2-1.5 5-1.5 5.5 0 9.5 4 10.5 11H31c-.5-4-1.8-7.2-4-9.5z" fill="#7fd1c0"/>',
  rank: '<path d="M14 8h20v9a10 10 0 0 1-20 0z" fill="#ffd36a"/><path d="M14 11H8c0 6 3 9 7 9M34 11h6c0 6-3 9-7 9" fill="none" stroke="#ffd36a" stroke-width="3"/><rect x="21" y="26" width="6" height="7" fill="#e0a92e"/><rect x="15" y="33" width="18" height="6" rx="2" fill="#ffd36a"/><path d="M24 11l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7-3.2 1.7.6-3.6-2.6-2.5 3.6-.5z" fill="#fff3c0"/>',
};
const qtile = (name, label, action, attrs = "", extra = "") =>
  `<button type="button" class="qtile" data-action="${action}" ${attrs}><span class="qmed ${QIMG[name] ? "qmed-img" : ""}">${QIMG[name] ? `<img src="${QIMG[name]}" alt="" draggable="false">` : `<svg viewBox="0 0 48 48" aria-hidden="true">${QICONS[name]}</svg>`}${extra}</span><b>${label}</b></button>`;
// Icônes illustrées de Jacques (22/12) pour les raccourcis de l'accueil.
const QIMG = { gift: "/decor/icon-parrainer.webp", friends: "/decor/icon-amis.webp", rank: "/decor/icon-classement.webp" };
const logo = (sub = "") => `<div class="logo"><img class="logo-img" src="/decor/logo.webp" alt="Belote Prestige" draggable="false">${sub ? `<em>${sub}</em>` : ""}</div>`;
// Thème d'affichage (habillage seulement) : « classique » par défaut, « arcade » en option.
// Mémorisé sur l'appareil ; retour arrière = décocher le réglage.
// Thème Arcade retiré des réglages : tout le monde est sur le thème classique (code Arcade conservé).
let skin = "classique";
const arcade = () => skin === "arcade";
document.documentElement.dataset.skin = skin;
// Accueil Arcade : mode présélectionné (contrée / classique), mémorisé localement.
let arcMode = readLocal("beloteMode") === "classique" ? "classique" : "contree";
let pageStack = [];
function go(name, params = {}) {
  if (page.name && page.name !== name) pageStack.push(page);
  setPage({ name, params });
  closeModal();
  render();
  scrollTo(0, 0);
}
function back() {
  setPage(pageStack.pop() ?? { name: "home", params: {} });
  render();
}
function shell(body, { backBtn = true, tabs = false, vip = false, cls = "", right = "", sub = "" } = {}) {
  return `<div class="page ${vip ? "theme-vip" : "theme-club"} ${cls}">
    <div class="ambient" aria-hidden="true"><i class="lamp l1"></i><i class="lamp l2"></i><i class="leaf f1"></i><i class="leaf f2"></i></div>
    <header class="page-top">${backBtn ? btn(icon("back"), "back", "round-btn", 'aria-label="Retour"') : '<span class="round-spacer"></span>'}${logo(sub || (vip ? "Entre amis" : ""))}${right || '<span class="round-spacer"></span>'}</header>
    <main class="page-body">${body}</main>
    ${tabs ? tabBar() : ""}
  </div>`;
}
function tabBar() {
  // Barre du bas (tous thèmes) : Boutique · Tournois · Jouer · Amis · Profil.
  {
    const on = (n) => (page.name === n || (n === "home" && ["home", "vip"].includes(page.name)) ? "on" : "");
    const pending = state.player.friendIn.length;
    return `<nav class="tabbar a-tabbar" aria-label="Navigation">
      <button type="button" class="tab ${on("boutique")}" data-action="go" data-page="boutique"><i class="a-suit">♣</i><span>Boutique</span></button>
      <button type="button" class="tab ${on("tournaments")}" data-action="go" data-page="tournaments"><i class="a-suit">♦</i><span>Tournois</span></button>
      <button type="button" class="tab a-tab-play ${on("home")}" data-action="go" data-page="home"><i class="a-suit">♠</i><span>Jouer</span></button>
      <button type="button" class="tab" data-action="friends"><i class="a-suit">♥${pending ? `<em class="badge-n">${pending}</em>` : ""}</i><span>Amis</span></button>
      <button type="button" class="tab ${on("settings")} ${on("profile")}" data-action="go" data-page="profile">${avatar(state.player.avatar)}<span>Profil</span></button>
    </nav>`;
  }
}
const field = (ic, name, type, label, extra = "") =>
  `<label class="field">${icon(ic)}<input name="${name}" type="${type}" placeholder="${label}" aria-label="${label}" ${extra}>${type === "password" ? `<button type="button" class="eye" data-action="peek" aria-label="Afficher le mot de passe">${icon("eye")}</button>` : ""}</label>`;
function socialButtons() {
  // iPhone (appli native) : Google refuse la connexion dans une fenêtre web intégrée ; seul Apple (natif) y est proposé.
  const iosApp = window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform?.() === "ios";
  // Android (appli native) : ni Google (refusé dans une fenêtre web intégrée) ni Apple (fenêtre web) ne fonctionnent ; connexion par e-mail seulement.
  if (window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform?.() === "android") return "";
  const b = (p, label, logoHtml) =>
    `<button type="button" class="social ${p}" data-action="oidc" data-provider="${p}" ${authConfig[p] ? "" : "disabled"}>${logoHtml}<span>${label}</span>${authConfig[p] ? "" : "<small>bientôt</small>"}</button>`;
  return `<div class="or"><span>Ou continuer avec</span></div><div class="socials">${b("apple", "Continuer avec Apple", `<svg class="s-apple" viewBox="19 15 18 21" width="18" height="21" aria-hidden="true" focusable="false"><path fill="#000" fill-rule="nonzero" d="M28.2226562,20.3846154 C29.0546875,20.3846154 30.0976562,19.8048315 30.71875,19.0317864 C31.28125,18.3312142 31.6914062,17.352829 31.6914062,16.3744437 C31.6914062,16.2415766 31.6796875,16.1087095 31.65625,16 C30.7304687,16.0362365 29.6171875,16.640178 28.9492187,17.4494596 C28.421875,18.06548 27.9414062,19.0317864 27.9414062,20.0222505 C27.9414062,20.1671964 27.9648438,20.3121424 27.9765625,20.3604577 C28.0351562,20.3725366 28.1289062,20.3846154 28.2226562,20.3846154 Z M25.2929688,35 C26.4296875,35 26.9335938,34.214876 28.3515625,34.214876 C29.7929688,34.214876 30.109375,34.9758423 31.375,34.9758423 C32.6171875,34.9758423 33.4492188,33.792117 34.234375,32.6325493 C35.1132812,31.3038779 35.4765625,29.9993643 35.5,29.9389701 C35.4179688,29.9148125 33.0390625,28.9122695 33.0390625,26.0979021 C33.0390625,23.6579784 34.9140625,22.5588048 35.0195312,22.474253 C33.7773438,20.6382708 31.890625,20.5899555 31.375,20.5899555 C29.9804688,20.5899555 28.84375,21.4596313 28.1289062,21.4596313 C27.3554688,21.4596313 26.3359375,20.6382708 25.1289062,20.6382708 C22.8320312,20.6382708 20.5,22.5950413 20.5,26.2911634 C20.5,28.5861411 21.3671875,31.013986 22.4335938,32.5842339 C23.3476562,33.9129053 24.1445312,35 25.2929688,35 Z"/></svg>`)}${iosApp ? "" : b("google", "Continuer avec Google", '<span class="s-google">G</span>')}</div>`;
}
const levelTitle = () => {
  const l = state.player.progress.level;
  return ["Joueur débutant", "Joueur habitué", "Joueur confirmé", "Joueur expert", "Pilier du salon"][l.index] ?? "Joueur passionné";
};

function welcomePage() {
  return shell(
    `<div class="welcome">
      <img class="art welcome-art" src="/decor/accueil.webp" alt="" draggable="false">
      <h1 class="script">À vous de jouer !</h1><div class="orn-line">✦</div>
      <div class="mini-fan">${["7S", "8H", "9D", "JC", "QS", "10H", "AC", "KD"].map((c, i) => `<img class="mf${i}" ${cardAttrs(c)} alt="">`).join("")}</div>
      <div class="stack">${btn("Créer un compte", "go", "gold-btn wide", 'data-page="register"')}${btn("Se connecter", "go", "line-btn wide", 'data-page="login"')}</div>
      <div class="legal-links"><a href="/confidentialite">Confidentialité</a> · <a href="/assistance">Assistance</a> · <a href="/suppression-compte">Supprimer mon compte</a></div>
    </div>`,
    { backBtn: false, cls: "page-welcome" },
  );
}
function registerPage() {
  return shell(
    `<h1 class="page-title">Créer mon compte</h1>
    <form id="register-form" class="stack">
      ${field("user", "name", "text", "Pseudo", 'minlength="2" maxlength="24" autocomplete="nickname" required')}
      ${field("mail", "email", "email", "E-mail", 'autocomplete="email" required')}
      ${field("lock", "password", "password", "Mot de passe", 'minlength="8" autocomplete="new-password" required')}
      <label class="check"><input type="checkbox" name="terms" required><span></span>J’accepte les ${btn("conditions d’utilisation", "go", "inline-link", 'data-page="legal"')} et la ${btn("politique de confidentialité", "go", "inline-link", 'data-page="legal"')}.</label>
      <button class="gold-btn wide">Créer mon compte</button>
    </form>
    ${socialButtons()}
    <p class="foot-link">Déjà inscrit ? ${btn("Se connecter", "go", "inline-link", 'data-page="login"')}</p>`,
  );
}
function loginPage() {
  return shell(
    `<img class="art login-art" src="/decor/connexion.webp" width="941" height="470" alt="" draggable="false">
    <h1 class="page-title">Heureux de vous revoir !</h1>
    <form id="login-form" class="stack">
      ${field("mail", "email", "email", "E-mail", `autocomplete="email" required value="${e(localStorage.getItem("lastEmail") ?? "")}"`)}
      ${field("lock", "password", "password", "Mot de passe", 'minlength="8" autocomplete="current-password" required')}
      <div class="right">${btn("Mot de passe oublié ?", "go", "inline-link", 'data-page="forgot"')}</div>
      <button class="gold-btn wide">Se connecter</button>
    </form>
    ${socialButtons()}
    <p class="foot-link">Pas encore de compte ? ${btn("Créer un compte", "go", "inline-link", 'data-page="register"')}</p>`,
  );
}
function forgotPage() {
  return shell(
    `<img class="art illus" src="/decor/cle.webp" alt="" draggable="false">
    <h1 class="page-title">Retrouver mon compte</h1>
    <p class="lead">Entrez votre adresse e-mail pour recevoir un lien de réinitialisation.</p>
    <form id="forgot-form" class="stack">${field("mail", "email", "email", "E-mail", 'autocomplete="email" required')}<button class="gold-btn wide">Envoyer le lien</button></form>
    ${page.params.sent ? `<div class="ok-box">${icon("check", "ok-ico")}<div><b>Lien envoyé !</b><small>Si un compte existe, un e-mail vient de vous être envoyé.</small></div></div>` : ""}
    <hr class="sep">${btn(`${icon("back")} Retour à la connexion`, "go", "text-link", 'data-page="login"')}`,
  );
}
function resetPage() {
  return shell(
    `<img class="art illus" src="/decor/cle.webp" alt="" draggable="false"><h1 class="page-title">Nouveau mot de passe</h1>
    <form id="reset-form" class="stack">${field("lock", "password", "password", "Nouveau mot de passe", 'minlength="8" autocomplete="new-password" required')}<button class="gold-btn wide">Enregistrer</button></form>`,
  );
}
function verifyPage() {
  const a = state.player.account;
  return shell(
    `<img class="art illus" src="/decor/enveloppe.webp" alt="" draggable="false">
    <h1 class="page-title">Vérifiez votre e-mail</h1>
    <p class="lead">Un lien vous attend dans votre boîte mail${a?.email ? ` <b>${e(a.email)}</b>` : ""}.</p>
    <div class="stack">${btn("J’ai vérifié mon e-mail", "checkVerified", "gold-btn wide")}${btn(`${icon("refresh")} Renvoyer le lien`, "resend", "line-btn wide")}${btn(`${icon("pen")} Changer d’adresse e-mail`, "changeEmail", "text-link")}</div>`,
  );
}
function featureCard(action, data, cls, title, sub, art) {
  return `<button type="button" class="feature ${cls}" data-action="${action}" ${data}><span class="f-art">${art}</span><span class="f-text"><b>${title}</b><small>${sub}</small></span><span class="f-go">${icon("chevron")}</span></button>`;
}
function nextTourLine() {
  const t = (state.tournaments ?? []).find((x) => ["soon", "open", "closed", "ready", "running"].includes(x.stage));
  return t ? `${e(t.name)} · ${dt(t.start)}` : "Élimination directe sur inscription";
}
// Vérification de l'adresse : proposée seulement quand l'envoi d'e-mails est configuré sur le
// serveur (RESEND_API_KEY + BELOTE_MAIL_FROM). Sans cela, le compte est pleinement utilisable.
const needVerify = () => !!(state.player.account && !state.player.account.verified && authConfig.mail);
// Accueil du thème Arcade : mêmes actions que l'accueil classique, autre mise en page.
const A_ICONS = {
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12M12 8c-2-4-6-4-6-1.5S10 8 12 8zm0 0c2-4 6-4 6-1.5S14 8 12 8z"/>',
  wheel: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M12 3v7M12 14v7M3 12h7M14 12h7M5.6 5.6l5 5M13.4 13.4l5 5M18.4 5.6l-5 5M10.6 13.4l-5 5"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5c0 3 1.5 5 4 5M16 6h3c0 3-1.5 5-4 5M12 13v4M8 20h8M9 17h6v3H9z"/>',
};
const aIcon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${A_ICONS[k]}</svg>`;
function playHero() {
  const classic = arcMode === "classique";
  const online = state.onlineCount ?? 0;
  return `<section class="a-hero">
      <div class="a-hero-art"><img src="/decor/${classic ? "rapide-classique" : "rapide-contree"}.webp" alt="" draggable="false"><span class="a-tag coral">Partie rapide</span>${online ? `<span class="a-tag dark"><i class="a-dot"></i>${fmt(online)} en ligne</span>` : ""}</div>
      <div class="a-seg" role="group" aria-label="Variante">
        <button type="button" class="${classic ? "" : "on"}" data-action="arcMode" data-mode="contree" aria-pressed="${!classic}">Contrée</button>
        <button type="button" class="${classic ? "on" : ""}" data-action="arcMode" data-mode="classique" aria-pressed="${classic}">Classique</button>
      </div>
      <button type="button" class="gold-btn a-play" data-action="${classic ? "quickClassic" : "quick"}">JOUER<small class="a-play-sub">Partie rapide en 750 points · gratuite</small></button>
    </section>`;
}
function challengeArt() {
  return '<img class="prestige-challenge-art" src="/decor/prestige-series.webp" alt="" draggable="false">';
}
function challengeBanners() {
  const progress = state.player.winSeries ?? { current: 0, best: 0 };
  const status = progress.current > 0 ? `${fmt(progress.current)} victoire${progress.current === 1 ? "" : "s"} de suite` : "Enchaînez les victoires";
  return `<section class="prestige-challenges" aria-label="Défis Prestige">
    <h2 class="section orn-title">Défis Prestige</h2>
    <div class="prestige-challenge-grid">
      <button type="button" class="prestige-challenge prestige-series" data-action="go" data-page="challenge-series">
        ${challengeArt()}
        <span class="prestige-challenge-copy"><b>Série infernale</b><span class="prestige-challenge-desc">${status}</span><span class="prestige-challenge-cta">Viser la légende ${icon("chevron", "tiny")}</span></span>
      </button>
    </div>
  </section>`;
}
function challengePage() {return shell(seriesCard(),{tabs:true,cls:"page-prestige-challenge"});}
function seriesCard() {
  const s = state.player.winSeries ?? { current: 0, best: 0 };
  const milestones = [[3,"🥉","Bronze"],[5,"🥈","Argent"],[7,"🥇","Or"],[9,"💎","Diamant"],[10,"👑","Légende"]];
  const next = milestones.find(([n]) => n > s.current);
  return `<header class="prestige-challenge prestige-series prestige-challenge-hero">
    ${challengeArt()}
    <div class="prestige-challenge-copy"><h1>Série infernale</h1><p>Dix victoires de suite pour devenir une légende.</p></div>
  </header>
    <section class="prestige-panel prestige-series-panel">
      ${btn(state.player.account ? 'Jouer <small>Partie classée gratuite</small>' : "Créer un compte", state.player.account ? "quick" : "go", "gold-btn wide prestige-play series-play", state.player.account ? "" : 'data-page="register"')}
      <div class="prestige-stats"><div><small>Votre série</small><b>${fmt(s.current)} <small>/ 10</small></b></div><div><small>Votre record</small><b>${fmt(s.best)}</b></div></div>
      <div class="prestige-track"><progress max="10" value="${Math.min(10, Math.max(0, Number(s.current) || 0))}" aria-label="Progression vers la légende"></progress></div>
      <ol class="prestige-milestones">${milestones.map(([n,ic,label])=>`<li class="${s.current >= n ? "reached" : ""}"><span class="prestige-medal" aria-hidden="true">${ic}</span><b>${n}</b><small>${label}</small></li>`).join("")}</ol>
      <p class="prestige-next">${next ? `Prochain palier : <b>${next[2]}</b> · encore ${next[0]-s.current} victoire${next[0]-s.current === 1 ? "" : "s"}` : "<b>Palier Légende atteint !</b>"}</p>
      <p class="prestige-note">En cas de défaite ou d’abandon en cours de partie, votre série repart à zéro. Votre record reste acquis.</p>
      ${btn(`${icon("trophy")} Classement de la Série infernale`, "go", "line-btn wide series-ranking", 'data-page="classement" data-tab="series"')}
    </section>`;
}
function arcadeHome() {
  const p = state.player;
  const l = p.progress.level;
  const classic = arcMode === "classique";
  const online = state.onlineCount ?? 0;
  const levels = stakeLevels();
  return shell(
    `<div class="a-hud">
      <button type="button" class="a-me" data-action="go" data-page="profile" aria-label="Mon profil">${avatar(p.avatar)}<i class="a-lvl">${l.index + 1}</i></button>
      <div class="a-me-txt"><b>${e(p.name)}</b><div class="bar a-xp"><i class="w${Math.round(l.progress * 20) * 5}"></i></div></div>
      ${rankingBadge()}
    </div>
    <img class="a-logo" src="/decor/logo.webp" alt="Belote Prestige" draggable="false">
    ${needVerify() ? `<button type="button" class="notice-row" data-action="go" data-page="verify">${icon("mail")} Confirmez votre adresse e-mail ${icon("chevron", "tiny")}</button>` : ""}
    ${p.account ? "" : `<button type="button" class="notice-row" data-action="go" data-page="register">${icon("user")} Créez votre compte pour enregistrer votre classement ${icon("chevron", "tiny")}</button>`}
    ${invitesBlock()}
    ${playHero()}
    ${challengeBanners()}
    ${friendsOnline()}
    ${levels.length ? `<h2 class="a-h">Tables</h2>${stakeGrid(levels)}` : ""}
    <h2 class="a-h">Tournois</h2>
    ${(() => {
      const tour = (state.tournaments ?? []).find((x) => ["soon", "open", "closed", "ready", "running"].includes(x.stage));
      const tag = tour?.stage === "open" ? "Inscriptions ouvertes" : tour?.stage === "running" ? "En cours" : tour ? "Bientôt" : "";
      return `<button type="button" class="a-banner a-tour" data-action="go" data-page="tournaments"><img src="/decor/club-vip.webp" alt="">${tag ? `<span class="a-tag coral">${tag}</span>` : ""}<b>${tour ? e(tour.name) : "Tournois"}</b><small>${nextTourLine()}</small></button>`;
    })()}
    <button type="button" class="a-banner a-vip" data-action="go" data-page="vip"><img src="/decor/f-vip.webp" alt=""><b>Jouer entre amis</b><small>Tables privées gratuites</small></button>
    <div class="a-shortcuts">
      ${p.account ? `<button type="button" data-action="referral"><span class="a-sc">${aIcon("gift")}</span>Parrainer</button>` : ""}
      
      <button type="button" data-action="go" data-page="classement"><span class="a-sc">${aIcon("trophy")}</span>Classement</button>
    </div>`,
    { backBtn: false, tabs: true, cls: "page-home page-arcade" },
  );
}
function homePage() {
  if (arcade()) return arcadeHome();
  const p = state.player;
  const pending = p.friendIn.length;
  // Parties réellement en cours sur les tables publiques (chacune a au moins un joueur).
  const live = state.tables.filter((t) => t.status === "Partie en cours").length;
  return shell(
    `<div class="shop-head home-head">${coinHead()}</div>
    <div class="me-row">
      <button type="button" class="me" data-action="go" data-page="profile">${framed(avatar(p.avatar, "lg ring"))}<span><b>${e(p.name)} ${icon("chevron", "tiny")}</b><small>${levelTitle()}</small></span></button>
    </div>
    ${needVerify() ? `<button type="button" class="notice-row" data-action="go" data-page="verify">${icon("mail")} Confirmez votre adresse e-mail ${icon("chevron", "tiny")}</button>` : ""}
    ${p.account ? "" : `<button type="button" class="notice-row" data-action="go" data-page="register">${icon("user")} Créez votre compte pour enregistrer votre classement ${icon("chevron", "tiny")}</button>`}
    ${playHero()}
    ${challengeBanners()}
    ${live ? `<p class="live-now"><i class="live-dot"></i>${live} partie${live > 1 ? "s" : ""} en cours en ce moment</p>` : ""}
    ${invitesBlock()}
    ${friendsOnline()}
    ${stakeLevels().length ? `<h2 class="section orn-title">Tables contrée en 1000 points</h2>${stakeGrid(stakeLevels())}` : ""}
    <div class="features">
      ${featureCard("go", 'data-page="vip"', "f-vip", "Jouer entre amis", "Votre table privée", '<img src="/decor/f-vip.webp" alt="">')}
      ${featureCard("go", 'data-page="tournaments"', "f-tour", "Tournois", nextTourLine(), '<img src="/decor/club-vip.webp" alt="">')}
    </div>
    <div class="quick-tiles">
      ${state.player.account ? qtile("gift", "Parrainer", "referral") : ""}
      
      ${qtile("friends", "Amis", "friends", "", pending ? `<i class="badge-n">${pending}</i>` : "")}
      ${qtile("rank", "Classement", "go", 'data-page="classement"')}
    </div>
    <div class="stat-strip"><div>${icon("trophy")}<b>${p.stats.wins}</b><small>Victoires</small></div><div>${icon("chart")}<b>${p.stats.games}</b><small>Parties</small></div></div>`,
    { backBtn: false, tabs: true, cls: "page-home page-coinhead" },
  );
}
function tablesPage() {
  const myPublic = state.player.myTables.filter((t) => !t.vip);
  // Seules les tables qu'on peut rejoindre : une place libre, pas de partie en cours.
  // Les parties rapides se remplissent toutes seules (« Jouer maintenant ») : jamais listées.
  const joinable = state.tables.filter((t) => !t.lobby && !t.quick && t.available > 0 && t.status !== "Partie en cours");
  return shell(
    `<h1 class="page-title">Tables publiques</h1>
    ${myPublic.length ? `<h2 class="section">Mes tables</h2><div class="list">${myPublic.map((t) => `<div class="row-del"><button type="button" class="vip-row pub" data-action="enterTable" data-id="${t.id}"><span class="vr-main"><b>${e(t.name)}</b><small>${t.stake ? stakeLabel(t.stake, t.fee) : "Partie gratuite"}</small></span><span class="vr-count">${icon("users")} ${t.players}/4</span>${icon("chevron", "tiny")}</button>${btn(icon("trash"), "closeTableAsk", "round-btn small del-btn", `data-id="${t.id}" aria-label="Supprimer la table"`, t.playing)}</div>`).join("")}</div><h2 class="section">Toutes les tables</h2>` : ""}
    ${stakeTables()}
    ${joinable.length ? `<h2 class="section orn-title">Tables des joueurs</h2><div class="list">${joinable.map(tableCard).join("")}</div>` : ""}
    <div class="stack">${btn(`<i class="plus-dot">+</i>Créer une table publique`, "createPublic", "gold-btn wide")}${btn(`${icon("link")} Rejoindre avec un code`, "joinCode", "line-btn wide")}</div>`,
    { tabs: true, backBtn: false },
  );
}
// Tables permanentes avec mise : une carte par montant, « Jouer » regroupe les joueurs sans invitation.
const STAKE_LOOK = { 500: ["paris", "Paris"], 1500: ["cannes", "Cannes"], 5000: ["monaco", "Monaco"], 15000: ["dubai", "Dubaï"], 50000: ["vegas", "Las Vegas"] };
// Tapis de chaque ville (vert, violet, bordeaux, ivoire).
const CITY_FELT = { paris: "vert", cannes: "ciel", monaco: "violet", dubai: "rouge", vegas: "ivoire" };
// Prochain objectif après une victoire : la ville suivante que le solde ne permet pas encore.
function nextGoal() {
  const points = state.player.ranking?.points ?? 200;
  const next = state.player.ranking?.divisions?.find(d => d.min > points);
  return next ? `<p class="next-goal">🎯 Encore <b>${fmt(next.min-points)} points</b> pour ${e(next.name)}</p>` : "";
}
// Accueil : amis connectés et disponibles, défi en un clic (table privée gratuite, l'ami est invité).
function friendsOnline() {
  const list = (state.player.friends ?? []).filter((f) => f.status === "available").slice(0, 6);
  if (!list.length) return "";
  return `<div class="friends-online"><b>Amis en ligne</b><div class="fo-list">${list.map((f) => `<div class="fo-item">${avatar(f.avatar)}<small>${e(f.name)}</small>${btn("Défier", "challengeFriend", "pill small", `data-id="${f.id}"`)}</div>`).join("")}</div></div>`;
}
function stakeTables() {
  const levels = [...new Set(state.tables.filter((t) => t.lobby && t.stake).map((t) => t.stake))].sort((a, b) => a - b);
  if (!levels.length) return "";
  return `<h2 class="section orn-title">Divisions classées</h2>${stakeGrid(levels)}<p class="robot-note">${icon("robot")}<span>Tables automatiquement complétées avec d’autres joueurs. Les places encore libres après quelques secondes sont prises par des robots.</span></p>`;
}
// Droit de table (fixé par le serveur), lu sur une table de même mise.
const feeOf = (stake) => state.tables.find((t) => t.stake === stake)?.fee ?? (stake && shopConfig?.tableFeePct ? Math.round((stake * shopConfig.tableFeePct) / 100) : 0);
const stakeLevels = () => [...new Set(state.tables.filter((t) => t.lobby && t.stake).map((t) => t.stake))].sort((a, b) => a - b);
function stakeGrid(levels) {
  const points = state.player.ranking?.points ?? 200;
  return `<div class="stake-grid">${levels.map(stake => {
    const [cls, title] = STAKE_LOOK[stake] ?? ["royale", "Division"];
    const d = state.player.ranking?.divisions?.find(x => x.id === cls);
    if (!d) return "";
    const locked = !state.player.account || points < d.min;
    return `<button type="button" class="stake-card ${cls} ${locked ? "locked" : ""}" data-action="${locked ? "" : "playLobby"}" ${locked ? "disabled" : `data-stake="${stake}"`}>
      <span class="sc-photo" aria-hidden="true"></span>
      <span class="sc-chip">${locked ? icon("lock") : `<b>${fmt(d.min)}</b><small>pts</small>`}</span>
      <span class="sc-main"><b>${title}<i class="sc-flag" aria-hidden="true"></i></b><small>${locked ? (!state.player.account ? "Compte requis" : `Encore ${fmt(d.min-points)} pts`) : "Partie classée gratuite"}</small></span>
      <span class="sc-go">${locked ? "Fermée" : "Jouer"}</span>
    </button>`;
  }).join("")}</div>`;
}
function tableCard(t) {
  const busy = t.status === "Partie en cours";
  const taken = 4 - t.available;
  return `<article class="table-card ${busy ? "busy" : ""}">
    <div class="tc-main"><b>${e(t.name)}</b><small>${t.quick ? "Partie rapide · " : ""}${t.rules.target} points · ${t.stake ? stakeLabel(t.stake, t.fee) : "gratuite"}</small></div>
    <span class="tc-count">${icon("users")} ${taken}/4</span>
    ${btn(busy ? "En jeu" : "Rejoindre", "join", "gold-btn small", `data-table="${t.id}"`, busy || !t.available)}
  </article>`;
}
function profilePage() {
  const p = state.player;
  const rate = p.stats.games ? Math.round((100 * p.stats.wins) / p.stats.games) : 0;
  const points = fmt(p.ranking?.points ?? 200);
  const cardFan = `<span class="profile-stat-fan" aria-hidden="true">${["AH", "AS", "AD"].map(c => `<img ${cardAttrs(c)} alt="" draggable="false">`).join("")}</span>`;
  const trophy = '<img class="profile-stat-art" src="/decor/navigation/nav-tournois.webp" alt="" draggable="false">';
  const chart = '<span class="profile-stat-chart" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
  return shell(
    `<section class="profile-hero prestige-profile-card" aria-label="Mon profil">
      <div class="prestige-profile-identity">
        <div class="ph-avatar">${framed(avatar(p.avatar, "xxl ring"))}<label class="cam" title="Ajouter une photo">${icon("camera")}<input type="file" accept="image/*" id="photo-input" aria-label="Ajouter une photo"></label></div>
        <div class="prestige-profile-id"><h1>${e(p.name)}</h1><small>${levelTitle()} · ${e(p.tag)}</small>
          <button type="button" class="prestige-profile-points" data-action="go" data-page="classement" aria-label="Classement : ${points} points"><span class="rating-shield" aria-hidden="true">★</span><span><b>${points}</b> points</span>${icon("chevron", "tiny")}</button>
          ${p.account?.email ? `<small class="ph-mail">${icon("mail", "tiny")} ${e(p.account.email)}${p.account.verified ? "" : " · non vérifiée"}</small>` : ""}
        </div>
      </div>
      <div class="prestige-profile-actions">${btn(`${icon("pen")} <span>Modifier mon pseudo</span>`, "editName", "profile-action")}${btn(`${icon("user")} <span>Choisir un avatar</span>`, "go", "profile-action", 'data-page="avatar"')}</div>
    </section>
    <section class="stat-card prestige-profile-stats" aria-label="Mes statistiques"><div>${cardFan}<b>${fmt(p.stats.games)}</b><small>Parties</small></div><div>${trophy}<b>${fmt(p.stats.wins)}</b><small>Victoires</small></div><div>${chart}<b>${rate} %</b><small>Réussite</small></div></section>
    <section class="prestige-profile-panel prestige-profile-progress">
      <div class="profile-panel-head"><h2>Ma progression</h2>${btn(`Niveau et badges ${icon("chevron", "tiny")}`, "progress", "profile-panel-link")}</div>
      ${levelBar(p.progress.level)}
    </section>
    <section class="prestige-profile-panel prestige-profile-history">
      <h2>Mes dernières parties</h2>
      <div class="list">${p.history.slice(0, 3).map(gameRow).join("") || '<p class="empty">Votre première partie vous attend.</p>'}</div>
      ${btn("Voir tout l’historique", "go", "profile-history-link", 'data-page="history"')}
    </section>
    <div class="prestige-profile-links">
      ${btn('<img src="/decor/navigation/nav-boutique.webp" alt="" draggable="false"><span>Personnalisation</span>', "go", "prestige-profile-link", 'data-page="boutique" data-f="owned"')}
      ${btn('<img src="/decor/navigation/nav-amis.webp" alt="" draggable="false"><span>Amis</span>', "friends", "prestige-profile-link")}
    </div>`,
    { tabs: true, backBtn: false, cls: "prestige-profile-page", right: btn('<span class="profile-gear" aria-hidden="true">⚙︎</span>', "go", "round-btn profile-settings", 'data-page="settings" aria-label="Réglages"') },
  );
}
const menuLink = (ic, label, action, data = "", right = "") => `<button type="button" class="menu-link" data-action="${action}" ${data}>${icon(ic)}<span>${label}</span>${right}${icon("chevron", "tiny")}</button>`;
function gameRow(h) {
  return `<div class="game-row ${h.won ? "won" : "lost"}">${avatar(state.player.avatar)}<div><b>${h.won ? "Victoire" : "Défaite"}${h.rubicon ? " · rubicon" : ""}</b><small>${when(h.date)} · ${e(h.table)}</small></div>
    <span class="gr-score">${h.scores.join(" / ")}${h.stake ? `<small class="${h.delta >= 0 ? "plus" : "minus"}">${coins(Math.abs(h.delta))} ${h.delta >= 0 ? "+" : "−"}</small>` : ""}</span></div>`;
}
function avatarPage() {
  const p = state.player;
  const pick = page.params.pick ?? p.avatar;
  const tab = page.params.tab ?? "illus";
  return shell(
    `<h1 class="page-title">Choisir mon avatar</h1>
    <div class="seg">${btn("Avatars illustrés", "avatarTab", tab === "illus" ? "on" : "", 'data-tab="illus"')}${btn("Ma photo", "avatarTab", tab === "photo" ? "on" : "", 'data-tab="photo"')}</div>
    ${
      tab === "illus"
        ? `<div class="avatar-grid big">${AVATARS.map((a) => `<button type="button" class="av-pick ${a === pick ? "on" : ""}" data-action="pickAvatar" data-avatar="${a}" aria-label="Avatar ${a}">${avatar(a)}${a === pick ? `<i class="tick">${icon("check")}</i>` : ""}</button>`).join("")}</div>
          ${btn("Utiliser cet avatar", "useAvatar", "gold-btn wide", `data-avatar="${pick}"`)}`
        : `<div class="photo-zone">${p.photo ? avatar(p.photo, "xxl ring") : '<span class="ph-empty">📷</span>'}</div>${p.photo ? btn("Utiliser ma photo", "useAvatar", "gold-btn wide", `data-avatar="${p.photo}"`) : ""}`
    }
    <div class="or"><span>Ou</span></div>
    <label class="line-btn wide">${icon("camera")} Ajouter ma photo<input type="file" accept="image/*" id="photo-input-3" hidden></label>
    ${page.params.onboarding ? btn("Plus tard", "afterAvatar", "text-link") : ""}`,
  );
}
function historyPage() {
  const tab = page.params.tab ?? "all";
  const list = state.player.history.filter((h) => tab === "all" || h.won);
  return shell(
    `<h1 class="page-title">Mes parties</h1>
    <div class="seg">${btn("Toutes", "historyTab", tab === "all" ? "on" : "", 'data-tab="all"')}${btn("Victoires", "historyTab", tab === "wins" ? "on" : "", 'data-tab="wins"')}</div>
    <div class="list">${list.map(gameRow).join("") || '<p class="empty">Aucune partie pour l’instant.</p>'}</div>`,
    { tabs: true },
  );
}
function rulesPage(r = state.table?.rules ?? DEFAULT_RULES) {
  const item = (ic, title, text) => `<div class="rule-item">${icon(ic, "big")}<div><b>${title}</b><small>${text}</small></div></div>`;
  return shell(
    `<h1 class="page-title">Règles de la table</h1><p class="lead">Un rappel des règles pour bien jouer ensemble.</p>
    ${item("target", `Objectif : <em>${fmt(r.target)} points</em>`, `La première équipe à ${fmt(r.target)} points remporte la partie.`)}
    ${item("bolt", `Contrée à la volée : <em>${r.flyingCounter ? "activée" : "désactivée"}</em>`, r.flyingCounter ? "Les adversaires du dernier enchérisseur peuvent contrer à tout moment des enchères." : "On ne contre qu’à son tour de parole.")}
    ${item("cards", "Enchères : <em>80 à 160 + capot</em>", `Les annonces se font par paliers de 10, avec la possibilité de capot (${r.capotValue}).`)}
    ${item("star", "Belote / rebelote : <em>20 points</em>", "Roi et dame d’atout : 20 points, annoncés automatiquement.")}
    <details class="rule-more">${'<summary>' + icon("cards") + " Jouer les cartes" + icon("chevron", "tiny") + "</summary>"}<p>Fournissez la couleur demandée. À l’atout, montez si possible. Sans la couleur, coupez et surcoupez, sauf si votre partenaire est maître. Ordre à l’atout : V, 9, A, 10, R, D, 8, 7 ; hors atout : A, 10, R, D, V, 9, 8, 7.</p></details>
    <details class="rule-more"><summary>${icon("chart")} Compter les points ${icon("chevron", "tiny")}</summary><p>Atout : V 20, 9 14, A 11, 10 10, R 4, D 3. Hors atout : A 11, 10 10, R 4, D 3, V 2. Dix de der : 10. Réussite : ${r.scoring === "added" ? "points réalisés + contrat" : "contrat seul"}, multiplié par la contre. Chute : 162 + contrat pour la défense.</p></details>
    <details class="rule-more"><summary>${icon("shield")} Contrer et surcontrer ${icon("chevron", "tiny")}</summary><p>Contre ×2, surcontre ×4. Après une contre, l’équipe preneuse a ${r.counterWindowSeconds} s pour surcontrer. La belote n’est jamais multipliée.</p></details>
    ${btn("Fermer", "back", "gold-btn wide")}`,
  );
}
function settingsPage() {
  const p = state.player, s = p.settings;
  const toggle = (k, ic, label, on) => `<label class="toggle-row">${icon(ic)}<span>${label}</span><input type="checkbox" data-setting="${k}" ${on ? "checked" : ""}><i class="sw"></i></label>`;
  return shell(
    `<h1 class="prestige-settings-title">Réglages du compte</h1>
    <button type="button" class="profile-row prestige-settings-profile" data-action="go" data-page="profile">${avatar(p.avatar, "lg ring")}<span><b>${e(p.name)}</b><small>${levelTitle()}</small></span>${icon("chevron", "tiny")}</button>
    <section class="prestige-settings-group" aria-labelledby="settings-game"><h2 class="prestige-section-title" id="settings-game">Préférences de jeu</h2>
      <div class="menu-card">
        ${toggle("sounds", "sound", "Sons", s.sounds)}
        ${toggle("animations", "star", "Animations", s.animations)}
        ${toggle("emojis", "smile", "Emojis en partie", s.emojis !== false)}
        <label class="toggle-row">${icon("bell")}<span>Notifications</span><input type="checkbox" data-local="notifications" ${localStorage.getItem("notifications") !== "off" ? "checked" : ""}><i class="sw"></i></label>
        <div class="menu-link static">${icon("globe")}<span>Langue</span><em>Français</em></div>
      </div>
    </section>
    <section class="prestige-settings-group" aria-labelledby="settings-account"><h2 class="prestige-section-title" id="settings-account">Compte et confidentialité</h2>
      <div class="menu-card">
        ${p.account?.hasPassword ? menuLink("lock", "Modifier mon mot de passe", "changePassword") : ""}
        ${menuLink("users", "Amis et confidentialité", "friends", 'data-tab="settings"')}
        ${menuLink("doc", "Conditions et confidentialité", "go", 'data-page="legal"')}
      </div>
    </section>
    <section class="prestige-settings-group" aria-labelledby="settings-help"><h2 class="prestige-section-title" id="settings-help">Assistance</h2>
      <div class="menu-card">${menuLink("help", "Aide & contact", "help")}${menuLink("shield", "Jeu équitable", "go", 'data-page="fair"')}</div>
    </section>
    <div class="prestige-settings-account-actions">
      ${p.account ? `${btn(`${icon("logout")} Se déconnecter`, "logout", "line-btn wide prestige-settings-logout")}${btn(`${icon("trash")} Supprimer mon compte`, "deleteAccount", "prestige-settings-delete")}` : btn("Créer un compte", "go", "gold-btn wide", 'data-page="register"')}
      <p class="foot-link"><a class="inline-link" href="/cards-LICENSE.txt">Crédits des cartes</a></p>
    </div>`,
    { tabs: true, cls: "prestige-settings-page" },
  );
}
function legalPage() {
  return shell(
    `<h1 class="page-title">Conditions et confidentialité</h1>
    <div class="text-card"><h3>Ce que nous conservons</h3><p>Votre pseudo, votre avatar ou photo, votre adresse e-mail si vous créez un compte, vos statistiques, votre historique de parties et d’achats. Aucune donnée n’est revendue.</p>
    <h3>Classement compétitif</h3><p>Les parties sont gratuites. Le classement évolue selon les résultats, sans mise ni récompense monétaire.</p>
    <h3>Vos droits</h3><p>Vous pouvez modifier votre profil et supprimer votre compte à tout moment depuis les réglages : toutes vos données sont alors effacées.</p>
    <h3>Bonne conduite</h3><p>Respect, pas de triche ni d’arrangement entre comptes. Les messages injurieux sont masqués ; les signalements sont examinés par la modération.</p></div>
    <div class="legal-links"><a href="/confidentialite" target="_blank" rel="noopener">Politique de confidentialité</a> · <a href="/assistance" target="_blank" rel="noopener">Assistance</a> · <a href="/suppression-compte" target="_blank" rel="noopener">Supprimer mon compte</a></div>
    <div class="stack">${btn("⚖️ Jeu équitable", "go", "line-btn wide", 'data-page="fair"')}${btn("Fermer", "back", "gold-btn wide")}</div>`,
  );
}
function fairPage() {
  return shell(
    `<h1 class="page-title">Jeu équitable</h1>
    <div class="text-card"><h3>Le hasard n’est jamais réglé</h3><p>Chaque donne est mélangée par le serveur avec un générateur de hasard cryptographique (<code>crypto.randomInt</code>), le même type de hasard que celui utilisé en sécurité informatique. Personne ne peut le prévoir ni l’influencer.</p>
    <p>Les donnes, les robots et les offres ne dépendent <b>jamais</b> de votre classement, de vos défaites ou de vos achats.</p>
    <h3>Les robots</h3><p>Les robots sont toujours signalés par le badge <b>ROBOT</b>. Ils ne voient que ce qu’un joueur humain voit à leur place : leur main et les cartes jouées, jamais les cartes cachées.</p>
    <p>Tous les robots, partenaires comme adversaires, suivent le même système d’annonces (100 : maître à l’atout ; 90 : je cherche le Valet ou le 9 ; 80 : deux As), expliqué dans les règles.</p>
    <h3>Compétition</h3><p>Les parties sont gratuites, sans mise. Le classement reflète les résultats des joueurs.</p></div>
    ${btn("Fermer", "back", "gold-btn wide")}`,
  );
}
function vipPage() {
  const p = state.player;
  return shell(
    `<div class="vip-hero"><img class="art vh-art" src="/decor/club-vip.webp" alt="" draggable="false">
      <p class="vh-title"><b>${e(p.name)}</b> vous accueille à sa table !</p></div>
    <div class="stack">${btn(`${icon("crown")} Créer une table privée`, "go", "gold-btn wide", 'data-page="vipCreate"')}${btn(`${icon("link")} Rejoindre avec un code`, "joinCode", "line-btn wide")}${btn(`${icon("trophy")} Tournois`, "go", "line-btn wide", 'data-page="tournaments"')}</div>
    <h2 class="section orn-title">Mes tables privées</h2>
    <div class="list">${p.myTables.filter((t) => t.vip).map((t) => `<div class="row-del"><button type="button" class="vip-row" data-action="enterTable" data-id="${t.id}">${avatar(p.avatar, "lg ring")}<span class="vr-main"><b>${e(t.name)}</b><span class="mini-avs">${t.avatars.map((a) => avatar(a)).join("")}${t.players < 4 ? '<i class="plus">+</i>' : ""}</span></span><span class="vr-count">${icon("users")} ${t.players}/4</span>${icon("chevron", "tiny")}</button>${btn(icon("trash"), "closeTableAsk", "round-btn small del-btn", `data-id="${t.id}" aria-label="Supprimer la table"`, t.playing)}</div>`).join("") || '<p class="empty">Créez votre première table privée et invitez vos amis.</p>'}</div>`,
    { vip: true, tabs: true, right: btn(icon("menu"), "go", "round-btn", 'data-page="settings" aria-label="Menu"') },
  );
}
function vipCreatePage() {
  const r = DEFAULT_RULES;
  return shell(
    `<h1 class="page-title">Créer une table entre amis</h1><p class="lead">Personnalisez votre table selon vos envies.</p>
    <form id="create-form" class="form-card">
      <input type="hidden" name="vip" value="true">
      <label class="lbl">Nom de la table<input name="name" value="La table de ${e(state.player.name)}" maxlength="40" required></label>
      <label class="lbl">Mot de passe · <em>facultatif</em><input name="password" type="password" placeholder="Aucun mot de passe" maxlength="128" autocomplete="new-password"></label>
      <div class="lbl">Score de la partie<div class="seg radio">${[500, 1000, 1500].map((n) => `<label><input type="radio" name="target" value="${n}" ${n === 1000 ? "checked" : ""}><span>${fmt(n)}</span></label>`).join("")}</div></div>
      <label class="toggle-row">${icon("bolt")}<span>Contrée à la volée</span><input type="checkbox" name="flyingCounter" checked><i class="sw"></i></label>
      <label class="toggle-row">${icon("robot")}<span>Compléter avec des robots</span><input type="checkbox" name="fillBots" checked><i class="sw"></i></label>
      <label class="toggle-row">${icon("clock")}<span>Temps de réflexion par tour</span><select name="turnSeconds">${[15, 20, 30, 45, 60].map((n) => `<option value="${n}" ${n === r.turnSeconds ? "selected" : ""}>${n} s</option>`).join("")}</select></label>
      <input type="hidden" name="stake" value="0"><p class="hint">Partie gratuite, sans mise.</p>
      <input type="hidden" name="counterWindowSeconds" value="${r.counterWindowSeconds}"><input type="hidden" name="reconnectSeconds" value="${r.reconnectSeconds}"><input type="hidden" name="capotValue" value="${r.capotValue}"><input type="hidden" name="scoring" value="${r.scoring}"><input type="hidden" name="allPass" value="${r.allPass}">${r.beloteRetained ? '<input type="hidden" name="beloteRetained" value="on">' : ""}<input type="hidden" name="beloteCountsContract" value="on">
      <button class="gold-btn wide">${icon("crown")} Créer ma table</button>
    </form>
    ${btn(`${icon("back")} Retour`, "back", "line-btn wide")}`,
    { vip: true },
  );
}
// ———————————————————————————————————————————————————————————— tournois (style Night VIP)
const dt = (ts, opts = {}) => new Date(ts).toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", ...opts });
const hm = (ts) => new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const STAGES = { soon: "Bientôt", open: "Inscriptions ouvertes", closed: "Inscriptions closes", ready: "Équipes formées", running: "En cours", finished: "Terminé", cancelled: "Annulé" };
function tourChip(t) {
  return `<span class="tour-chip ${t.stage}">${STAGES[t.stage] ?? t.stage}</span>`;
}
function rewardsText(t) {
  const lines = [];
  const names = (ids) => ids.map((x) => REWARD_NAMES[x] ?? x).join(", ");
  if (t.rewards.winner.length) lines.push(`🏆 Vainqueurs : ${names(t.rewards.winner)}`);
  if (t.rewards.finalist.length) lines.push(`🥈 Finalistes : ${names(t.rewards.finalist)}`);
  if (t.rewards.participant.length) lines.push(`🎟️ Participants : ${names(t.rewards.participant)}`);
  return lines;
}
const REWARD_NAMES = {
  "tournoi-vainqueur": "badge Champion de tournoi",
  "tournoi-finaliste": "badge Finaliste",
  "tournoi-participant": "badge Tournoyeur",
  "frame-champion": "cadre d’avatar Couronne de champion",
  "back-velours": "dos de cartes Velours VIP",
  "felt-velours": "tapis Velours violet",
};
const minLine = () => "Inscription gratuite, sans mise.";
// ———————————————— classement des joueurs
let ranking = null, rankingAt = 0, rankingFor = "", rankingLoading = false, rankingError = false;
function classementPage() {
  const p = state.player;
  const cacheKey = [p.id, p.ranking?.points, p.stats.games, p.stats.wins, p.winSeries?.current, p.winSeries?.best].join(":");
  if (rankingFor !== cacheKey) {
    rankingFor = cacheKey;
    ranking = null;
    rankingAt = 0;
    rankingLoading = false;
    rankingError = false;
  }
  if (!rankingLoading && !rankingError && Date.now() - rankingAt > 15_000) {
    rankingAt = Date.now();
    rankingLoading = true;
    fetch("/api/classement", { cache: "no-store" })
      .then(r => { if (!r.ok) throw Error("Classement indisponible"); return r.json(); })
      .then(d => { if (rankingFor === cacheKey) ranking = d; })
      .catch(() => { if (rankingFor === cacheKey) rankingError = true; })
      .finally(() => {
        if (rankingFor !== cacheKey) return;
        rankingLoading = false;
        if (page.name === "classement") scheduleRender();
      });
  }
  const sorters = {
    points: (a,b) => b.points-a.points || b.wins-a.wins,
    series: (a,b) => b.seriesBest-a.seriesBest || b.seriesCurrent-a.seriesCurrent || b.points-a.points,
    wins: (a,b) => b.wins-a.wins || b.ratio-a.ratio || b.points-a.points,
    ratio: (a,b) => b.ratio-a.ratio || b.wins-a.wins || b.points-a.points,
    games: (a,b) => b.games-a.games || b.wins-a.wins || b.points-a.points,
  };
  const tabs = [["points", "Points"], ["series", "Série"], ["wins", "Victoires"], ["ratio", "Ratio"], ["games", "Parties"]];
  const tab = Object.hasOwn(sorters, page.params.tab) ? page.params.tab : "points";
  const min = ranking?.minGamesForRatio ?? 10;
  const list = (ranking?.players ?? []).filter(x => (tab !== "ratio" || x.games >= min) && (tab !== "series" || x.seriesBest > 0))
    .sort((a,b) => sorters[tab](a,b) || String(a.id).localeCompare(String(b.id)));
  const mine = list.findIndex(x => x.me);
  const medal = i => i < 3 ? `<span class="rk-medal m${i}">${i+1}</span>` : `<span class="rk-pos">${i+1}</span>`;
  const metric = x => {
    if (tab === "series") return [fmt(x.seriesBest ?? 0), "record", fmt(x.seriesCurrent ?? 0), "en cours"];
    if (tab === "wins") return [fmt(x.wins), "victoires", fmt(x.games), "parties"];
    if (tab === "ratio") return [`${Number(x.ratio).toLocaleString("fr-FR")} %`, "victoires", fmt(x.games), "parties"];
    if (tab === "games") return [fmt(x.games), "parties", fmt(x.wins), "victoires"];
    return [fmt(x.points ?? 200), "points", fmt(x.wins), "victoires"];
  };
  const row = (x,i) => {
    const [value,label,secondary,secondaryLabel] = metric(x);
    return `<li class="rk-row ${x.me ? "me" : ""}">${medal(i)}${avatar(x.avatar)}<span class="rk-player"><b>${e(x.name)}${x.me ? ' <small>(Vous)</small>' : ""}</b>${x.cups ? `<small>🏆 ${fmt(x.cups)} tournoi${x.cups>1?"s":""}</small>` : ""}</span><span class="rk-val on"><b>${value}</b><small>${label}</small></span><span class="rk-val"><b>${secondary}</b><small>${secondaryLabel}</small></span></li>`;
  };
  const podium = list.length >= 3 ? `<ol class="rank-podium" aria-label="Podium du classement">${list.slice(0, 3).map((x,i) => {
    const [value,label,secondary,secondaryLabel] = metric(x);
    return `<li class="rank-podium-card place-${i+1}${x.me ? " me" : ""}" aria-label="${i+1}${i===0?"er":"e"} : ${e(x.name)}">
      <div class="rank-podium-avatar">${avatar(x.avatar)}<span class="rank-podium-medal">${i+1}</span></div>
      <div class="rank-podium-name"><b title="${e(x.name)}">${e(x.name)}</b>${x.me ? "<small>Vous</small>" : ""}${x.cups ? `<small>🏆 ${fmt(x.cups)} tournoi${x.cups>1?"s":""}</small>` : ""}</div>
      <div class="rank-podium-stat"><strong>${value}</strong><small>${label}</small></div>
      <div class="rank-podium-extra">${secondary} ${secondaryLabel}</div>
    </li>`;
  }).join("")}</ol>` : "";
  const firstRow = podium ? 3 : 0;
  const visibleRows = list.slice(firstRow,50);
  const count = ranking ? fmt(list.length) : "—";
  return shell(
    `<header class="rank-hero"><h1>Classement général</h1></header>
    <section class="rank-summary" aria-label="Votre position">
      <div class="rank-personal"><small>${tab==="series"?"Votre rang dans la série":"Votre rang"}</small><b>${rankingLoading&&!ranking?"…":mine>=0?`#${fmt(mine+1)}`:"—"}</b><span>${count} joueur${list.length===1?"":"s"}</span></div>
      <div class="rank-personal"><small>${tab==="series"?"Votre record":"Vos points"}</small><b>${fmt(tab==="series"?(p.winSeries?.best??0):(p.ranking?.points??200))}</b><span>${tab==="series"?"victoires de suite":"points de classement"}</span></div>
    </section>
    <div class="seg tabs rk-tabs" aria-label="Trier le classement">${tabs.map(([k,l])=>btn(l,"go",k===tab?"on":"",`data-page="classement" data-tab="${k}" aria-pressed="${k===tab}"`)).join("")}</div>
    ${tab==="series"?'<p class="rank-caption">Le record de victoires consécutives en parties classées, tous joueurs confondus.</p>':tab==="ratio"?`<p class="rank-caption">Pourcentage de victoires, à partir de ${min} parties.</p>`:""}
    ${rankingError?`<div class="rank-error"><p>Classement momentanément indisponible.</p>${btn("Réessayer","retryRanking","line-btn wide")}</div>`:""}
    ${!ranking&&!rankingError?'<p class="hint mid" role="status">Chargement du classement…</p>':list.length?`${podium}${visibleRows.length?`<ol class="rk-list" start="${firstRow+1}">${visibleRows.map((x,i)=>row(x,i+firstRow)).join("")}</ol>`:""}${mine>=50?`<h2 class="section">Votre position</h2><ol class="rk-list mine" start="${mine+1}">${row(list[mine],mine)}</ol>`:""}`:ranking?'<p class="empty">Aucun joueur classé pour le moment. Jouez pour entrer dans le classement.</p>':""}
    ${tab==="series"?btn("Jouer","quick","gold-btn wide"):btn("Retour au jeu","go","line-btn wide",'data-page="home"')}`,
    { tabs: true, cls: "rank-page" }
  );
}
// Tant que le classement est ouvert, actualiser aussi les résultats des autres joueurs.
setInterval(() => { if (state && page.name === "classement" && !state.table && document.visibilityState === "visible") scheduleRender(); }, 15000);
function tournamentCountdownParts(ts, now = Date.now()) {
  const minutes = Math.max(0, Math.ceil((Number(ts) - now) / 60000)) || 0;
  return [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60].map(n => String(n).padStart(2, "0"));
}
function tournamentsPage() {
  const list = state.tournaments ?? [];
  const unread = (state.player.inbox ?? []).filter(n => !n.read).length;
  const free = t => Math.max(0, t.places.capacity - t.places.used);
  const places = t => `${fmt(free(t))} place${free(t) === 1 ? "" : "s"} disponible${free(t) === 1 ? "" : "s"}`;
  const teamCount = t => `${fmt(t.teams)} équipe${t.teams === 1 ? "" : "s"}`;
  const status = t => `${tourChip(t)}${t.me ? `<span class="tour-chip mine">${t.me.waitlist ? "Liste d’attente" : "Inscrit"}</span>` : ""}`;
  const card = t => `<button type="button" class="tour-card prestige-tour-card" data-action="go" data-page="tournament" data-id="${e(t.id)}">
      <span class="tc-trophy"><img src="/decor/navigation/nav-tournois.webp" alt="" draggable="false"></span>
      <span class="tc-main"><b>${e(t.name)}</b><small>${e(dt(t.start))} · ${teamCount(t)}</small>
      <span class="tc-meta">${status(t)}${["finished", "cancelled"].includes(t.stage) ? "" : `<span>${icon("users")} ${places(t)}</span>`}</span></span>
      ${icon("chevron", "tiny")}</button>`;
  const live = list.filter(t => t.stage === "running");
  const next = list.filter(t => ["soon", "open", "closed", "ready"].includes(t.stage)).sort((a,b) => new Date(a.start) - new Date(b.start));
  const past = list.filter(t => ["finished", "cancelled"].includes(t.stage));
  const featured = next.find(t => new Date(t.start).getTime() > Date.now()) ?? next[0];
  const upcoming = next.filter(t => t !== featured);
  const spotlight = t => {
    const deadline = new Date(t.start).getTime();
    const parts = tournamentCountdownParts(deadline);
    return `<section class="prestige-tour-feature" aria-label="Prochain tournoi">
      <h2>${e(t.name)}</h2>
      <p class="prestige-tour-date">${e(dt(t.start, {weekday: "long", month: "long"}))}</p>
      <div class="prestige-tour-status">${status(t)}</div>
      ${Number.isFinite(deadline) && deadline > Date.now() ? `<div class="prestige-tour-timer" data-tournament-countdown="${deadline}"><div><b data-tour-unit="0">${parts[0]}</b><small>j</small></div><div><b data-tour-unit="1">${parts[1]}</b><small>h</small></div><div><b data-tour-unit="2">${parts[2]}</b><small>min</small></div></div><p class="prestige-tour-timer-caption">Avant le départ</p>` : `<p class="prestige-tour-timer-caption">Départ imminent</p>`}
      <div class="prestige-tour-places"><span>${icon("users")} ${teamCount(t)}</span><span>${places(t)}</span></div>
      ${btn("Voir le tournoi", "go", "gold-btn wide prestige-tour-open", `data-page="tournament" data-id="${e(t.id)}"`) }
      <p class="prestige-tour-note">Inscription gratuite · Élimination directe</p>
    </section>`;
  };
  return shell(
    `<header class="prestige-tour-hero"><h1>Tournois</h1></header>
    ${live.length ? `<h2 class="prestige-section-title">En cours</h2><div class="list prestige-tour-list">${live.map(card).join("")}</div>` : ""}
    ${featured ? spotlight(featured) : ""}
    ${upcoming.length || !featured ? `<h2 class="prestige-section-title">À venir</h2><div class="list prestige-tour-list">${upcoming.map(card).join("") || '<p class="empty">Aucun tournoi programmé pour le moment.</p>'}</div>` : ""}
    ${past.length ? `<h2 class="prestige-section-title">Tournois récents</h2><div class="list prestige-tour-list">${past.map(card).join("")}</div>` : ""}
    <p class="prestige-tour-zone">Horaires dans votre fuseau (${e(myTz())}).</p>`,
    { tabs: true, cls: "prestige-tournaments-page", right: btn(`${icon("bell")}${unread ? `<i class="badge-n">${unread}</i>` : ""}`, "inbox", "round-btn", 'aria-label="Notifications"') },
  );
}
// Invitation par WhatsApp : message prêt à envoyer, avec le lien direct vers le tournoi.
// Invitation WhatsApp « Rejoins ma table » (table entre amis, avec son code).
function tableWhatsapp(t) {
  const link = siteOrigin() + "/#" + encodeURIComponent(JSON.stringify({ code: t.code }));
  const text = `Rejoins ma table de belote sur Belote Prestige ! Code ${t.code} : ${link}`;
  return `<a class="line-btn wide wa-btn" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener"><span class="wa-ico" aria-hidden="true"></span>Rejoins ma table (WhatsApp)</a>`;
}
function whatsappInvite(t) {
  const link = `${siteOrigin()}/?tournoi=${encodeURIComponent(t.id)}`;
  const text = `Viens jouer au tournoi « ${t.name} » sur Belote Prestige ! Départ ${dt(t.start)}. Inscris-toi ici : ${link}`;
  return `<a class="line-btn wide wa-btn" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener"><span class="wa-ico" aria-hidden="true"></span>Inviter par WhatsApp</a>`;
}
function tournamentPage() {
  const t = (state.tournaments ?? []).find((x) => x.id === page.params.id);
  if (!t) return shell('<p class="empty">Ce tournoi n’est plus disponible.</p>', { cls: "page-tour prestige-tournament-detail" });
  const acc = state.player.account;
  const free = Math.max(0, t.places.capacity - t.places.used);
  const info = (ic, label, value) => `<div class="ti-row">${icon(ic)}<div><span>${label}</span><b>${value}</b></div></div>`;
  let actions = "";
  if (t.stage === "open" && !t.me)
    actions = acc
      ? `${btn(`${icon("user")} M’inscrire seul`, "tourRegister", "gold-btn wide")}${btn(`${icon("users")} M’inscrire avec un ami`, "tourPartnerPick", "line-btn wide")}<p class="hint mid">Seul ? Une équipe vous sera proposée avec un autre joueur inscrit seul.</p>`
      : btn("Créer un compte pour s’inscrire", "go", "gold-btn wide", 'data-page="register"');
  if (t.stage === "soon" && !t.me) actions = `<div class="notice-box">${icon("clock")} <span>Les inscriptions ouvrent le <b>${e(dt(t.regOpen))}</b>.</span></div>`;
  if (["closed", "ready"].includes(t.stage) && !t.me) actions = `<div class="notice-box">${icon("clock")} <span>Les inscriptions sont closes.</span></div>`;
  if (t.me?.invitedBy)
    actions = `<div class="notice-box">${icon("users")} <span><b>${e(t.me.invitedBy)}</b> vous propose de faire équipe.</span></div><div class="row2">${btn("Accepter", "tourPartnerYes", "gold-btn")}${btn("Refuser", "tourPartnerNo", "line-btn")}</div>`;
  else if (t.me && ["soon", "open", "closed"].includes(t.stage)) {
    const canConfirm = Date.now() >= t.confirmOpen && Date.now() < t.confirmBy;
    actions = `<div class="status-box ${t.me.waitlist ? "wait" : "ok"}">${icon(t.me.waitlist ? "clock" : "check")}<div><b>${t.me.waitlist ? "Liste d’attente" : "Vous êtes inscrit"}</b><small>${t.me.partner ? `En équipe avec ${e(t.me.partner)}` : "Inscription seul : équipe formée avant le départ"}</small></div></div>
      ${t.me.confirmed ? `<div class="status-box ok">${icon("check")}<div><b>Présence confirmée</b><small>Restez disponible pour le départ à ${hm(t.start)}.</small></div></div>` : canConfirm ? `${btn(`${icon("check")} Confirmer ma présence`, "tourConfirm", "gold-btn wide")}<p class="hint mid">Avant ${hm(t.confirmBy)} · reste <b data-countdown="${t.confirmBy}"></b></p>` : `<p class="hint mid">Confirmation de présence de ${hm(t.confirmOpen)} à ${hm(t.confirmBy)}.</p>`}
      ${btn("Me désinscrire", "tourUnregister", "line-btn wide small")}`;
  }
  const lobby =
    ["closed", "ready"].includes(t.stage) || (t.me && Date.now() >= t.confirmOpen && t.stage === "open")
      ? `<h2 class="section orn-title">Salon d’attente</h2>
        <div class="lobby-card"><div><b>${t.ready}</b><small>équipes prêtes</small></div><div><b>${t.confirmedCount}</b><small>présences confirmées</small></div><div><b>${free}</b><small>places restantes</small></div><div><b data-countdown="${t.start}"></b><small>avant le départ</small></div></div>
        <p class="tour-soon" hidden data-deadline="${t.start}">Le tournoi commence dans <b></b></p>`
      : "";
  const pause = t.nextRoundAt ? `<div class="notice-box">${icon("clock")} <span><b>${e(t.nextRoundName ?? "Tour suivant")}</b> dans <b data-countdown="${t.nextRoundAt}"></b> · restez connectés</span></div>` : "";
  const mine = t.next
    ? `<div class="next-match ${t.next.status}">${icon("cards")}<div><small>${e(t.next.round)}</small><b>${t.next.against ? `Contre ${e(t.next.against.name)}` : "Adversaire à venir"}</b><span>${t.next.status === "playing" ? "Votre table est prête !" : "En attente des résultats du tour"}</span></div>${t.next.status === "playing" && state.table?.id === t.next.tableId ? btn("Rejoindre", "go", "gold-btn small", 'data-page="home"') : ""}</div>`
    : "";
  const rewardCards = rewardsText(t).filter(l => !l.startsWith("💰")).map(l => {
    const sep = l.indexOf(" : ");
    const label = l.slice(0, sep).replace(/^\S+\s+/, "");
    const tier = label === "Vainqueurs" ? "gold" : label === "Finalistes" ? "silver" : "bronze";
    return `<li class="td-reward ${tier}"><span class="td-reward-medal" aria-hidden="true">${tier === "gold" ? '<img src="/decor/navigation/nav-tournois.webp" alt="" draggable="false">' : icon(tier === "silver" ? "star" : "cards")}</span><div><b>${e(label)}</b><small>${e(l.slice(sep + 3))}</small></div></li>`;
  }).join("");
  const invite = ["soon", "open", "closed", "ready"].includes(t.stage) ? whatsappInvite(t) : "";
  return shell(
    `<header class="td-hero"><div class="td-hero-copy">${tourChip(t)}<h1>${e(t.name)}</h1><div class="td-start">${icon("clock")}<div><small>Départ</small><b>${e(dt(t.start, { weekday: "long" }))}</b></div></div></div></header>
    ${t.description ? `<p class="lead">${e(t.description)}</p>` : ""}
    ${t.stage === "cancelled" ? `<div class="status-box ko">${icon("shield")}<div><b>Tournoi annulé</b><small>${e(t.cancelReason ?? "")}</small></div></div>` : ""}
    ${t.champion ? `<div class="champion">${t.champion.avatars.map((a) => avatar(a, "lg ring")).join("")}<div><small>Vainqueurs</small><b>${e(t.champion.name)}</b></div></div>` : ""}
    <div class="tour-info">
      ${info("users", "Format", `${t.teams} équipes · élimination directe`)}
      ${["running", "finished"].includes(t.stage) ? info("star", "Équipes", `${t.rounds?.[0]?.matches.reduce((n, m) => n + (m.a ? 1 : 0) + (m.b ? 1 : 0), 0) ?? 0} engagées`) : info("star", "Places", `${free} disponible${free > 1 ? "s" : ""} sur ${t.places.capacity}${t.places.waitlist ? ` · ${t.places.waitlist} en attente` : ""}`)}
    </div>
    <div class="td-free">${icon("check")}<span>${minLine(t)}</span></div>
    ${pause}${mine}
    ${actions || invite ? `<section class="td-actions"><div class="stack">${actions}</div>${invite}</section>` : ""}
    <section class="td-schedule"><h2 class="td-title">Calendrier</h2>
      ${info("link", "Inscriptions", `${dt(t.regOpen)} → ${dt(t.regClose)}`)}
      ${info("check", "Présence", `de ${hm(t.confirmOpen)} à ${hm(t.confirmBy)}`)}
    </section>
    ${lobby}
    ${t.rounds ? bracketView(t) : ""}
    <h2 class="td-title">Récompenses</h2>
    ${t.prizes?.winner || t.prizes?.finalist ? `<div class="prize-big">${t.prizes.winner ? `<div class="pb-item"><span>🏆 Vainqueurs</span><b>${coins(t.prizes.winner)}</b><small>par joueur</small></div>` : ""}${t.prizes.finalist ? `<div class="pb-item"><span>🥈 Finalistes</span><b>${coins(t.prizes.finalist)}</b><small>par joueur</small></div>` : ""}</div>` : ""}
    ${rewardCards ? `<ul class="td-rewards">${rewardCards}</ul>` : t.prizes?.winner || t.prizes?.finalist ? "" : '<p class="hint mid">Le plaisir du jeu !</p>'}
    <h2 class="td-title">Règles des tables</h2>
    <div class="td-rules-stats"><div>${icon("cards")}<b>${fmt(t.rules.target)}</b><small>points</small></div><div>${icon("clock")}<b>${t.rules.turnSeconds} s</b><small>par tour</small></div><div>${icon("shield")}<b>Contrée</b><small>${t.rules.flyingCounter ? "à la volée" : "à son tour"}</small></div></div>
    <details class="td-rules" data-tournament-id="${e(t.id)}"><summary>Règles détaillées ${icon("chevron")}</summary><ul class="rule-list">
      <li>Mêmes règles sur toutes les tables du tournoi ; équipes fixes après le départ, les gagnants passent au tour suivant.</li>
      <li>Coupure de connexion : reprise possible pendant ${Math.round(t.rules.reconnectSeconds / 60) || 1} min ; au-delà de ${Math.round(t.rules.forfeitSeconds / 60)} min d’absence ou en cas d’abandon, l’équipe perd par forfait.</li>
      <li>Temps de jeu dépassé : passe aux enchères, carte autorisée la plus forte au jeu. Aucun robot ne participe.</li>
      <li>Équipes insuffisantes (moins de ${t.minTeams}) : ${t.insufficient === "cancel" ? "tournoi annulé" : t.insufficient === "bots" ? "tableau complété avec des robots" : `report de ${t.postponeMinutes} min`}, inscrits prévenus.</li>
      <li>Aucune mise : les rencontres sont gratuites.</li>
    </ul></details>
    <p class="hint mid td-timezone">Heure de référence : ${new Date(t.start).toLocaleString("fr-FR", { timeZone: t.timeZone, hour: "2-digit", minute: "2-digit", timeZoneName: "short" })} (${e(t.timeZone)})</p>`,
    { cls: "page-tour prestige-tournament-detail" },
  );
}
// Tableau des rencontres, un tour à la fois (onglets) : lisible sur téléphone.
function bracketView(t) {
  const current = Math.max(0, t.rounds.findIndex((r) => r.matches.some((m) => ["waiting", "playing"].includes(m.status))));
  const sel = Math.min(page.params.round ?? (t.stage === "finished" ? t.rounds.length - 1 : current), t.rounds.length - 1);
  const side = (x, m) => (x ? `<div class="side ${m.winner === x.id ? "win" : m.winner ? "lose" : ""} ${x.mine ? "mine" : ""}"><span class="mini-avs">${x.avatars.map((a) => avatar(a)).join("")}</span><b>${e(x.name)}</b></div>` : `<div class="side empty"><b>${m.status === "bye" ? "Exempté" : "—"}</b></div>`);
  const status = (m) => ({ waiting: "À venir", playing: "En jeu", done: m.score ? `${m.score[0]} – ${m.score[1]}` : "Terminé", forfeit: "Forfait", bye: "Qualifié d’office", empty: "" })[m.status];
  return `<h2 class="section orn-title">Tableau des rencontres</h2>
    <div class="seg tabs round-tabs">${t.rounds.map((r, i) => btn(e(r.name), "bracketRound", i === sel ? "on" : "", `data-round="${i}"`)).join("")}</div>
    <div class="bracket">${t.rounds[sel].matches
      .filter((m) => m.status !== "empty")
      .map((m) => `<div class="match-card ${m.status}">${side(m.a, m)}<span class="vs">${e(status(m) ?? "")}</span>${side(m.b, m)}${m.forfeit ? `<small class="ff">${e(m.forfeit)}</small>` : ""}</div>`)
      .join("")}</div>`;
}
function inboxModal() {
  const list = state.player.inbox ?? [];
  modal(
    `<div class="modal-head"><span class="modal-icon">🔔</span><h2>Notifications</h2></div>
    <ul class="inbox">${list.map((n) => `<li class="${n.read ? "" : "unread"}">${btn(icon("trash"), "delNotice", "notice-del", `data-id="${n.id}" aria-label="Supprimer cette notification"`)}<b>${e(n.title)}</b><small>${e(n.body ?? "")}</small><span>${when(n.at)}</span>${n.tournament ? btn("Voir", "go", "chip-btn", `data-page="tournament" data-id="${n.tournament}"`) : ""}</li>`).join("") || '<li class="empty">Aucune notification.</li>'}</ul>
    ${list.length ? btn("Tout effacer", "clearInbox", "chip-btn ghost") : ""}
    ${pushState() === "ask" ? btn(`${icon("bell")} Activer les notifications sur cet appareil`, "enablePush", "gold-btn wide") : `<p class="hint mid">${pushState() === "on" ? "Notifications activées sur cet appareil." : pushState() === "denied" ? "Notifications refusées dans le navigateur : les rappels restent visibles ici." : "Les rappels s’affichent ici et dans l’application."}</p>`}`,
    "sheet-modal",
  );
  cmd("readInbox");
}
function piggyModal() {
  const w = state.player.wallet;
  const price = isIosApp() ? "" : ` · ${w.piggyBreakPrice?.price ?? "2,99 €"}`;
  modal(
    `<div class="confirm"><span class="confirm-icon">🐷</span><h2>Ta tirelire est pleine</h2>
    <p class="piggy-amount">${fmt(w.piggyCap)} jetons</p>
    <p>Elle s’est remplie avec la commission de tes victoires.</p>
    <div class="row">${btn(`Casser la tirelire${price}`, "close", "gold-btn wide", "", true)}${btn("Plus tard", "close", "line-btn wide")}</div>
    <p class="muted small">Achats bientôt disponibles.</p></div>`,
    "confirm-modal",
  );
}
function fundsTourModal(m) {
  modal(
    `<div class="confirm"><span class="confirm-icon">🪙</span><h2>Solde insuffisant</h2>
    <p>${m.table ? `Il faut <b>${fmt(m.required)}</b> jetons disponibles pour cette table.` : `Solde minimum requis : <b>${fmt(m.required)}</b> jetons. Inscription gratuite, aucun jeton prélevé.`}</p>
    <div class="duo small"><div><small>Votre solde</small><b>${fmt(m.balance)}</b></div><div><small>Il manque</small><b>${fmt(m.missing)}</b></div></div>
    <div class="row">${btn("Boutique", "shop", "gold-btn")}${btn("Fermer", "close", "line-btn")}</div></div>`,
    "confirm-modal",
  );
}
function partnerModal() {
  const friends = state.player.friends ?? [];
  modal(
    `<h2>Avec quel ami ?</h2><p class="lead">Votre ami recevra une proposition à accepter.</p>
    <ul class="friends">${friends.map((f) => `<li class="friend">${avatar(f.avatar)}<div><b>${e(f.name)}</b><small>${e(f.tag ?? "")}</small></div>${btn("Choisir", "tourRegisterWith", "gold-btn small", `data-id="${f.id}"`)}</li>`).join("") || '<li class="empty">Ajoutez d’abord des amis (Profil › Amis).</li>'}</ul>`,
    "sheet-modal",
  );
}

// ———————————————— notifications push (navigateur, iPhone/iPad en application installée, Android)
let pushInfo = null;
function pushState() {
  const native = window.Capacitor?.Plugins?.PushNotifications;
  if (native) return localStorage.getItem("pushNative") === "on" ? "on" : "ask";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission === "granted" && state?.player.push?.web) return "on";
  return "ask";
}
// Demandée au moment de l'inscription : si elle est refusée, les rappels restent dans l'application.
async function ensurePush() {
  try {
    const native = window.Capacitor?.Plugins?.PushNotifications;
    if (native) {
      const perm = await native.requestPermissions();
      if (perm.receive !== "granted") return;
      native.addListener("registration", async (t) => {
        await fetch("/api/push/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "fcm", token: t.value, platform: window.Capacitor.getPlatform?.() }) });
        localStorage.setItem("pushNative", "on");
      });
      native.addListener("pushNotificationActionPerformed", (a) => a.notification?.data?.url && (location.href = a.notification.data.url));
      await native.register();
      return;
    }
    if (pushState() !== "ask") return;
    pushInfo ??= await (await fetch("/api/push/config")).json();
    if (!pushInfo.vapidPublicKey) return; // push non configuré sur le serveur : boîte de notifications seulement
    if ((await Notification.requestPermission()) !== "granted") return;
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(pushInfo.vapidPublicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    await fetch("/api/push/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "web", subscription: sub.toJSON() }) });
    toast("Notifications activées");
  } catch (err) {
    console.warn("Notifications indisponibles :", err);
  }
}

// Pages accessibles sans compte (avant connexion/inscription) : jamais de partie en invité anonyme.
const GUEST_PAGES = new Set(["welcome", "register", "login", "forgot", "reset", "verify", "legal"]);
// Connexion/inscription réussie : le serveur renvoie le profil. On l'applique tout de suite, sans attendre
// la reconnexion du canal temps réel, sinon la page « invité » ramène à l'écran d'accueil.
function adopt(player) {
  dbg(`adopt : compte ${player?.account ? "oui" : "non"}, état ${state ? "oui" : "non"}`);
  if (state && player?.account) {
    state.player = player;
    expectAccount = true;
    sessionTries = 0;
  }
}
function pageView() {
  const guest = !state.player.account;
  // Visiteur non connecté : à chaque arrivée (ou tentative d'accès à une page jouable), choix « Se connecter » / « Créer un compte ».
  // Un joueur déjà connecté est reconnu (session d'un an) et arrive directement à l'accueil.
  if (guest && !GUEST_PAGES.has(page.name)) setPage({ name: "welcome", params: {} });
  else if (!page.name) setPage({ name: "home", params: {} });
  const views = { welcome: welcomePage, register: registerPage, login: loginPage, forgot: forgotPage, reset: resetPage, verify: verifyPage, home: homePage, 'challenge-series': challengePage, tables: tablesPage, profile: profilePage, avatar: avatarPage, history: historyPage, rules: () => rulesPage(), settings: settingsPage, legal: legalPage, fair: fairPage, vip: vipPage, vipCreate: vipCreatePage, tournaments: tournamentsPage, tournament: tournamentPage, boutique: boutiquePage, classement: classementPage };
  return (views[page.name] ?? homePage)();
}

// ———————————————————————————————————————————————————————————— salon d'attente (maquette « Salon privé »)
const seenSlots = new Set();
function roomView() {
  const t = state.table,
    me = t.seats.findIndex((s) => s?.id === state.player.id),
    owner = t.owner === state.player.id;
  const vip = t.vip && !t.practice;
  const free = t.seats.filter((s) => !s).length;
  const players = t.seats.filter(Boolean).length;
  const prestige = t.quick || t.lobby;
  const slot = (s, i) => {
    if (!s && t.fillBots && !t.stake && !t.quick)
      // Option « Compléter avec des robots » : le robot est déjà montré à sa place ; un ami qui arrive la prend.
      return `<div class="slot bot-wait"><div class="slot-ring">${avatar(["robot-blanc", "robot-or", "robot-casque", "robot-blanc"][i])}</div><b>Robot</b><span class="robot-tag">ROBOT</span><small class="hint">si personne ne vient</small></div>`;
    if (!s)
      return `<div class="slot empty"><button type="button" class="slot-ring" data-action="${owner && !t.stake && !t.quick ? "bot" : "friends"}" data-seat="${i}" aria-label="Place libre">+</button><b>Place libre</b>${me >= 0 && !t.quick && !t.lobby ? btn("S’asseoir", "seat", "mini-btn", `data-seat="${i}"`) : ""}</div>`;
    const pv = t.engagedPreview?.[i];
    // Nouveau venu (joueur ou robot) : il apparaît à sa place avec une petite animation.
    const arrive = !seenSlots.has(s.id);
    seenSlots.add(s.id);
    return `<div class="slot ${i % 2 === (me < 0 ? 0 : me) % 2 ? "us" : "them"} ${arrive ? "arrive" : ""}">
      <div class="slot-ring">${t.owner === s.id ? '<span class="crown-top">♛</span>' : ""}${avatar(s.avatar)}</div>
      <b>${e(s.name)}</b>${s.bot ? '<span class="robot-tag">ROBOT</span>' : ""}
      ${t.stake && pv ? `<span class="engaged ${pv.enough && pv.account ? "" : "short"}">${pv.account ? (pv.enough ? `${coins(pv.engaged)}` : "Solde insuffisant") : "Compte requis"}</span>` : ""}
      ${owner && i !== me && !t.quick && !t.lobby ? btn("Retirer", "kick", "mini-btn ghost", `data-seat="${i}"`) : ""}
    </div>`;
  };
  const top = t.quick
    ? `<h1 class="page-title">${free ? "On cherche des joueurs" : "C’est parti !"}</h1><p class="lead">${t.humans} joueur${t.humans > 1 ? "s" : ""} présent${t.humans > 1 ? "s" : ""}${free ? ` · ${free} place${free > 1 ? "s" : ""} en recherche` : ""}</p>${free && t.seats.some((x) => x?.bot) ? `<p class="muted small">${icon("robot")} Les robots s’installent…</p>` : ""}`
    : t.lobby
      ? `<h1 class="page-title">${e(t.name)}</h1><p class="lead">${free ? `On attend ${free} joueur${free > 1 ? "s" : ""} · la partie démarre toute seule à quatre` : "C’est parti !"}</p>${free && t.seats.some((x) => x?.bot) ? `<p class="muted small">${icon("robot")} Les robots s’installent…</p>` : ""}`
      : `<h1 class="page-title">${e(t.name)}</h1><p class="lead">${vip ? "Invitez vos amis pour commencer la partie." : `${fmt(t.rules.target)} points · contre ${t.rules.flyingCounter ? "à la volée" : "à son tour"}`}</p>`;
  const code =
    vip && t.code && owner
      ? `<div class="code-card"><small>Code d’invitation</small><div class="code"><b>${e(t.code)}</b>${btn(icon("copy"), "copyCode", "round-btn small", 'aria-label="Copier le code"')}</div>
        <div class="row2">${btn(`${icon("link")} Copier le lien`, "copyInvite", "line-btn")}${btn(`${icon("share")} Partager`, "shareInvite", "line-btn")}</div>${tableWhatsapp(t)}</div>`
      : "";
  const stake = `<p class="free-line">${icon("check")} Partie gratuite</p>`;
  const pending = owner
    ? t.pending.map((p) => `<div class="request">${icon("user")}<span><b>${e(p.name)}</b> demande une place</span>${btn("Accepter", "admit", "gold-btn small", `data-player="${p.id}"`)}${btn("Refuser", "reject", "mini-btn ghost", `data-player="${p.id}"`)}</div>`).join("")
    : "";
  const actions = t.quick || t.lobby
    ? btn(`${icon("logout")} Quitter la table`, "leave", "line-btn wide")
    : `${owner && free && !t.stake && !t.fillBots ? btn(`${icon("robot")} Ajouter un robot`, "bot", "gold-btn wide", `data-seat="${t.seats.indexOf(null)}"`) : ""}
      ${owner ? btn(`${icon("users")} Vous choisissez les équipes.`, "teams", "text-link") : ""}
      ${me >= 0 ? btn(`${icon("users")} Inviter un ami`, "friends", "line-btn wide") : ""}
      ${owner ? btn(`<span class="play">▶</span> ${free && t.fillBots && !t.stake ? "Lancer avec les robots" : "Lancer la partie"}`, "start", "gold-btn wide", "", !!free && !(t.fillBots && !t.stake)) : '<p class="lead">L’hôte lancera la partie.</p>'}`;
  return shell(
    `${prestige ? `<header class="prestige-room-hero"><div class="pr-hero-copy">${top}</div><img class="pr-hero-art" src="/decor/salon-attente-prestige.webp" alt="" draggable="false"></header>` : top}${t.quick || t.lobby ? `<p class="target-note">🎯 Partie en <b>${t.rules?.variant === "classique" ? "750" : t.quick ? "750" : "1 000"} points</b>${t.rules?.variant === "classique" ? " · belote classique" : t.quick ? " · partie rapide" : ""}</p>` : ""}${code}${pending}
    <h2 class="section">Joueurs (${players}/4)</h2>
    <div class="slots">${t.seats.map(slot).join("")}</div>
    ${prestige && free && t.humans > 0 && me >= 0 ? callBox(t, true) : ""}
    ${t.startsAt ? `<div class="fill-timer">⏱ La partie commence dans <b data-deadline="${t.startsAt}"></b></div>` : ""}
    ${(t.quick || t.lobby || (t.fillBots && !t.stake)) && t.fillAt && free ? `<div class="fill-timer">${icon("robot")} Robots dans <b data-deadline="${t.fillAt}"></b> si personne ne rejoint</div>` : ""}
    ${onlineBlock(t, me, free)}
    ${stake}
    <div class="stack">${actions}</div>
    ${tipLine("room:" + t.id)}
    <p class="foot-link">${btn(`${icon("doc")} Règles de la table`, "rulesInfo", "inline-link")}${owner && !t.quick && !t.lobby ? ` · ${btn("Modifier", "editRules", "inline-link")}` : ""}</p>`,
    { vip, cls: prestige ? "page-room prestige-wait-room" : "page-room", right: btn(icon("menu"), "roomMenu", "round-btn", 'aria-label="Menu"'), sub: vip ? "Entre amis" : "" },
  );
}

// ———————————————————————————————————————————————————————————— table de jeu (maquettes « Club Pop » / « Night VIP »)
function contractInfo(g, t, me) {
  if (!g.contract) return null;
  const s = t.seats[g.contract.seat];
  const ours = g.contract.seat % 2 === me % 2;
  return { name: s?.name ?? "?", avatar: s?.avatar, ours, team: ours ? "Votre équipe" : "Équipe adverse", short: ours ? "Nous" : "Eux", amount: amountLabel(g.contract.amount), suit: g.contract.suit, mult: g.multiplier };
}
const multLabel = (m) => (m === 4 ? "Surcontré" : m === 2 ? "Contré" : "");
function tableLabel(t) {
  const kind = t.tournament ? `${e(t.tournament.name)}${t.tournament.roundName ? ` · ${e(t.tournament.roundName)}` : ""}` : t.practice ? "Entraînement" : t.vip ? "Table entre amis" : "Table classique";
  return kind;
}
// Bandeau du haut (maquette « Votre annonce ») : logo, solde, table, menu, puis le score Nous / Eux.
// Thème Arcade : pastille des scores (NOUS · état · EUX) et barre des points de la donne.
function arcadeTop(g, t, me) {
  const us = me % 2,
    them = 1 - us;
  const c = g.contract;
  const state_ = c && !["bidding"].includes(g.phase)
    ? `<span class="a-contract">${amountLabel(c.amount)} ${suitHtml(c.suit)}${g.multiplier > 1 ? ` <em>${multLabel(g.multiplier)}</em>` : ""}</span>`
    : `<span class="a-state">${g.phase === "bidding" ? "Enchères" : ""}</span>`;
  const live = ["playing", "summary"].includes(g.phase) && g.points && c;
  const pts = (i) => (g.points?.[i] ?? 0) + (g.belote?.[i] ?? 0);
  const pct = (n) => Math.max(0, Math.min(100, Math.round((n / 162) * 20) * 5));
  const need = c ? (c.amount === 250 ? 162 : c.amount === 0 ? 82 : Math.min(162, c.amount)) : 0;
  return `<header class="game-top a-gtop">
    ${btn(icon("menu"), "menu", "square-btn", 'aria-label="Menu de la partie"')}
    <div class="a-score" aria-label="Scores"><span class="a-team us">Nous</span><b>${fmt(g.scores[us])}</b>${state_}<b>${fmt(g.scores[them])}</b><span class="a-team them">Eux</span></div>
  </header>
  ${live ? `<div class="a-deal"><small>Donne</small><b class="us">${fmt(pts(us))}</b><span class="a-dbar"><i class="w${pct(pts(us))}"></i><em class="mk${pct(need)}"></em></span><small class="a-need">${c.amount === 250 ? "Capot" : `Contrat ${need}`}</small><b class="them">${fmt(pts(them))}</b></div>` : '<div class="a-deal empty" aria-hidden="true"></div>'}`;
}
function topBar(g, t, me) {
  if (arcade()) return arcadeTop(g, t, me);
  const c = contractInfo(g, t, me);
  return `<header class="game-top">
    <div class="gt-logo">${logo()}</div>
    <div class="gt-chips">${rankingBadge(true)}<span class="gt-chip table">${e(STAKE_LOOK[t.stake]?.[1] ?? "Partie gratuite")}</span></div>
    ${btn(icon("menu"), "menu", "square-btn", 'aria-label="Menu de la partie"')}
  </header>
  <div class="scoreboard split" aria-label="Scores">${half("us", "Nous", g, me % 2)}<i></i>${half("them", "Eux", g, 1 - (me % 2))}</div>
`;
}
// Score coupé en deux : total de la partie en haut, points de la donne en cours en bas (pli après pli).
function half(cls, label, g, team) {
  const live = ["playing", "summary"].includes(g.phase) && g.points;
  const deal = live ? fmt((g.points[team] ?? 0) + (g.belote?.[team] ?? 0)) : "—";
  return `<div class="${cls}"><div class="sb-top"><small>${label}</small><b>${fmt(g.scores[team])}</b></div><div class="sb-deal"><small>Cette donne</small><em>${deal}</em></div></div>`;
}
// Enchères de la donne : dernière parole de chaque autre joueur, puis meilleure enchère.
function auctionStrip(g, t, me) {
  const chips = [1, 2, 3]
    .map((r) => (me + r) % 4)
    .map((i) => {
      const a = (g.auction ?? []).filter((x) => x.seat === i).at(-1);
      const text = !a ? "…" : a.type === "bid" ? `${amountLabel(a.amount)} ${suitHtml(a.suit)}` : a.type === "pass" ? "Passe" : a.type === "counter" ? "Contre !" : "Surcontre !";
      return `<span class="a-chip ${a?.type ?? "wait"}"><small>${e(t.seats[i]?.name ?? "")} :</small><b>${text}</b></span>`;
    })
    .join("");
  const last = (g.auction ?? []).filter((a) => a.type === "bid").at(-1);
  void chips;
  return `<div class="last-bid-pill">${last ? `Dernière enchère : <b>${e(t.seats[last.seat]?.name)} • ${amountLabel(last.amount)} ${suitHtml(last.suit)}</b>` : "Aucune enchère pour l’instant"}</div>`;
}
function reactionBubble(t, s) {
  if (!s || state.player.hidden.includes(s.id)) return "";
  const r = (t.reactions ?? []).filter((x) => x.pid === s.id && Date.now() - x.at < 3500).at(-1);
  if (r?.reaction.startsWith("emo-")) {
    const it = shopItem(r.reaction);
    return it && state.player.settings.emojis !== false ? `<span class="reaction-pop emo"><img src="${it.img}" alt="${e(it.name)}"></span>` : "";
  }
  const def = r && REACTIONS.find((x) => x.id === r.reaction);
  return def ? `<span class="reaction-pop"><b>${def.emoji}</b>${def.text ? `<small>${e(def.text)}</small>` : ""}</span>` : "";
}
function seatBubble(g, i, s) {
  // Annonce de chaque joueur affichée à côté de son avatar (enchères et délai de surcontre).
  if (!["bidding", "counter"].includes(g.phase)) return "";
  const a = (g.auction ?? []).filter((x) => x.seat === i).at(-1);
  if (!a) return "";
  const text = a.type === "bid" ? `${amountLabel(a.amount)} ${suitHtml(a.suit)}` : a.type === "pass" ? "Passe" : a.type === "counter" ? "Contre !" : "Surcontre !";
  return `<span class="bubble ${a.type}">${text}</span>`;
}
function chatBubble(t, s) {
  const m = t.chat.at(-1);
  if (!m || !s || m.pid !== s.id || Date.now() - m.at > 5000 || state.player.hidden.includes(s.id)) return "";
  return `<span class="bubble chat-bubble">${e(m.text)}</span>`;
}
function seatView(g, t, me, i) {
  const s = t.seats[i],
    rel = (i - me + 4) % 4,
    team = i % 2 === me % 2 ? "us" : "them",
    active = ["bidding", "playing"].includes(g.phase) && g.turn === i,
    offline = s && !s.bot && !s.connected;
  const human = s && !s.bot && s.id !== state.player.id;
  const status = active
    ? `<span class="seat-timer" data-deadline="${t.deadline ?? 0}"></span>`
    : offline
      ? `<span class="seat-off">${Date.now() - (s.disconnectedAt ?? 0) < t.rules.reconnectSeconds * 1000 ? "Reconnexion…" : "Robot en relais"}</span>`
      : s?.replaced
        ? `<span class="seat-off">remplace ${e(s.replaced)}</span>`
        : "";
  return `<div class="seat p${rel} ${team} ${active ? "active" : ""} ${offline ? "offline" : ""} ${s?.frame ?? ""}">
    ${g.contract?.seat === i ? '<span class="crown-top" title="Preneur">♛</span>' : ""}
    <div class="seat-avatar ${human ? "tappable" : ""} ${active && t.deadline ? "ring" : ""}" ${active && t.deadline ? `data-ring="${t.deadline}" data-ring-total="${(t.rules.turnSeconds ?? 20) * 1000}"` : ""} ${human ? `data-action="player" data-id="${s.id}" role="button" aria-label="Profil de ${e(s.name)}"` : ""}>${avatar(s?.avatar)}${g.dealer === i ? '<span class="dealer" title="Donneur">D</span>' : ""}</div>
    <div class="name-pill"><b>${s?.prestige ? '<i class="prestige-star" title="Membre Prestige">★</i>' : ""}${e(s?.name ?? "—")}${s?.vegas ? '<i class="vegas-mark" title="Vainqueur à Las Vegas">🎰</i>' : ""}</b></div>${takerBadge(g, i)}${s?.bot ? '<span class="robot-tag">ROBOT</span>' : ""}${status}
    ${rel !== 0 ? `<div class="backs bk${Math.min(8, g.handCounts[i])}">${Array.from({ length: Math.min(8, g.handCounts[i]) }, () => "<i></i>").join("")}</div>` : ""}
    ${seatBubble(g, i, s)}${chatBubble(t, s)}${reactionBubble(t, s)}
  </div>`;
}
// Rappel compact du contrat, sous le nom du preneur.
function takerBadge(g, i) {
  if (!g.contract || g.contract.seat !== i || !["counter", "playing", "summary"].includes(g.phase)) return "";
  return `<span class="taker-badge">${amountLabel(g.contract.amount)} ${suitHtml(g.contract.suit)}${g.multiplier > 1 ? ` <em>${multLabel(g.multiplier)}</em>` : ""}</span>`;
}
// Chaque carte n'est animée qu'à son arrivée : les rafraîchissements suivants ne la refont pas apparaître.
let shownCards = new Set(),
  shownDeal = null;
function trickCards(cards, me, cls = "") {
  const deal = state.table?.gameId + ":" + state.table?.game?.deal;
  if (deal !== shownDeal) (shownDeal = deal), (shownCards = new Set());
  return `<div class="trick ${cls}">${cards.map((p) => {
    const seen = shownCards.has(p.card);
    shownCards.add(p.card);
    return `<div class="tcard p${(p.seat - me + 4) % 4} ${seen && !cls ? "seen" : ""}" data-card="${p.card}"><img ${cardAttrs(p.card)} alt="${cardName(p.card)}"></div>`;
  }).join("")}</div>`;
}
function contractBanner(c, g) {
  return `<div class="contract-banner ${c.ours ? "us" : "them"}" role="status">
    ${avatar(c.avatar, "lg")}
    <div class="cb-text"><span class="cb-who"><b>${e(c.name)}</b> a pris</span><span class="cb-bid">${c.amount} ${suitHtml(c.suit)}</span><span class="cb-team">${c.team}${c.mult > 1 ? ` · <b>${multLabel(c.mult)}</b>` : ""}</span>
    ${g.phase === "counter" ? `<span class="cb-counter">Surcontre possible · <b data-deadline="${g.counterDeadline ?? 0}"></b></span>` : ""}</div>
    ${c.mult > 1 ? `<span class="stamp">${multLabel(c.mult).toUpperCase()} !</span>` : ""}
  </div>`;
}
function centerView(g, t, me) {
  // Un nouveau pli a commencé (ou l'on vient de jouer) : le pli précédent s'efface aussitôt.
  // Seule notre propre carte interrompt l'affichage du pli précédent ; les cartes des autres
  // apparaissent juste après, avec leur animation.
  if (collection && sentCard && Date.now() < sentCard.until && !collection.cards.some((x) => x.card === sentCard.card)) collection = null;
  if (collection) return collection.stage === "hold" ? trickCards(collection.cards, me) : trickCards(collection.cards, me, `collecting to${(collection.winner - me + 4) % 4}`);
  // Belote classique : la carte retournée au centre pendant la prise.
  if (g.phase === "bidding" && g.turnUp && g.turn !== me) return `<div class="turnup"><img ${cardAttrs(g.turnUp)} alt="${cardName(g.turnUp)}"><small>${g.round === 1 ? "Carte retournée" : "2e tour"}</small></div>`;
  const c = contractInfo(g, t, me);
  if (g.phase === "counter") return contractBanner(c, g);
  if (g.phase === "playing") {
    // Annonce du preneur affichée brièvement, puis le centre accueille les cartes jouées.
    const key = `${t.gameId}:${g.deal}`;
    if (bannerKey !== key) {
      bannerKey = key;
      bannerUntil = Date.now() + 2600;
      setTimeout(render, 2700);
    }
    if (!g.tricks.length && !g.trick.length && !(sentCard && g.version === sentCard.version && Date.now() < sentCard.until) && Date.now() < bannerUntil) return contractBanner(c, g);
    // Carte que l'on vient de jouer : posée au centre tout de suite, sans attendre le serveur.
    const pending = sentCard && g.version === sentCard.version && Date.now() < sentCard.until && !g.trick.some((x) => x.card === sentCard.card) ? [{ seat: me, card: sentCard.card }] : [];
    return trickCards([...g.trick.filter((x) => !collectedCards.has(x.card)), ...pending], me);
  }
  if (["summary", "finished"].includes(g.phase)) return "";
  if (g.turn === me) return "";
  // Contre à la volée : proposé aux adversaires du preneur, même hors de leur tour (règle de la table).
  const flying = g.contract && g.contract.seat % 2 !== me % 2 && g.rules.flyingCounter;
  return `<div class="bid-zone watching">${auctionStrip(g, t, me)}${flying ? btn("Contrer à la volée", "counter", "red-btn counter-fly") : ""}</div>`;
}
// Maquette « Résultat de la donne ».
function arcadeDeal(g, t, me, h) {
  const us = me % 2,
    them = 1 - us;
  const ours = h.contract.seat % 2 === us;
  const good = ours === h.made; // la donne est bonne pour nous
  const label = h.contract.amount === 0 ? (h.made ? "Fait" : "Dedans") : h.made ? "Contrat réussi" : "Contrat chuté";
  const extra = h.belote[us] ? `<p class="a-line">Belote : +${h.belote[us]} points pour vous</p>` : h.belote[them] ? `<p class="a-line">Belote : +${h.belote[them]} points pour eux</p>` : "";
  const capot = h.capot && h.contract.amount !== 250 && h.contract.amount !== 0 ? `<p class="a-line">Capot ! ${amountLabel(h.contract.amount)} + 250 points</p>` : "";
  const goal = Math.max(0, Math.min(100, Math.round((g.scores[us] / (g.rules.target || 1000)) * 20) * 5));
  return `<div class="overlay-page a-result"><div class="op-inner">
    ${good ? '<img class="a-res-art" src="/decor/victoire.webp" alt="" draggable="false">' : ""}
    <span class="a-pill ${h.made ? "ok" : "ko"}">${label} · ${e(t.seats[h.contract.seat]?.name ?? "")} · ${amountLabel(h.contract.amount)} ${suitHtml(h.contract.suit)}${h.multiplier > 1 ? ` · ${multLabel(h.multiplier)}` : ""}</span>
    <b class="a-big">+${fmt(h.score[us])}</b>
    <p class="a-sub">${ours ? "Notre contrat" : "Contrat adverse"} · Eux marquent ${fmt(h.score[them])}</p>
    ${extra}${capot}
    <div class="a-tiles"><div class="us"><small>Nous</small><b>${fmt(g.scores[us])}</b></div><div class="them"><small>Eux</small><b>${fmt(g.scores[them])}</b></div></div>
    <div class="bar a-goal"><i class="w${goal}"></i></div><p class="a-goal-txt">Objectif ${fmt(g.rules.target)} points</p>
    <p class="next-auto">Donne suivante dans <b data-deadline="${t.nextAt ?? 0}"></b></p>
    ${tipLine(`deal:${t.gameId}:${h.deal}`)}
  </div></div>`;
}
function dealResult(g, t, me) {
  const h = g.history.at(-1);
  if (!h) return "";
  if (arcade()) return arcadeDeal(g, t, me, h);
  const ours = h.contract.seat % 2 === me % 2;
  const favorable = ours === h.made;
  const taker = t.seats[h.contract.seat];
  const belote = h.belote[me % 2] ? `<div class="res-line">${icon("cards", "big")}<div><b>Belote : +${h.belote[me % 2]} points</b><small>Pour votre équipe</small></div></div>` : h.belote[1 - (me % 2)] ? `<div class="res-line">${icon("cards", "big")}<div><b>Belote : +${h.belote[1 - (me % 2)]} points</b><small>Pour l’équipe adverse</small></div></div>` : "";
  return `<div class="overlay-page prestige-deal ${favorable ? "is-favorable" : "is-unfavorable"}"><div class="op-inner">
    <header class="deal-head">
      <img class="deal-brand" src="/decor/logo.webp" alt="Belote Prestige" draggable="false">
      <div class="deal-head-copy"><h2 class="op-title">Résultat de la donne</h2><span class="deal-ornament" aria-hidden="true">♦</span></div>
      <span class="deal-fan" aria-hidden="true">${["QH", "AS", "JC"].map(c => `<img ${cardAttrs(c)} alt="" draggable="false">`).join("")}</span>
    </header>
    <div class="taker-pill">${avatar(taker?.avatar, "lg")}<div class="deal-taker"><small>Preneur · ${ours ? "Nous" : "Eux"}</small><b>${e(taker?.name)}</b></div><div class="deal-contract">${amountLabel(h.contract.amount)} ${suitHtml(h.contract.suit)}${h.multiplier > 1 ? `<small>${multLabel(h.multiplier)}</small>` : ""}</div></div>
    <div class="res-box ${h.made ? "ok" : "ko"}"><span class="deal-medal">${h.made ? icon("check", "res-ico") : '<span class="res-ico x">✕</span>'}</span><div class="deal-status-copy"><b>${h.contract.amount === 0 ? (h.made ? "Fait !" : "Dedans !") : h.made ? "Contrat réussi" : "Contrat chuté"}</b><small>${h.contract.amount === 0 ? (h.made ? `${ours ? "Bravo" : "Ils ont"} fait plus de points que la défense.` : `${ours ? "Dommage" : "Bien défendu"} : la défense marque 162.`) : h.made ? `${ours ? "Bravo" : "Ils ont"} atteint ${amountLabel(h.contract.amount)} !` : `${ours ? "Dommage" : "Bien défendu"} : ${amountLabel(h.contract.amount)} non atteint.`}</small></div></div>
    <section class="deal-points"><h3 class="deal-label">Points de la donne</h3><div class="duo"><div class="${h.score[me % 2] >= h.score[1 - (me % 2)] ? "lead" : ""}"><small>Nous</small><b>${h.score[me % 2]}</b></div><div class="${h.score[1 - (me % 2)] > h.score[me % 2] ? "lead" : ""}"><small>Eux</small><b>${h.score[1 - (me % 2)]}</b></div></div></section>
    ${belote}
    ${h.capot && h.contract.amount !== 250 && h.contract.amount !== 0 ? `<div class="res-line">${icon("trophy", "big")}<div><b>Capot ! ${amountLabel(h.contract.amount)} + 250 points</b><small>Tous les plis, sans l’avoir annoncé</small></div></div>` : ""}
    <section class="deal-total"><h3 class="deal-label">Score total de la partie</h3>
    <div class="total-pill"><div><small>Nous</small><b>${g.scores[me % 2]}</b></div><i></i><div class="them"><small>Eux</small><b>${g.scores[1 - (me % 2)]}</b></div></div></section>
    <footer class="deal-footer"><p class="next-auto">Donne suivante dans <b data-deadline="${t.nextAt ?? 0}"></b></p>
    ${tipLine(`deal:${t.gameId}:${h.deal}`)}</footer>
  </div></div>`;
}
// Maquette « Victoire ! » + règlement des jetons + revanche.
function finalResult(g, t, me) {
  const won = g.scores[me % 2] > g.scores[1 - (me % 2)];
  const r = t.result;
  const votes = t.rematch?.votes ?? {};
  const mine = votes[state.player.id];
  const blocked = t.rematch?.blocked ?? [];
  // Solde inférieur à la mise : « Rejouer » verrouillé, le gratuit d'abord, puis le plus petit pack qui suffit.
  const division = state.player.ranking?.divisions?.find(d => d.id === STAKE_LOOK[t.stake]?.[0]);
  const short = division ? Math.max(0, division.min - (r?.ranking?.points ?? state.player.ranking?.points ?? 200)) : 0;
  // Présentation de la victoire uniquement : les données et les actions restent celles de la partie.
  if (won) {
    const share = btn("Partager ma victoire", "shareWin", "line-btn wide small victory-share");
    const controls = r?.daily
      ? `<p class="op-note">Partie terminée.</p>${btn("Retour à l’accueil", "leave", "gold-btn wide")}${share}`
      : t.tournament
        ? `<p class="op-note">${t.tournament.roundName === "Finale" ? "🏆 Vous remportez le tournoi !" : `${e(t.tournament.roundName ?? "Tour")} gagné ! Le tour suivant commence 1 minute après la fin des autres tables : restez connectés.`}</p>
          ${btn(`${icon("trophy")} Voir le tableau du tournoi`, "backToTour", "gold-btn wide")}${share}`
        : `<div class="votes">${t.seats.map((s) => `<span class="vote ${s && votes[s.id] ? "ok" : ""}" title="${e(s?.name ?? "")}">${avatar(s?.avatar)}<i>${s && votes[s.id] ? "✓" : "…"}</i></span>`).join("")}</div>
          ${blocked.length ? `<p class="warn">Classement insuffisant pour ${blocked.map(e).join(", ")}.</p>` : ""}
          ${short ? `<p class="warn">Encore ${fmt(short)} points pour retrouver cette division.</p>` : ""}
          ${mine ? '<p class="waiting-vote">En attente des autres joueurs…</p>' : btn(`${short ? icon("lock") : icon("refresh")} Rejouer avec cette table`, "rematchYes", "gold-btn wide", "", !!short)}
          ${share}
          ${btn(`${icon("home")} Retour au salon`, "rematchNo", "line-btn wide")}
          ${btn(`${icon("logout")} Quitter la table`, "leave", "line-btn wide small")}`;
    const progress = r ? moneyLines(r) + `${r.seasonXp ? `<div class="xp-line">♛ +${r.seasonXp} XP de saison</div>` : ""}<div class="xp-line">✨ +${r.xp} XP${r.badges?.length ? ` · ${r.badges.map((b) => `${b.icon} ${e(b.name)}`).join(", ")}` : ""}${r.challenges?.length ? ` · 🎯 ${r.challenges.map(e).join(", ")}` : ""}</div>` : "";
    return `<div class="overlay-page final win prestige-result prestige-victory"><div class="op-inner victory-layout">
      ${state.player.settings.animations ? '<div class="confetti" aria-hidden="true">' + "<i></i>".repeat(14) + "</div>" : ""}
      ${state.player.settings.animations && ["effect-confettis","effect-feu"].includes(state.player.progress.equipped?.effect) ? `<div class="season-victory-effect ${e(state.player.progress.equipped.effect)}" aria-hidden="true"><span>${EFFECT_ICON[state.player.progress.equipped.effect]}</span><span>${EFFECT_ICON[state.player.progress.equipped.effect]}</span><span>${EFFECT_ICON[state.player.progress.equipped.effect]}</span></div>` : ""}
      <section class="victory-hero" aria-label="Victoire">
        <img class="victory-brand" src="/decor/logo.webp" alt="Belote Prestige" draggable="false">
        <h2 class="victory-title">Victoire !</h2>
        <img class="victory-art" src="/decor/victoire-prestige.webp" alt="" draggable="false">
        <p class="victory-message">Bravo, votre équipe a gagné !</p>
      </section>
      <section class="victory-details" aria-label="Résultat et actions">
        <div class="final-scores"><div><small>Votre équipe</small><b>${fmt(g.scores[me % 2])}</b></div><i></i><div class="them"><small>Équipe adverse</small><b>${fmt(g.scores[1 - (me % 2)])}</b></div></div>
        ${progress ? `<div class="victory-progress">${progress}</div>` : ""}
        ${state.player.account && !t.tournament ? nextGoal() : ""}
        ${state.player.account || t.tournament ? "" : `<div class="guest-keep"><b>Garde ta victoire !</b><small>Crée ton compte pour conserver ton niveau et tes parties.</small>${btn("Créer mon compte", "go", "gold-btn small", 'data-page="register"')}</div>`}
        ${controls}
      </section>
    </div></div>`;
  }
  // Défaite : même présentation responsive, aucune animation de victoire.
  const controls = r?.daily
    ? `<p class="op-note">Partie terminée.</p>${btn("Retour à l’accueil", "leave", "gold-btn wide")}`
    : t.tournament
      ? `<p class="op-note">Éliminés en ${e((t.tournament.roundName ?? "tournoi").toLowerCase())}. Merci d’avoir joué !</p>
        ${btn(`${icon("trophy")} Voir le tableau du tournoi`, "backToTour", "gold-btn wide")}`
      : `<div class="votes">${t.seats.map((s) => `<span class="vote ${s && votes[s.id] ? "ok" : ""}" title="${e(s?.name ?? "")}">${avatar(s?.avatar)}<i>${s && votes[s.id] ? "✓" : "…"}</i></span>`).join("")}</div>
        ${blocked.length ? `<p class="warn">Classement insuffisant pour ${blocked.map(e).join(", ")}.</p>` : ""}
        ${short ? `<p class="warn">Encore ${fmt(short)} points pour retrouver cette division.</p>` : ""}
        ${mine ? '<p class="waiting-vote">En attente des autres joueurs…</p>' : btn(`${short ? icon("lock") : icon("refresh")} Rejouer avec cette table`, "rematchYes", "gold-btn wide", "", !!short)}
        ${btn(`${icon("home")} Retour au salon`, "rematchNo", "line-btn wide")}
        ${btn(`${icon("logout")} Quitter la table`, "leave", "line-btn wide small")}`;
  const progress = r ? moneyLines(r) + `${r.seasonXp ? `<div class="xp-line">♛ +${r.seasonXp} XP de saison</div>` : ""}<div class="xp-line">✨ +${r.xp} XP${r.badges?.length ? ` · ${r.badges.map((b) => `${b.icon} ${e(b.name)}`).join(", ")}` : ""}${r.challenges?.length ? ` · 🎯 ${r.challenges.map(e).join(", ")}` : ""}</div>` : "";
  return `<div class="overlay-page final lose prestige-result prestige-defeat"><div class="op-inner victory-layout">
    <section class="victory-hero" aria-label="Défaite">
      <img class="victory-brand" src="/decor/logo.webp" alt="Belote Prestige" draggable="false">
      <h2 class="victory-title">Défaite</h2>
      <img class="victory-art" src="/decor/defaite-prestige.webp" alt="" draggable="false">
      <p class="victory-message">Ce n’est que partie remise !</p>
    </section>
    <section class="victory-details" aria-label="Résultat et actions">
      <div class="final-scores"><div><small>Votre équipe</small><b>${fmt(g.scores[me % 2])}</b></div><i></i><div class="them"><small>Équipe adverse</small><b>${fmt(g.scores[1 - (me % 2)])}</b></div></div>
      ${progress ? `<div class="victory-progress">${progress}</div>` : ""}
      ${state.player.account || t.tournament ? "" : `<div class="guest-keep"><b>Garde ta progression !</b><small>Crée ton compte pour conserver ton niveau et tes parties.</small>${btn("Créer mon compte", "go", "gold-btn small", 'data-page="register"')}</div>`}
      ${controls}
    </section>
  </div></div>`;
}
// Fin de partie perdue sans assez de jetons : « Plus que X jetons pour jouer à (ville) ».
function lostFunds(stake, miss) {
  const w = state.player.wallet;
  const city = STAKE_LOOK[stake]?.[1];
  const free = [
    btn("🎯 Défis du jour", "challenges", "menu-item"),
  ].join("");
  return `<div class="lost-funds"><p class="missing">Plus que <b>${fmt(miss)} jetons</b> pour jouer à ${e(city ?? `la table à ${fmt(stake)}`)}.</p><div class="menu-list wide">${free}</div>${packSuggest(miss)}</div>`;
}
// Mise affichée avec le droit de table : « Mise 1 000 + droit de table 100 ».
const stakeLabel = (stake, fee) => `Mise ${fmt(stake)}${fee ? ` + droit de table ${fmt(fee)}` : ""} jetons`;
// Ligne « Droit de table −100 » du décompte de fin de partie (réactivable, 0 par défaut).
const feeLine = (r) => (r.fee ? `<small class="fee-line">Droit de table −${fmt(r.fee)} · résultat net ${signed(r.delta - r.fee)}</small>` : "");
// Commission de la Maison versée dans la tirelire : « Gain 5 000, dont 500 de commission versés dans ta tirelire ».
const commissionLine = (r) => (r.commission ? `<small class="fee-line">Gain ${fmt(r.delta + r.commission)}, dont ${fmt(r.commission)} de commission versés dans ta tirelire</small>` : "");
// Mini barre de la tirelire (plafond atteint : proposer de la casser).
function piggyLine() {
  const w = state.player.wallet;
  if (!w?.piggyCap) return "";
  const pct = Math.min(100, Math.round((w.piggy / w.piggyCap) * 20) * 5);
  return `<div class="piggy-mini"><small>🐷 Tirelire : ${fmt(w.piggy)} / ${fmt(w.piggyCap)}</small><div class="bar"><i class="w${pct}"></i></div></div>`; // Bouton « Casser la tirelire » masqué tant que l’achat n’est pas disponible (règle App Store 2.1) : remettre `${w.piggy >= w.piggyCap ? btn("Casser la tirelire", "piggyBreak", "text-link") : ""}`
}
function moneyLines(r) {
  if (r?.ranking) return `<div class="money ${r.ranking.delta >= 0 ? "win" : "lose"}"><b>Votre nouveau classement</b><span>${r.ranking.position ? `${fmt(r.ranking.position)}e au classement général` : "Classement actualisé"}</span></div>`;
  return "";
}
// Maquette « Choisir votre contrat ».
// Maquette « Votre annonce ».
let bidOptions = [];
let pendingBid = null;
const bidTurnKey = (t, g) => `${t.gameId}:${g.deal}:${g.version}`;
function prepareBid(t, g) {
  const options = BIDS.filter(n => !g.contract || n > g.contract.amount);
  const key = bidTurnKey(t, g);
  if (bidKey !== key) {
    clearPendingBid();
    bidKey = key;
    bidSuit = null;
    bidAmount = options[0] ?? null;
  } else if (!options.includes(bidAmount)) bidAmount = options[0] ?? null;
  bidOptions = options;
  return options;
}
function clearPendingBid(id) {
  if (!pendingBid || (id && pendingBid.id !== id)) return false;
  clearTimeout(pendingBid.timer);
  pendingBid = null;
  syncBidControls();
  return true;
}
function syncBidControls(form = document.getElementById("bid-form")) {
  if (!form) return;
  const amount = form.querySelector('input[name="amount"]');
  const suit = form.querySelector('input[name="suit"]');
  if (amount) amount.value = bidAmount ?? "";
  if (suit) suit.value = bidSuit ?? "";
  form.querySelectorAll("[data-action=pickAmount]").forEach(b => {
    const on = Number(b.dataset.amount) === bidAmount;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  });
  form.querySelectorAll("[data-action=pickSuit]").forEach(b => {
    const on = b.dataset.suit === bidSuit;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  });
  const announce = form.querySelector("[data-action=announceBid]");
  const sending = pendingBid?.key === bidKey;
  if (announce) {
    announce.disabled = sending || !bidOptions.includes(bidAmount) || !HAND_ORDER.includes(bidSuit);
    announce.setAttribute("aria-busy", String(!!sending));
    const label = announce.querySelector(".announce-caption");
    if (label) label.textContent = sending ? "Envoi…" : "Annoncer";
  }
  announceLabel(form);
}
function sendBid() {
  const t = state?.table, g = t?.game;
  const me = t?.seats.findIndex(s => s?.id === state.player.id);
  if (!g || g.phase !== "bidding" || g.turn !== me || bidTurnKey(t,g) !== bidKey) return toast("Le tour a changé. Attendez votre prochaine annonce.");
  if (!HAND_ORDER.includes(bidSuit)) return toast("Choisissez d’abord une couleur d’atout");
  if (!bidOptions.includes(bidAmount)) return toast("Choisissez un montant supérieur à la dernière annonce");
  if (pendingBid?.key === bidKey) return;
  clearPendingBid();
  const id = cmd("action", { version: g.version, action: { type: "bid", amount: bidAmount, suit: bidSuit } });
  if (!id) return;
  pendingBid = { id, key: bidKey, timer: setTimeout(() => {
    if (clearPendingBid(id)) toast("Pas de confirmation reçue. Vérifiez le tour et réessayez.");
  }, 5000) };
  syncBidControls();
}
function arcadeBid(g, me, t) {
  const last = (g.auction ?? []).filter((a) => a.type === "bid").at(-1);
  const lastTxt = last ? `${e(t.seats[last.seat]?.name ?? "")} : <b>${amountLabel(last.amount)} ${suitHtml(last.suit)}</b>` : "";
  if (g.rules.variant === "classique") {
    const up = g.turnUp ? g.turnUp.slice(-1) : null;
    const body =
      g.round === 1
        ? `<div class="a-classic">${g.turnUp ? `<img class="a-turnup" ${cardAttrs(g.turnUp)} alt="${cardName(g.turnUp)}">` : ""}<p>Prenez-vous à <b class="${isRed(up) ? "a-red" : ""}">${SUIT_NAMES[up]?.toLowerCase() ?? ""}</b> ?</p></div>${btn("Je prends", "take", "gold-btn wide a-bigbtn", `data-suit="${up}"`)}`
        : `<p class="a-q">Une autre couleur ?</p><div class="bid-suits a-suits">${HAND_ORDER.filter((x) => x !== up).map((x) => btn(`${SUITS[x]}`, "take", `suit-btn ${isRed(x) ? "red" : ""}`, `data-suit="${x}" aria-label="Atout ${SUIT_NAMES[x]}"`)).join("")}</div>`;
    return `<div class="bid-zone a-bidzone"><div class="bid-panel a-sheet"><div class="a-sh-head"><b>À vous d’annoncer</b><small>${lastTxt}</small></div>${body}${btn("Je passe", "pass", "teal-btn wide")}</div></div>`;
  }
  const canCounter = g.contract && g.contract.seat % 2 !== me % 2;
  return `<div class="bid-zone a-bidzone"><form id="bid-form" class="bid-panel a-sheet" aria-label="Votre annonce">
    <div class="a-sh-head"><b>À vous d’annoncer</b><small>${lastTxt}</small></div>
    <input type="hidden" name="amount" value="${bidAmount ?? ""}"><input type="hidden" name="suit" value="${bidSuit ?? ""}">
    <div class="a-stepper">${btn("−", "stepAmount", "teal-btn", 'data-dir="-1" aria-label="Moins"', !bidOptions.length || bidOptions.indexOf(bidAmount) <= 0)}<b class="a-amt">${bidAmount ? amountLabel(bidAmount) : "—"}</b>${btn("+", "stepAmount", "teal-btn", 'data-dir="1" aria-label="Plus"', bidOptions.indexOf(bidAmount) >= bidOptions.length - 1)}</div>
    <div class="bid-suits a-suits">${HAND_ORDER.map((s) => `<button type="button" class="suit-btn ${isRed(s) ? "red" : ""} ${s === bidSuit ? "on" : ""}" data-action="pickSuit" data-suit="${s}" aria-label="Atout ${SUIT_NAMES[s]}" aria-pressed="${s === bidSuit}">${SUITS[s]}</button>`).join("")}</div>
    <button type="button" class="gold-btn announce a-announce" data-action="announceBid" ${bidOptions.length && bidSuit ? "" : "disabled"}><span class="a-off">Choisissez un atout</span><span class="a-on announce-caption">Annoncer</span><b>${bidAmount ? amountLabel(bidAmount) : ""} ${bidSuit ? suitHtml(bidSuit) : ""}</b></button>
    <div class="a-row">${btn("Passer", "pass", "teal-btn")}${btn(g.rules.flyingCounter ? "Contrer" : "Contrer", "counter", "red-btn", "", !canCounter)}</div>
  </form></div>`;
}
function bidPanel(g, me, t) {
  if (arcade() && g.rules.variant !== "classique") {
    prepareBid(t,g);
    return arcadeBid(g, me, t);
  }
  if (arcade()) return arcadeBid(g, me, t);
  if (g.rules.variant === "classique") {
    const up = g.turnUp ? g.turnUp.slice(-1) : null;
    const choices =
      g.round === 1
        ? btn(`Je prends ${suitHtml(up)}`, "take", "gold-btn", `data-suit="${up}"`)
        : HAND_ORDER.filter((x) => x !== up).map((x) => btn(`${suitHtml(x)}`, "take", `suit-btn big ${isRed(x) ? "red" : ""}`, `data-suit="${x}"`)).join("");
    return `<div class="bid-zone">${auctionStrip(g, t, me)}<div class="bid-panel classic-panel"><b class="bp-title"><i>⟡</i>${g.round === 1 ? "Prenez-vous ?" : "Une autre couleur ?"}<i>⟡</i></b><div class="cp-body">${g.turnUp ? `<div class="turnup in-panel"><img ${cardAttrs(g.turnUp)} alt="${cardName(g.turnUp)}"></div>` : ""}
      <div class="cp-side"><div class="cp-choices ${g.round === 1 ? "" : "suits"}">${choices}</div>${btn("Je passe", "pass", "teal-btn wide")}</div></div></div></div>`;
  }
  const options = prepareBid(t,g);
  const canCounter = g.contract && g.contract.seat % 2 !== me % 2;
  return `<div class="bid-zone">${auctionStrip(g, t, me)}
  <form id="bid-form" class="bid-panel" aria-label="Votre annonce">
    <b class="bp-title"><i>⟡</i>Votre annonce<i>⟡</i></b>
    <input type="hidden" name="amount" value="${bidAmount ?? ""}"><input type="hidden" name="suit" value="${bidSuit ?? ""}">
    <div class="bid-amounts">${options.map((n) => `<button type="button" class="amount ${n === bidAmount ? "on" : ""}" data-action="pickAmount" data-amount="${n}">${amountLabel(n)}</button>`).join("")}</div>
    <div class="bid-suits">${HAND_ORDER.map((s) => `<button type="button" class="suit-btn ${isRed(s) ? "red" : ""} ${s === bidSuit ? "on" : ""}" data-action="pickSuit" data-suit="${s}" aria-label="Atout ${SUIT_NAMES[s]}" aria-pressed="${s === bidSuit}">${SUITS[s]}</button>`).join("")}</div>
    <span class="bp-sep" aria-hidden="true">◆</span>
    <div class="bid-actions">${btn("Passer", "pass", "teal-btn")}<button type="button" class="gold-btn announce" data-action="announceBid" ${options.length && bidSuit ? "" : "disabled"}><span class="announce-caption">Annoncer</span><b>${bidAmount ? amountLabel(bidAmount) : ""} ${bidSuit ? suitHtml(bidSuit) : ""}</b></button>${btn(g.rules.flyingCounter ? "Contrer<br>à la volée" : "Contrer", "counter", "red-btn", "", !canCounter)}</div>
  </form></div>`;
}
// Le bouton « Annoncer 90 ♠ » suit le choix sans redessiner toute la table.
function announceLabel(form) {
  const b = form.querySelector(".announce b");
  if (b) b.innerHTML = `${bidAmount ? amountLabel(bidAmount) : ""} ${bidSuit ? suitHtml(bidSuit) : ""}`;
}
function floatingAction(g, me) {
  const flying = g.phase === "bidding" && g.contract && g.contract.seat % 2 !== me % 2 && g.turn !== me && g.rules.flyingCounter;
  if (flying) return ""; // bouton intégré à la zone des enchères
  if (g.phase === "counter" && g.contract.seat % 2 === me % 2) return `<div class="float-action center-act">${btn(`Surcontrer ! <small data-deadline="${g.counterDeadline ?? 0}"></small>`, "surcounter", "danger-btn big")}</div>`;
  return "";
}
function handView(g, me, t) {
  const pending = sentCard && g.version === sentCard.version && Date.now() < sentCard.until ? sentCard.card : null;
  // Couleurs toujours dans l'ordre ♠ ♥ ♣ ♦ ; une fois l'atout connu, chaque couleur va de la plus forte
  // à la plus faible (atout : V 9 A 10 R D 8 7 ; autres : A 10 R D V 9 8 7).
  const trump = g.contract?.suit;
  const strength = (c) => {
    const r = c.slice(0, -1);
    return trump ? (c.slice(-1) === trump ? TRUMP_STRENGTH : PLAIN_STRENGTH).indexOf(r) : RANKS.indexOf(r);
  };
  const hand = g.hand.filter((c) => c !== pending).sort((a, b) => HAND_ORDER.indexOf(a.slice(-1)) - HAND_ORDER.indexOf(b.slice(-1)) || strength(a) - strength(b));
  if (selected && !hand.includes(selected)) selected = null;
  const myTurn = g.phase === "playing" && g.turn === me && !collection;
  const glow = g.phase === "bidding" && g.turn === me;
  const status = myTurn
    ? `<span class="turn-pill on">À vous de jouer <b class="my-timer" data-deadline="${t.deadline ?? 0}"></b></span>`
    : glow
      ? `<span class="turn-pill">À vous d’annoncer <b class="my-timer" data-deadline="${t.deadline ?? 0}"></b></span>`
      : g.phase === "bidding"
        ? `<span class="turn-pill">À ${e(t.seats[g.turn]?.name)} d’annoncer</span>`
        : g.phase === "playing"
          ? `<span class="turn-pill waiting">Au tour de ${e(t.seats[g.turn]?.name)}</span>`
        : "";
  const mine = t.money?.seats.find((x) => x.seat === me);
  return `<div class="hand n${hand.length} ${dealing ? "dealing" : ""} ${glow ? "glow" : ""} ${myTurn ? "my-turn" : ""}" aria-label="Votre main">
    ${hand.map((c, i) => `<button type="button" class="hcard c${i} ${c === selected ? "selected" : ""}" data-action="pick" data-card="${c}" aria-label="${cardName(c)}" aria-pressed="${c === selected}"><img ${cardAttrs(c)} alt="" draggable="false"></button>`).join("")}
  </div>
  <div class="status-row">
    <span class="me-mini"><span class="me-seat"><span class="me-av ${myFrame()} ${["bidding", "playing"].includes(g.phase) && g.turn === me && t.deadline ? "ring" : ""}" ${["bidding", "playing"].includes(g.phase) && g.turn === me && t.deadline ? `data-ring="${t.deadline}" data-ring-total="${(t.rules.turnSeconds ?? 20) * 1000}"` : ""}>${avatar(state.player.avatar)}</span><b>${e(state.player.name)}</b>${takerBadge(g, me)}${seatBubble(g, me) ? `<span class="me-bub">${seatBubble(g, me)}</span>` : ""}</span>${t.money ? `<small>${fmt(mine?.engaged ?? 0)} engagés</small>` : ""}</span>
    ${status}
    <span class="status-btns">${btn("😊", "react", "round-btn", 'aria-label="Réactions"')}${btn(`${icon("chat")}${t.chat.length > seenChat && sheet !== "chat" ? '<i class="dot"></i>' : ""}`, "chat", "round-btn gold-round", 'aria-label="Discussion"')}</span>
  </div>`;
}
function gameView() {
  const t = state.table,
    g = t.game,
    me = Math.max(0, t.seats.findIndex((s) => s?.id === state.player.id));
  const myBid = g.phase === "bidding" && g.turn === me;
  // Classe posée directement (plutôt que :has(.bid-zone.watching) en CSS, coûteux à recalculer à
  // chaque carte jouée puisque toute la table est reconstruite à chaque mise à jour).
  const watchingBid = g.phase === "bidding" && g.turn !== me;
  const eq = state.player.progress.equipped;
  const vip = t.vip && !t.practice;
  return `<div class="screen game phase-${g.phase} ${vip ? "theme-vip" : "theme-club"} ${myBid ? "bidding-me" : ""} ${watchingBid ? "watching-bid" : ""} ${eq.back} ${t.city ? `tapis tapis-${CITY_FELT[t.city]} city city-${t.city}` : eq.felt?.startsWith("tapis-") || eq.felt?.startsWith("felt-") ? `${eq.felt} tapis` : vip ? "" : eq.felt}">
    <div class="ambient" aria-hidden="true"><i class="lamp l1"></i><i class="lamp l2"></i><i class="leaf f1"></i><i class="leaf f2"></i></div>
    ${topBar(g, t, me)}
    <main class="arena">
      <div class="felt"></div>
      ${[1, 2, 3].map((r) => seatView(g, t, me, (me + r) % 4)).join("")}
      ${t.tournament?.roundName ? `<div class="tour-round">🏆 ${e(t.tournament.roundName)}</div>` : ""}
      <div class="center">${centerView(g, t, me)}</div>
      ${g.tricks.length && g.phase === "playing" ? btn(`${icon("cards")} Dernier pli`, "lastTrick", "last-trick-btn") : ""}
      ${myBid ? bidPanel(g, me, t) : floatingAction(g, me)}
      ${seatBubble(g, me) || reactionBubble(t, t.seats[me]) ? `<div class="my-bubble">${seatBubble(g, me)}${reactionBubble(t, t.seats[me])}</div>` : ""}
    </main>
    <footer class="dock">${handView(g, me, t)}</footer>
    ${collection ? "" : g.phase === "summary" ? dealResult(g, t, me) : g.phase === "finished" ? finalResult(g, t, me) : ""}
    ${sheetView(g, t, me)}
  </div>`;
}

// ———————————————————————————————————————————————————————————— rendu
// Un rafraîchissement pendant un appui ferait perdre la touche : on le diffère au relâchement.
let bidKey = null;
let bannerKey = null,
  bannerUntil = 0;
let pressing = false,
  pendingRender = false;
document.addEventListener("pointerdown", () => {
  clearTimeout(releaseTimer);
  pressing = true;
}, true);
// Jeu d'une carte dès l'appui du doigt (sans attendre le relâchement) : la carte part aussitôt
// vers le centre, le serveur confirme ensuite et le pli s'affiche.
let playedOnDown = null,
  lastDownPlay = 0,
  sentCard = null; // carte envoyée, masquée de la main jusqu'à la réponse du serveur (pas de retour visuel)
const markSent = (card, version) => {
  const el = document.querySelector(`.hand [data-card="${card}"]`);
  if (el) {
    const r = el.getBoundingClientRect();
    lastPlayRect = { left:r.left, top:r.top, width:r.width, height:r.height, at:performance.now() };
  }
  sentCard = { card, version, until: Date.now() + 2500 };
  setTimeout(() => sentCard?.card === card && Date.now() >= sentCard.until && (sentCard = null, render()), 2600);
};
document.addEventListener("pointerdown", (ev) => {
  const el = ev.target.closest?.(".hand .hcard");
  const t = state?.table,
    g = t?.game;
  if (!el || !g || ev.button > 0) return;
  const me = t.seats.findIndex((s) => s?.id === state.player.id);
  const c = el.dataset.card;
  if (g.phase !== "playing" || g.turn !== me || collection || !g.legal.includes(c) || playedOnDown) return;
  playedOnDown = c;
  lastDownPlay = Date.now();
  markSent(c, g.version);
  el.classList.add("flying");
  cmd("action", { version: g.version, action: { type: "play", card: c } });
  // Affichage immédiat : la carte quitte la main (sans laisser de trou) et arrive au centre.
  pressing = false;
  render();
  setTimeout(() => playedOnDown === c && (playedOnDown = null), 1500);
});
let releaseTimer;
const release = (ev) => {
  clearTimeout(releaseTimer);
  // Ne remplaçons pas le bouton entre le relâchement et le clic tactile.
  releaseTimer = setTimeout(() => {
    pressing = false;
    if (pendingRender) {
      pendingRender = false;
      render();
    }
  }, ev.type === "pointerup" && ev.target.closest?.("#bid-form") ? 150 : 0);
};
document.addEventListener("pointerup", release, true);
document.addEventListener("pointercancel", release, true);
// Photos des villes (fond des cartes de mise) : chargées seulement quand la carte approche de l'écran.
let photoObserver = null;
function lazyPhotos() {
  const list = document.querySelectorAll("#app .sc-photo:not(.on)");
  if (!list.length) return;
  photoObserver ??= "IntersectionObserver" in window ? new IntersectionObserver((entries) => entries.forEach((en) => en.isIntersecting && (en.target.classList.add("on"), photoObserver.unobserve(en.target))), { rootMargin: "300px 0px" }) : null;
  for (const el of list) {
    const r = el.getBoundingClientRect();
    if (!photoObserver || r.top < innerHeight + 300) el.classList.add("on"); // déjà proche : pas de clignotement
    else photoObserver.observe(el);
  }
}
let lastShape = "",
  lastShapeNode = null,
  dealAnimationUntil = 0;
function render() {
  if (!state) return;
  if (renderRaf) (cancelAnimationFrame(renderRaf), (renderRaf = 0));
  if (pressing) {
    pendingRender = true;
    return;
  }
  const t = state.table,
    g = t?.game;
  const vipTheme = (t?.vip && !t.practice) || (!t && ["vip", "vipCreate"].includes(page.name));
  document.body.className = `${g ? "in-game" : t ? "in-room" : "in-lobby"} ${vipTheme ? "night-vip" : "club-pop"} ${state.player.settings.animations ? "" : "calm"}`;
  setSound(state.player.settings.sounds);
  const dealKey = g ? t.gameId + ":" + g.deal : null;
  const trickKey = dealKey + ":" + (g?.tricks.length ?? 0);
  const newDeal = dealKey !== lastRenderedDeal;
  const stableDesktop = !!g && desktopCards();
  if (newDeal) {
    collection = null;
    collectedCards = new Set();
    clearTimeout(collectionTimer);
    selected = null;
  } else if (trickKey !== lastTrickKey && g?.tricks.length) {
    // Ramassage animé du pli vers son gagnant.
    // Le pli complet (4e carte comprise) reste visible un instant, puis il est ramassé vers son gagnant.
    collection = { ...g.tricks.at(-1), startedAt: performance.now(), stage: "hold" };
    clearTimeout(collectionTimer);
    collectionTimer = setTimeout(() => {
      if (!collection) return;
      collection.stage = "collect";
      collection.collectAt = performance.now();
      render();
      collectionTimer = setTimeout(() => {
        for (const x of collection?.cards ?? []) collectedCards.add(x.card);
        collection = null;
        render();
      }, 1100);
    }, 1200);
  }
  lastTrickKey = trickKey;
  if (newDeal && g) {
    dealAnimationUntil = performance.now() + 900;
    tone([392, 523, 659], 0.07, 0.035);
    if (stableDesktop) setTimeout(() => { if (lastRenderedDeal === dealKey) render(); }, 920);
  }
  dealing = !!g && (newDeal || (stableDesktop && performance.now() < dealAnimationUntil));
  lastRenderedDeal = dealKey;
  if (!g) sheet = null;
  const focus = document.activeElement,
    focusForm = focus?.closest("form")?.id,
    focusName = focus?.name,
    fields = {};
  const key = (el) => el.closest("form").id + ":" + el.name + (el.type === "radio" ? ":" + el.value : "");
  const box = (el) => el.type === "checkbox" || el.type === "radio";
  document.querySelectorAll("#app form[id] input:not([type=hidden])").forEach((el) => (fields[key(el)] = box(el) ? el.checked : el.value));
  // On ne reconstruit l'écran que s'il a changé (le texte des chronos mis à part) :
  // sinon chaque message du serveur relançait les animations et faisait clignoter l'écran.
  const html = g ? gameView() : t ? roomView() : pageView();
  const shape = html.replace(/(data-(?:deadline|countdown)="[^"]*">)[^<]*/g, "$1");
  const app = $("#app");
  if (shape !== lastShape || !app.firstElementChild || app.firstElementChild !== lastShapeNode) {
    snapCards(stableDesktop);
    let patched = false;
    if (stableDesktop && !newDeal && app.firstElementChild?.matches(".screen.game")) {
      const template = document.createElement("template");
      template.innerHTML = html;
      patched = patchDesktopGame(app.firstElementChild, template.content.firstElementChild, setPileTargets);
    }
    if (!patched) {
      const keep = keepPile(app);
      const openTourRules = app.querySelector(".prestige-tournament-detail .td-rules[open]")?.dataset.tournamentId;
      app.innerHTML = html;
      const nextTourRules = openTourRules && app.querySelector(".prestige-tournament-detail .td-rules");
      if (nextTourRules && nextTourRules.dataset.tournamentId === openTourRules) nextTourRules.open = true;
      playCards();
      restorePile(app, keep);
    } else {
      if (collection) {
        const pile = app.querySelector(".trick");
        if (pile) { pile.__col = collection; pile.__stage = collection.stage; }
      }
      playCards(true);
    }
    lastShape = shape;
    lastShapeNode = app.firstElementChild;
  }
  if (g) animateTrick();
  lazyPhotos();
  if (state.player.avatar) localStorage.setItem("lastAvatar", state.player.avatar);
  document.querySelectorAll("#app form[id] input:not([type=hidden])").forEach((el) => {
    const v = fields[key(el)];
    if (v !== undefined) box(el) ? (el.checked = v) : (el.value = v);
  });
  if (focusForm && focusName) document.querySelector(`#app #${focusForm} [name="${focusName}"]`)?.focus();
  const log = $(".chat-log");
  if (log) log.scrollTop = log.scrollHeight;
  // Ramassage : chaque carte se retourne puis file jusqu'à l'avatar du gagnant (l'animation reprend où elle en était).
  // Mesure reportée à la frame suivante, comme pour la carte jouée : sinon le calcul de mise en page
  // (getBoundingClientRect) juste après le remplacement du HTML fait saccader sur iPhone.
  if (collection) {
    const snapshot = collection;
    requestAnimationFrame(() => {
      const pile = $(".collecting");
      if (snapshot !== collection || !pile) return;
      setPileTargets(pile); // repli : pile arrivée sans passage par keepPile (reconnexion en plein ramassage)
    });
  }
  clock();
  syncBidControls();
  fitBidZone();
}
// Ramassage : la pile en cours n'est jamais recréée par un render(). On la garde, on la remet à la place
// de la nouvelle, et on restaure aussitôt la position de chaque animation (une animation CSS repart de 0
// quand son nœud est réinséré) : aucune image intermédiaire, donc aucun saut ni agrandissement.
function setPileTargets(pile) {
  if (!collection) return;
  const rel = (collection.winner - (state.table.seats.findIndex((x) => x?.id === state.player.id) + 4)) % 4;
  const target = $(rel === 0 ? ".me-seat .avatar, .me-mini .avatar" : `.seat.p${(rel + 4) % 4} .seat-avatar`)?.getBoundingClientRect();
  if (!target) return;
  for (const c of pile.querySelectorAll(".tcard")) {
    if (c.style.getPropertyValue("--to")) continue; // trajectoire calculée une seule fois, avant que la carte ne bouge
    const r = c.getBoundingClientRect();
    c.style.setProperty("--to", `${Math.round(target.left + target.width / 2 - (r.left + r.width / 2))}px ${Math.round(target.top + target.height / 2 - (r.top + r.height / 2))}px`);
  }
}
function keepPile(app) {
  const node = collection ? app.querySelector(".trick") : null;
  if (!node || node.__col !== collection) return null;
  if (collection.stage === "collect") setPileTargets(node); // pile encore en place : mise en page à jour, --to fixé avant la 1re image
  return { node, stage: node.__stage, times: node.getAnimations({ subtree: true }).map((a) => a.currentTime) };
}
function restorePile(app, keep) {
  const fresh = collection ? app.querySelector(".trick") : null;
  if (fresh && keep) {
    keep.node.className = fresh.className;
    fresh.replaceWith(keep.node);
    if (keep.stage === collection.stage) keep.node.getAnimations({ subtree: true }).forEach((a, i) => keep.times[i] != null && (a.currentTime = keep.times[i]));
  }
  const pile = fresh && (keep?.node ?? fresh);
  if (pile) (pile.__col = collection), (pile.__stage = collection.stage);
}
// Sur les écrans bas (portable, petit téléphone), la zone d'annonce est réduite juste assez
// pour ne jamais passer sous la main ni sous l'indication du tour : aucun défilement.
function fitBidZone() {
  const z = $(".bid-zone:not(.watching)"), arena = $(".arena"), dock = $(".dock");
  if (!z || !arena || !dock) return;
  z.style.removeProperty("top");
  z.style.setProperty("scale", "1");
  const area = arena.getBoundingClientRect();
  const handTop = $(".hand")?.getBoundingClientRect().top ?? innerHeight;
  const bottom = Math.min(innerHeight, dock.getBoundingClientRect().top, handTop) - 8;
  const height = z.scrollHeight;
  const ideal = innerWidth >= 900 && innerHeight >= 600 ? 1.2 : 1;
  let top = z.getBoundingClientRect().top;
  // Si l'espace sous le partenaire est trop court, remonter le panneau avant de le réduire.
  if (bottom - top < height * 0.8) {
    const shift = Math.min(Math.max(0, top - area.top - 8), Math.max(0, height * 0.8 - (bottom - top)));
    if (shift > 0) {
      z.style.setProperty("top", `${Math.max(8, top - area.top - shift)}px`);
      top = z.getBoundingClientRect().top;
    }
  }
  const room = Math.max(0, bottom - top);
  if (height) z.style.setProperty("scale", String(Math.max(0.48, Math.min(ideal, room / height))));
}
addEventListener("resize", fitBidZone);
// Retour dans l'application : le serveur revérifie l'éligibilité au bonus (au plus une fois par minute).
let lastCheckin = 0;
function checkin() {
  if (!state?.player.account || ws?.readyState !== 1 || Date.now() - lastCheckin < 60_000) return;
  lastCheckin = Date.now();
  cmd("checkin");
}
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && checkin());
addEventListener("focus", checkin);
addEventListener("pageshow", checkin);
const hms = (ms) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(t / 3600)} h ${String(Math.floor((t % 3600) / 60)).padStart(2, "0")} min ${String(t % 60).padStart(2, "0")} s`;
};
function clock() {
  document.querySelectorAll("[data-countdown]").forEach((el) => {
    const left = Number(el.dataset.countdown) - Date.now();
    el.textContent = left > 0 ? hms(left) : "maintenant";
    // Échéance atteinte en restant connecté : on redemande le bonus, une seule fois.
    if (left <= 0) checkin();
  });
  if (page.name === "tournaments" && !state?.table) {
    document.querySelectorAll("[data-tournament-countdown]").forEach(el => {
      const values = tournamentCountdownParts(Number(el.dataset.tournamentCountdown));
      el.querySelectorAll("[data-tour-unit]").forEach(unit => {
        const value = values[Number(unit.dataset.tourUnit)];
        if (value !== undefined && unit.textContent !== value) unit.textContent = value;
      });
    });
  }
  document.querySelectorAll("[data-deadline]").forEach((el) => {
    const d = Number(el.dataset.deadline);
    const n = Math.max(0, Math.ceil((d - Date.now()) / 1000));
    if (el.classList.contains("tour-soon")) {
      el.hidden = !(d && n > 0 && n <= 10);
      const b = el.querySelector("b");
      if (b) b.textContent = `${n} s`;
      return;
    }
    el.textContent = d ? `${n} s` : "";
    el.classList.toggle("urgent", d > 0 && n <= 5);
  });
}
setInterval(clock, 250);
// Compte à rebours autour de l'avatar du joueur dont c'est le tour : l'anneau se vide
// et passe du vert à l'orange puis au rouge.
(function ringLoop() {
  for (const el of document.querySelectorAll("[data-ring]")) {
    const total = Number(el.dataset.ringTotal) || 20000;
    const f = Math.max(0, Math.min(1, (Number(el.dataset.ring) - Date.now()) / total));
    const deg = `${Math.round(f * 360)}deg`;
    if (el.style.getPropertyValue("--ring") !== deg) el.style.setProperty("--ring", deg);
    const c = f > 0.5 ? "#4fe0b0" : f > 0.25 ? "#ffb23d" : "#ff4d4d";
    if (el.style.getPropertyValue("--ring-c") !== c) el.style.setProperty("--ring-c", c);
  }
  // 10 mises à jour par seconde suffisent à l'œil : le redessin à chaque image faisait saccader les cartes (Safari).
  setTimeout(ringLoop, 100);
})();
setInterval(() => {
  // Les bulles de discussion s'effacent toutes seules.
  const m = state?.table?.chat?.at(-1);
  if (m && state.table.game && Date.now() - m.at > 5000 && Date.now() - m.at < 5600) render();
}, 500);

// Petite pluie de pièces : « Bonus de connexion : +200 jetons ! » et nouveau solde.
function showBonus(m) {
  document.querySelector(".bonus-pop")?.remove();
  const el = document.createElement("div");
  el.className = "bonus-pop";
  el.setAttribute("role", "status");
  el.innerHTML = `<div class="bp-coins" aria-hidden="true">${Array.from({ length: 10 }, (_, i) => `<i class="k${i}"></i>`).join("")}</div>
    <div class="bp-card"><span class="big-coin"></span><b>Bonus de connexion : +${fmt(m.amount)} jetons !</b><small>Nouveau solde : ${fmt(m.balance)} jetons</small></div>`;
  document.body.append(el);
  tone([523, 659, 784, 1046], 0.09, 0.05);
  el.addEventListener("click", () => el.remove());
  setTimeout(() => el.remove(), 3600);
}

// ———————————————————————————————————————————————————————————— parrainage
function referralModal(r) {
  const link = `${siteOrigin()}/?ref=${r.code}`;
  modal(
    `<div class="ref-box"><div class="cp-icon">🎁</div><h2>Parrainez vos amis</h2>
    <p>Invitez vos amis à rejoindre Belote Prestige et à jouer gratuitement.</p>
    <div class="ref-link"><code>${e(link)}</code></div>
    <div class="row">${btn(`${icon("link")} Copier`, "refCopy", "line-btn", `data-link="${e(link)}" data-credits="${r.credits}"`)}${btn("📤 Partager", "refShare", "gold-btn", `data-link="${e(link)}" data-credits="${r.credits}"`)}</div>
    <p class="muted small">${r.count ? `${r.count} ami${r.count > 1 ? "s" : ""} parrainé${r.count > 1 ? "s" : ""}` : "Aucun ami parrainé pour l’instant."}</p></div>`,
    "sheet-modal ref-modal",
  );
}
// ———————————————————————————————————————————————————————————— voix et partage de victoire
// Voix (synthèse du téléphone). Sur iPhone, Safari n'autorise la voix qu'après une première
// prise de parole déclenchée par un appui : on la « débloque » au premier toucher, en silence.
let voiceReady = false;
function unlockVoice() {
  if (voiceReady || !("speechSynthesis" in window)) return;
  voiceReady = true;
  try {
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    speechSynthesis.speak(u);
    speechSynthesis.getVoices();
  } catch {}
  unlockAudio();
}
addEventListener("pointerdown", unlockVoice, { passive: true });
addEventListener("keydown", unlockVoice);
// Voix d'annonce choisie par le joueur qui annonce (entendue par toute la table).
const VOICES = {
  "voice-sport": { text: (w) => `Et c'est la ${w.toLowerCase()} ! Incroyable !`, rate: 1.3, pitch: 1.25 },
  "voice-sud": { text: (w) => `${w}, peuchère !`, rate: 0.92, pitch: 0.85 },
};
function sayVoice(word, voice) {
  const v = VOICES[voice];
  say(v ? v.text(word) : `${word} !`, v);
}
function say(text, opt = null) {
  if (!sound || !("speechSynthesis" in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "fr-FR";
    u.rate = opt?.rate ?? 1.05;
    u.pitch = opt?.pitch ?? 1.05;
    u.volume = 1;
    const v = speechSynthesis.getVoices().find((x) => x.lang?.startsWith("fr"));
    if (v) u.voice = v;
    // Couper une phrase en cours puis parler juste après (sinon la nouvelle phrase peut être perdue).
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    setTimeout(() => {
      speechSynthesis.resume?.();
      speechSynthesis.speak(u);
    }, 60);
  } catch {}
}
const loadImg = (src) => new Promise((ok) => {
  const i = new Image();
  i.onload = () => ok(i);
  i.onerror = () => ok(null);
  i.src = src;
});
// Image carrée « Victoire ! » à envoyer sur WhatsApp, Instagram… avec le lien de parrainage.
async function shareVictory() {
  const t = state.table,
    g = t?.game;
  if (!g) return;
  const me = t.seats.findIndex((x) => x?.id === state.player.id);
  const r = t.result;
  let code = null;
  if (state.player.account) code = await new Promise((ok) => (ask("refInfo", {}, (x) => ok(x.code)), setTimeout(() => ok(null), 2500)));
  const link = `${siteOrigin()}${code ? `/?ref=${code}` : ""}`;
  const W = 1080,
    cv = document.createElement("canvas");
  cv.width = cv.height = W;
  const c = cv.getContext("2d");
  const bg = c.createRadialGradient(W / 2, W * 0.4, 50, W / 2, W / 2, W * 0.75);
  bg.addColorStop(0, "#1c6b4f");
  bg.addColorStop(1, "#04201a");
  c.fillStyle = bg;
  c.fillRect(0, 0, W, W);
  c.strokeStyle = "#e8c46a";
  c.lineWidth = 14;
  c.strokeRect(30, 30, W - 60, W - 60);
  const [logo, art] = await Promise.all([loadImg("/decor/logo.webp"), loadImg("/decor/victoire.webp")]);
  if (logo) c.drawImage(logo, W / 2 - 230, 70, 460, (460 * logo.height) / logo.width);
  if (art) c.drawImage(art, W / 2 - 210, 330, 420, (420 * art.height) / art.width);
  c.textAlign = "center";
  c.fillStyle = "#ffd36a";
  c.font = "bold 110px Georgia, serif";
  c.shadowColor = "#000a";
  c.shadowBlur = 18;
  c.fillText("Victoire !", W / 2, 720);
  c.shadowBlur = 0;
  c.fillStyle = "#fff";
  c.font = "600 54px sans-serif";
  c.fillText(`${fmt(g.scores[me % 2])} à ${fmt(g.scores[1 - (me % 2)])}${t.city ? ` · ${STAKE_LOOK[t.stake]?.[1] ?? t.name}` : ""}`, W / 2, 800);
  const capot = g.history?.some((h) => h.capot && h.contract.seat % 2 === me % 2);
  const gain = capot ? "avec un capot !" : "";
  if (gain) {
    c.fillStyle = "#ffd36a";
    c.font = "bold 58px sans-serif";
    c.fillText(gain + (r?.delta > 0 && capot ? " · capot !" : ""), W / 2, 880);
  }
  c.fillStyle = "#f6e7b8";
  c.font = "38px sans-serif";
  c.fillText("Viens jouer avec moi !", W / 2, 960);
  c.font = "32px monospace";
  c.fillText(link.replace(/^https?:\/\//, ""), W / 2, 1010);
  const blob = await new Promise((ok) => cv.toBlob(ok, "image/png"));
  const file = new File([blob], "victoire-belote.png", { type: "image/png" });
  const text = `J’ai gagné à la belote sur Belote Prestige ! ${link}`;
  if (navigator.canShare?.({ files: [file] })) navigator.share({ files: [file], text }).catch(() => {});
  else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("Image enregistrée : partagez-la où vous voulez !");
  }
}
// ———————————————————————————————————————————————————————————— appel des joueurs en ligne
// Salle d'attente : où en sont les invitations, et le choix de jouer tout de suite avec des robots.
function callBox(t, prestige = false) {
  const c = t.calls;
  const line = !c
    ? "Recherche de joueurs…"
    : c.sent === 0
      ? "Personne d’autre n’est disponible pour le moment."
      : c.pending > 0
        ? `${c.sent} joueur${c.sent > 1 ? "s" : ""} en ligne invité${c.sent > 1 ? "s" : ""} · en attente de réponse${c.declined ? ` (${c.declined} refus)` : ""}`
        : c.joined
          ? "Plus personne d’autre n’est disponible pour le moment."
          : "Les joueurs en ligne ont décliné l’invitation.";
  const alone = c && (c.sent === 0 || c.pending === 0);
  return `<div class="call-box ${alone ? "alone" : ""}"><p>${icon("users")} ${line}</p>${btn(`${icon("robot")} ${prestige ? "Compléter avec des robots" : alone ? "Jouer avec des robots" : "Ne plus attendre : compléter avec des robots"}`, "fillNow", prestige || alone ? "gold-btn wide" : "line-btn wide small")}</div>`;
}
let openCall = null;
function showCall(m) {
  if (state?.table?.game && state.table.game.phase !== "finished") return; // en pleine partie : pas de dérangement
  if ($("#modal").open && !openCall) return;
  openCall = m.tableId;
  const names = m.players.length > 1 ? `${m.players.slice(0, -1).map(e).join(", ")} et ${e(m.players.at(-1))}` : e(m.players[0] ?? "un joueur");
  modal(
    `<div class="call-pop"><div class="cp-icon">🃏</div><h2>${m.variant === "classique" ? "Belote classique · " : ""}${"Partie gratuite"}${m.city ? ` · ${e(m.city)}` : ""}</h2>
    <p>Voulez-vous jouer avec <b>${names}</b> ?</p>
    <p class="muted small">Réponse attendue <b data-deadline="${m.until}"></b></p>
    <div class="row">${btn("Non merci", "callNo", "line-btn", `data-id="${m.tableId}"`)}${btn(`${icon("cards")} Jouer`, "callYes", "gold-btn", `data-id="${m.tableId}"`)}</div></div>`,
    "sheet-modal call-modal",
  );
  chime([660, 880], { gap: 0.1, vol: 0.05 });
  buzz([40, 60, 40]);
}
// ———————————————————————————————————————————————————————————— roue du jour et série
// Mêmes cases que le serveur (src/economy.js) : c'est le serveur qui tire, la roue ne fait que montrer.
const WHEEL_X = [0.5, 1, 0.75, 2, 1, 3, 1.5, 10];
const STREAK_X = [1, 1.25, 1.5, 2, 2.5, 3, 4];
let wheelShown = false,
  wheelBusy = false;
const wheelReady = () => {
  const lb = state?.player?.wallet?.loginBonus;
  return !!(state?.player?.account && lb && lb.amount > 0 && lb.next <= Date.now());
};
function wheelSvg(amounts) {
  const R = 132,
    c = 150;
  // Couleurs casino : émeraude, rubis, saphir, améthyste ; la case ×10 en or.
  const grads = [
    ["#1fae7a", "#08402c"],
    ["#e0334a", "#5a0714"],
    ["#2f78d6", "#0b2752"],
    ["#9b4de0", "#2e0b55"],
  ];
  const pt = (a, r = R) => [c + r * Math.sin(a), c - r * Math.cos(a)].map((n) => n.toFixed(2)).join(",");
  const defs =
    grads.map(([a, b], i) => `<radialGradient id="wg${i}" cx="150" cy="150" r="140" gradientUnits="userSpaceOnUse"><stop offset="0.15" stop-color="${b}"/><stop offset="1" stop-color="${a}"/></radialGradient>`).join("") +
    `<radialGradient id="wgold" cx="150" cy="150" r="140" gradientUnits="userSpaceOnUse"><stop offset="0.15" stop-color="#8a5a0e"/><stop offset="0.7" stop-color="#ffd36a"/><stop offset="1" stop-color="#fff1b8"/></radialGradient>
    <linearGradient id="wrim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset="0.45" stop-color="#d9a12a"/><stop offset="1" stop-color="#7a4d0a"/></linearGradient>
    <radialGradient id="whub" cx="0.4" cy="0.35" r="0.7"><stop offset="0" stop-color="#fff6c8"/><stop offset="0.5" stop-color="#e3b040"/><stop offset="1" stop-color="#7a4d0a"/></radialGradient>`;
  const seg = amounts
    .map((amt, i) => {
      const a0 = (i * Math.PI) / 4,
        a1 = ((i + 1) * Math.PI) / 4,
        mid = (a0 + a1) / 2;
      const jackpot = WHEEL_X[i] >= 10;
      const [tx, ty] = pt(mid, R * 0.7).split(",");
      const [cx, cy] = pt(mid, R * 0.42).split(",");
      const rot = (mid * 180) / Math.PI;
      return `<path d="M${c},${c} L${pt(a0)} A${R},${R} 0 0 1 ${pt(a1)} Z" fill="url(#${jackpot ? "wgold" : "wg" + (i % 4)})"/>
        <line x1="${c}" y1="${c}" x2="${pt(a0).split(",")[0]}" y2="${pt(a0).split(",")[1]}" stroke="#ffe08a" stroke-width="2.5"/>
        <g transform="rotate(${rot} ${tx} ${ty})"><text x="${tx}" y="${ty}" text-anchor="middle" dominant-baseline="middle" class="wh-txt ${jackpot ? "jp" : ""}">${jackpot ? "×10" : fmt(amt)}</text>${jackpot ? `<text x="${tx}" y="${Number(ty) + 17}" text-anchor="middle" class="wh-sub">${fmt(amt)}</text>` : ""}</g>
        <g transform="rotate(${rot} ${cx} ${cy})"><circle cx="${cx}" cy="${cy}" r="9" class="wh-coin"/><circle cx="${cx}" cy="${cy}" r="5.5" class="wh-coin-in"/></g>`;
    })
    .join("");
  const bulbs = Array.from({ length: 24 }, (_, i) => {
    const [x, y] = pt((i * Math.PI) / 12, 141).split(",");
    return `<circle cx="${x}" cy="${y}" r="4.2" class="wh-bulb ${i % 2 ? "b2" : "b1"}"/>`;
  }).join("");
  return `<svg viewBox="0 0 300 300" class="wheel-svg" aria-hidden="true"><defs>${defs}</defs>
    <circle cx="150" cy="150" r="149" fill="url(#wrim)"/><circle cx="150" cy="150" r="134" fill="#1a0f03"/>${seg}
    <circle cx="150" cy="150" r="${R}" fill="none" stroke="#ffe08a" stroke-width="3"/>${bulbs}
    <circle cx="150" cy="150" r="30" fill="url(#whub)" stroke="#7a4d0a" stroke-width="3"/><text x="150" y="152" text-anchor="middle" dominant-baseline="middle" class="wh-hub">♠</text></svg>`;
}
function wheelModal() {
  const lb = state.player.wallet.loginBonus;
  const mult = lb.nextMult ?? 1;
  const day = Math.min((lb.streak ?? 0) + 1, 7);
  const amounts = WHEEL_X.map((x) => Math.max(1, Math.round(lb.amount * x * mult)));
  const days = STREAK_X.map((m, i) => `<li class="${i + 1 < day ? "done" : i + 1 === day ? "today" : ""}"><b>J${i + 1}</b><small>×${String(m).replace(".", ",")}</small></li>`).join("");
  const ready = wheelReady();
  modal(
    `<div class="wheel-box"><h2>🎡 Roue du jour</h2>
    <p class="muted small">${ready ? `Jour ${lb.streak + 1 > 7 ? "7+" : day} de votre série : gains <b>×${String(mult).replace(".", ",")}</b>` : "Revenez demain pour un nouveau tour !"}</p>
    <div class="wheel-wrap" ${ready ? 'data-action="spin" role="button" aria-label="Tourner la roue"' : ""}><div class="wheel-pin" aria-hidden="true"><i></i></div><div class="wheel-rot">${wheelSvg(amounts)}</div></div>
    <ol class="streak-days" aria-label="Série de jours">${days}</ol>
    <p class="muted small">Jouez chaque jour : la série augmente vos gains jusqu’à ×4. Un jour manqué et elle repart à zéro.</p>
    <div id="wheel-out" role="status"></div>
    ${ready ? btn("Tourner la roue", "spin", "gold-btn wide") : `<p class="wheel-next">Prochain tour dans <b data-countdown="${lb.next}"></b></p>`}</div>`,
    "sheet-modal wheel-modal",
  );
}
function spinWheel() {
  if (wheelBusy) return;
  wheelBusy = true;
  const b = document.querySelector('button[data-action="spin"]');
  if (b) b.disabled = true;
  // Sans réponse du serveur (réseau, roue déjà tournée…) : on débloque le bouton.
  const unlock = setTimeout(() => {
    wheelBusy = false;
    const bb = document.querySelector('button[data-action="spin"]');
    if (bb) bb.disabled = false;
  }, 6000);
  ask("spin", {}, (r) => {
    clearTimeout(unlock);
    const rot = document.querySelector(".wheel-rot");
    const end = 360 * 6 - (r.segment * 45 + 22.5) + (Math.random() * 24 - 12);
    const anim = state.player.settings.animations;
    let ticks = 0;
    const tickT = anim ? setInterval(() => (chime([1400], { vol: 0.015, decay: 0.08 }), ++ticks > 22 && clearInterval(tickT)), 150) : null;
    rot?.animate([{ transform: "rotate(0deg)" }, { transform: `rotate(${end}deg)` }], { duration: anim ? 4200 : 10, easing: "cubic-bezier(.12,.6,.15,1)", fill: "forwards" });
    setTimeout(
      () => {
        clearInterval(tickT);
        wheelBusy = false;
        const out = document.getElementById("wheel-out");
        if (out) out.innerHTML = `<div class="wheel-win"><b>+${fmt(r.amount)} jetons !</b><small>Série : ${r.streak} jour${r.streak > 1 ? "s" : ""} · ×${String(r.mult).replace(".", ",")} · nouveau solde ${fmt(r.balance)}</small></div>`;
        document.querySelector('button[data-action="spin"]')?.remove();
        document.querySelector('.wheel-wrap')?.removeAttribute("data-action");
        SFX.win();
        coinRain();
      },
      anim ? 4300 : 50,
    );
  });
}
// ———————————————————————————————————————————————————————————— comptes et profil
async function loadAuthConfig() {
  try {
    setAuthConfig(await (await fetch("/api/auth/config")).json());
  } catch {}
}
function openCropper(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    cropper = { img, url, x: 0, y: 0, zoom: 1 };
    modal(
      `<div class="cropper"><h2>Votre photo</h2><div class="crop-stage"><canvas id="crop-canvas" width="280" height="280"></canvas><div class="crop-mask"></div></div>
      <label class="zoom">Zoom<input id="crop-zoom" type="range" min="1" max="3" step="0.01" value="1"></label>
      <div class="crop-preview"><canvas id="crop-preview" width="64" height="64"></canvas><span class="muted small">Aperçu à la table</span></div>
      <div class="row">${btn("Annuler", "profile", "chip-btn ghost")}${btn("Utiliser cette photo", "savePhoto", "cta small")}</div></div>`,
      "profile-modal",
    );
    drawCrop();
    const c = $("#crop-canvas");
    let drag = null;
    c.addEventListener("pointerdown", (ev) => {
      drag = { x: ev.clientX, y: ev.clientY, ox: cropper.x, oy: cropper.y };
      c.setPointerCapture(ev.pointerId);
    });
    c.addEventListener("pointermove", (ev) => {
      if (!drag) return;
      cropper.x = drag.ox + ev.clientX - drag.x;
      cropper.y = drag.oy + ev.clientY - drag.y;
      drawCrop();
    });
    c.addEventListener("pointerup", () => (drag = null));
    $("#crop-zoom").addEventListener("input", (ev) => {
      cropper.zoom = Number(ev.target.value);
      drawCrop();
    });
  };
  img.onerror = () => toast("Image illisible");
  img.src = url;
}
function cropTo(canvas) {
  const { img, zoom } = cropper,
    S = 280,
    k = canvas.width / S;
  const base = S / Math.min(img.width, img.height);
  const w = img.width * base * zoom,
    h = img.height * base * zoom;
  cropper.x = Math.max(-(w - S) / 2, Math.min((w - S) / 2, cropper.x));
  cropper.y = Math.max(-(h - S) / 2, Math.min((h - S) / 2, cropper.y));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, ((S - w) / 2 + cropper.x) * k, ((S - h) / 2 + cropper.y) * k, w * k, h * k);
}
function drawCrop() {
  cropTo($("#crop-canvas"));
  cropTo($("#crop-preview"));
}
async function savePhoto() {
  const out = document.createElement("canvas");
  out.width = out.height = 256;
  cropTo(out);
  const blob = await new Promise((r) => out.toBlob(r, "image/jpeg", 0.86));
  try {
    await api("/api/avatar", blob, true);
    URL.revokeObjectURL(cropper.url);
    cropper = null;
    toast("Photo enregistrée");
    closeModal();
  } catch (err) {
    toast(err.message);
  }
}
const scripts = {};
function loadScript(src) {
  scripts[src] ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(Error("Service de connexion indisponible"));
    document.head.append(s);
  });
  return scripts[src];
}
async function oidc(provider) {
  try {
    let idToken;
    if (provider === "google") {
      await loadScript("https://accounts.google.com/gsi/client");
      idToken = await new Promise((resolve, reject) => {
        window.google.accounts.id.initialize({ client_id: authConfig.google, callback: (r) => resolve(r.credential) });
        window.google.accounts.id.prompt((n) => n.isNotDisplayed?.() && reject(Error("Connexion Google indisponible dans ce navigateur")));
      });
    } else if (window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform?.() === "ios") {
      // iPhone/iPad : Sign in with Apple natif (la fenêtre web d’Apple ne marche pas dans l’appli, jamais de repli dessus).
      const sl = window.Capacitor.Plugins?.SocialLogin ?? window.Capacitor.registerPlugin?.("SocialLogin");
      if (!sl) throw Error("Connexion Apple indisponible dans cette version de l’application");
      await sl.initialize({ apple: {} });
      const r = await sl.login({ provider: "apple", options: { scopes: ["email", "name"] } });
      idToken = r?.result?.idToken;
      if (!idToken) throw Error("Connexion Apple annulée");
    } else {
      await loadScript("https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/fr_FR/appleid.auth.js");
      window.AppleID.auth.init({ clientId: authConfig.apple, scope: "name email", redirectURI: location.origin + "/", usePopup: true });
      idToken = (await window.AppleID.auth.signIn()).authorization.id_token;
    }
    adopt(await api("/api/auth/oidc", { provider, idToken }));
    closeModal();
    localStorage.setItem("welcomed", "1");
    toast("Connexion réussie");
    go("home"); // comme la connexion par e-mail : sinon l'écran de connexion reste affiché
  } catch (err) {
    toast(err.message ?? "Connexion annulée");
  }
}

// ———————————————————————————————————————————————————————————— jetons, progression, social
function levelBar(l) {
  return `<div class="level"><div class="level-head"><b>${e(l.name)}</b><small>${l.next ? `${fmt(l.xp)} / ${fmt(l.next)} XP` : `${fmt(l.xp)} XP`}</small></div><div class="bar"><i class="w${Math.round(l.progress * 20) * 5}"></i></div></div>`;
}
function countdown(ts) {
  const m = Math.max(0, Math.round((ts - Date.now()) / 60000));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}
function walletModal() {
  const w = state.player.wallet,
    acc = state.player.account;
  modal(
    `<div class="wallet">
      <div class="wallet-hero"><span class="big-coin"></span><div><small>Solde</small><b>${fmt(w.balance / 2)}</b><span>jetons de jeu</span></div></div>
      <div class="wallet-split"><div><small>Disponible</small><b>${fmt(w.available / 2)}</b></div><div><small>Engagé en partie</small><b>${fmt(w.reserved / 2)}</b></div></div>
      ${acc ? `<p class="daily-done">🎡 Roue du jour : un tour toutes les 24 h, gains multipliés par votre série (jusqu’à ×4) · prochain tour dans <b data-countdown="${w.loginBonus?.next ?? 0}"></b></p>` : `<div class="account-box guest"><b>Créez un compte</b><p class="muted small">Recevez vos jetons de bienvenue et le bonus quotidien, sur le site et dans l’application.</p>${btn("Créer un compte", "auth", "pill small", 'data-mode="register"')}</div>`}
      <div class="row">${btn("🪙 Boutique", "shop", "pill small")}${btn("📜 Historique", "history", "chip-btn")}${btn("🤖 Entraînement gratuit", "practice", "chip-btn")}</div>
      ${acc && !isIosApp() ? `<label class="cap-row">Plafond de dépenses par mois<select data-setting="spendCap">${[0, 10, 20, 50, 100].map((v) => `<option value="${v}" ${(state.player.settings.spendCap ?? 0) === v ? "selected" : ""}>${v ? `${v} €` : "Aucun"}</option>`).join("")}</select></label>` : ""}
      ${(state.player.purchases ?? []).length ? `<h3 class="wallet-sub">Mes achats</h3><ul class="buy-list">${state.player.purchases.map((x) => `<li><span>${new Date(x.at).toLocaleDateString("fr-FR")}</span><b>${fmt(x.credits)} jetons</b><span>${x.amountCents != null ? (x.amountCents / 100).toLocaleString("fr-FR", { style: "currency", currency: (x.currency || "eur").toUpperCase() }) : ""}</span><em>${{ paid: "Payé", refunded: "Remboursé", disputed: "Contesté" }[x.status] ?? x.status}</em></li>`).join("")}</ul>` : ""}
      <p class="muted small wallet-note">Les jetons servent uniquement à jouer : ils ne peuvent être ni retirés, ni transférés, ni convertis en argent. ${btn("Conditions de vente", "go", "inline-link", 'data-page="legal"')}</p>
    </div>`,
    "wallet-modal",
  );
}
function shopModal(id = "") {
  const focused = MEMBERSHIP_PLANS.find(p => p.id === id);
  modal(`<div class="membership-modal-content">
    <div class="modal-head"><h2>${focused ? "Abonnement " + focused.name : "Choisissez votre formule"}</h2></div>
    <div class="membership-detail-grid ${focused ? "single" : ""}">${(focused ? [focused] : MEMBERSHIP_PLANS).map(membershipDetail).join("")}</div>
    ${focused ? btn("Comparer les offres", "shop", "line-btn wide") : ""}
    <p class="membership-disclaimer">Tarifs prévus. Aucun paiement disponible sur TEST. Les abonnements ne modifient jamais le classement.</p>
    </div>`, "sheet-modal membership-modal");
}
async function historyModal() {
  const id = crypto.randomUUID();
  pendingAcks[id] = (m) => {
    const rows = m.wallet
      .map((x) => {
        const game = x.gameId ? `<small>Partie ${e(x.gameId.slice(0, 6))} · mise ${fmt(x.stake)} · engagé ${fmt(x.engaged)} · ${x.rubicon ? "rubicon" : "simple"}</small>${x.adjusted ? '<small class="adjusted">Gain ajusté aux jetons engagés par les adversaires.</small>' : ""}` : "";
        return `<li class="${x.amount > 0 ? "in" : x.amount < 0 ? "out" : ""}"><div><b>${e(x.label ?? x.type)}</b><small>${when(x.at)}</small>${game}</div><span><b>${x.amount ? signed(x.amount) : "0"}</b><small>solde ${fmt(x.balance)}</small></span></li>`;
      })
      .join("");
    modal(`<div class="modal-head"><span class="modal-icon">📜</span><h2>Historique des jetons</h2></div><ul class="ledger">${rows || '<li class="empty">Aucun mouvement pour l’instant.</li>'}</ul><p class="muted small">Journal en lecture seule : chaque règlement et chaque récompense ont un identifiant unique.</p>`, "sheet-modal");
  };
  ws.send(JSON.stringify({ id, type: "wallet", data: {} }));
}
// Le plus petit pack qui couvre un manque donné, en bouton direct avec le solde après achat.
function packSuggest(miss) {
  if (iosShopClosed()) return "";
  const pk = [...(shopConfig?.packs ?? [])].filter((x) => !x.founder && x.credits >= miss).sort((a, b) => a.credits - b.credits)[0];
  if (!pk) return "";
  const after = Math.floor(state.player.wallet.available / 2) + pk.credits;
  return btn(`<span class="pb-main">${e(pk.name ?? "")} · ${fmt(pk.credits)} jetons${isIosApp() && !applePrices[pk.id] ? "" : ` · ${e(packPrice(pk))}`}</span><small class="pb-note">Solde après achat : ${fmt(after)}</small>`, "buy", "gold-btn wide pack-btn", `data-pack="${pk.id}"`);
}
// « Il te manque X jetons pour … » : le plus petit pack qui suffit, en bouton direct, solde après achat.
function missingLine(stake) {
  const miss = Math.ceil(stake + feeOf(stake) - state.player.wallet.available / 2);
  if (miss <= 0) return "";
  const city = STAKE_LOOK[stake]?.[1];
  return `<p class="missing">Il te manque <b>${fmt(miss)} jetons</b>${city ? ` pour ${e(city)}` : ""}.</p>${packSuggest(miss)}`;
}
// Écran « Il te manque » : le gratuit d'abord (roue, défis, tables moins chères), puis le pack qui suffit.
function fundsModal(stake) {
  const w = state.player.wallet;
  const cheaper = state.tables.filter((t) => t.stake < stake && t.available && t.status !== "Partie en cours");
  const free = [
    btn("🎯 Défis du jour", "challenges", "menu-item"),
    ...cheaper.slice(0, 2).map((t) => btn(t.stake ? `🏆 Gagner à ${e(t.name)} +${fmt(t.gain ?? t.stake)}` : `⚡ ${e(t.name)}`, "join", "menu-item", `data-table="${t.id}"`)),
  ].join("");
  modal(
    `<div class="confirm"><span class="confirm-icon">🪙</span><h2>Solde insuffisant</h2>
    <p>Il faut ${coins(stake + feeOf(stake))} disponibles pour cette table${feeOf(stake) ? " (droit de table compris)" : ""}. Vous avez ${coins(state.player.wallet.available / 2)}.</p>
    <h3 class="wallet-sub">Gratuit d’abord</h3>
    <div class="menu-list wide">${free}</div>
    ${missingLine(stake)}
    ${btn("Voir tous les packs", "shop", "text-link")}</div>`,
    "confirm-modal",
  );
}
function needFunds(stake) {
  if (!stake) return false;
  if (!state.player.account) {
    go("register");
    toast("Créez un compte pour jouer avec des jetons");
    return true;
  }
  if (state.player.wallet.available / 2 < stake) {
    fundsModal(stake);
    return true;
  }
  return false;
}
function friendsModal(tab = "friends") {
  const p = state.player;
  const at = state.table && state.table.seats.some((s) => s?.id === p.id);
  const status = { available: "Disponible", playing: "En partie", offline: "Hors ligne" };
  const list = p.friends.map((f) => `<li class="friend ${f.status}">${avatar(f.avatar)}<div><b>${e(f.name)} ${f.favorite ? "⭐" : ""}</b><small><i class="dot-status"></i>${status[f.status]}</small></div>
      ${at ? btn("Inviter", "inviteFriend", "pill small", `data-id="${f.id}"`) : ""}
      ${btn(f.favorite ? "★" : "☆", "favorite", "chip-btn", `data-id="${f.id}" data-on="${!f.favorite}" aria-label="Favori"`)}
      ${btn("⋯", "player", "chip-btn", `data-id="${f.id}" aria-label="Options"`)}</li>`).join("");
  const tabs = [["friends", `Amis (${p.friends.length})`], ["requests", `Demandes${p.friendIn.length ? ` (${p.friendIn.length})` : ""}`], ["search", "Rechercher"], ["settings", "Réglages"]];
  const body = {
    friends: `<ul class="friend-list">${list || '<li class="empty">Pas encore d’amis : cherchez un pseudo ou un identifiant.</li>'}</ul>`,
    requests: `<ul class="friend-list">${p.friendIn.map((r) => `<li class="friend">${avatar(r.avatar)}<div><b>${e(r.name)}</b><small>${e(r.tag)}</small></div>${btn("Accepter", "friendAccept", "pill small", `data-id="${r.id}"`)}${btn("Refuser", "friendDecline", "chip-btn", `data-id="${r.id}"`)}</li>`).join("") || '<li class="empty">Aucune demande reçue.</li>'}</ul>${p.friendOut.length ? `<p class="muted small">En attente : ${p.friendOut.map((r) => e(r.name)).join(", ")}</p>` : ""}`,
    search: `<form id="search-form" class="form inline"><label>Pseudo ou identifiant<input name="q" minlength="2" maxlength="30" placeholder="ex. Sophie ou MB-4F7K2A" required></label><button class="pill small">Chercher</button></form><ul class="friend-list" id="search-results"></ul><p class="muted small">Votre identifiant : <b>${e(p.tag)}</b></p>`,
    settings: `<div class="form"><label class="switch"><input type="checkbox" data-setting="hideStatus" ${p.settings.hideStatus ? "checked" : ""}><span class="knob"></span>Masquer mon statut en ligne</label>
      <label>Qui peut m’inviter ?<select data-setting="invites"><option value="friends" ${p.settings.invites === "friends" ? "selected" : ""}>Mes amis</option><option value="all" ${p.settings.invites === "all" ? "selected" : ""}>Tout le monde</option><option value="none" ${p.settings.invites === "none" ? "selected" : ""}>Personne</option></select></label>
      ${p.blocked.length ? `<p class="muted small">${p.blocked.length} joueur(s) bloqué(s) : touchez « ⋯ » sur un profil pour débloquer.</p>` : ""}</div>`,
  };
  modal(`<div class="modal-head"><span class="modal-icon">👥</span><h2>Amis</h2></div><div class="seg tabs">${tabs.map(([k, l]) => btn(l, "friends", k === tab ? "on" : "", `data-tab="${k}"`)).join("")}</div>${body[tab]}`, "sheet-modal friends-modal");
}
function challengesModal() {
  const pr = state.player.progress;
  modal(
    `<div class="modal-head"><span class="modal-icon">🎯</span><h2>Défis du jour</h2></div>
    <p class="muted small">Renouvellement dans ${countdown(pr.nextReset)} (à ${new Date(pr.nextReset).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}, heure locale).</p>
    <ul class="challenges">${pr.challenges.map((c) => `<li class="${c.done ? "done" : ""}"><span class="ch-icon">${c.done ? "✅" : "🎯"}</span><div><b>${e(c.label)}</b><div class="bar"><i class="w${Math.round((c.progress / c.goal) * 20) * 5}"></i></div><small>${c.progress} / ${c.goal}</small></div><span class="reward">${c.reward.credits ? coins(c.reward.credits) : ""}${c.reward.xp ? `<small>+${c.reward.xp} XP</small>` : ""}${c.reward.cosmetic ? "<small>🎨 dos de cartes</small>" : ""}</span></li>`).join("")}</ul>
    <p class="muted small">Seules les parties terminées comptent ; une même tablée compte au plus deux fois par jour.</p>`,
    "sheet-modal",
  );
}
function progressModal() {
  const pr = state.player.progress;
  modal(
    `<div class="modal-head"><span class="modal-icon">🏅</span><h2>Niveau d’activité</h2></div>
    ${levelBar(pr.level)}
    <p class="muted small">Le niveau récompense la participation : il ne mesure pas la force de jeu et ne se perd jamais, même si vous perdez des parties.</p>
    <div class="stat-row light"><div><b>${pr.finished}</b><small>parties terminées</small></div><div><b>${pr.wins}</b><small>victoires</small></div><div><b>${pr.badges.filter((b) => b.at).length}</b><small>badges</small></div></div>
    <h3>Badges</h3><div class="badges">${pr.badges.map((b) => `<div class="badge ${b.at ? "on" : ""}"><span>${b.icon}</span><b>${e(b.name)}</b><small>${b.at ? new Date(b.at).toLocaleDateString("fr-FR") : e(b.hint)}</small></div>`).join("")}</div>`,
    "sheet-modal",
  );
}
function collectionModal(kind = "frame", preview = null) {
  const pr = state.player.progress;
  const items = pr.cosmetics.filter((c) => c.kind === kind);
  const sel = items.find((c) => c.id === preview) ?? items.find((c) => c.id === pr.equipped[kind]) ?? items[0];
  const tabs = [["frame", "Cadres"], ["back", "Dos de cartes"], ["felt", "Décors"], ["voice", "Voix"]];
  const prev = kind === "voice" ? `<div class="pv-voice">${btn("🔊 Écouter", "voiceTry", "pill small", `data-id="${sel.id}"`)}</div>` : kind === "frame" ? `<div class="pv-avatar ${sel.id}"><div class="seat-avatar">${avatar(state.player.avatar)}</div></div>` : kind === "back" ? `<div class="pv-backs ${sel.id}"><div class="backs big">${"<i></i>".repeat(5)}</div></div>` : `<div class="pv-felt ${sel.id}"><div class="felt"></div></div>`;
  modal(
    `<div class="modal-head"><span class="modal-icon">🎨</span><h2>Collection</h2></div>
    <div class="seg tabs">${tabs.map(([k, l]) => btn(l, "collection", k === kind ? "on" : "", `data-kind="${k}"`)).join("")}</div>
    <div class="preview">${prev}<div><b>${e(sel.name)}</b><small>${sel.owned ? (pr.equipped[kind] === sel.id ? "Activé" : "Possédé") : `🔒 ${e(sel.unlock.label)}`}</small>${sel.owned && pr.equipped[kind] !== sel.id ? btn("Activer", "equip", "pill small", `data-id="${sel.id}" data-kind="${kind}"`) : ""}</div></div>
    <div class="items">${items.map((c) => btn(`<span class="swatch ${c.id}"></span><small>${e(c.name)}</small>${c.owned ? "" : '<i class="lock">🔒</i>'}`, "collection", `item ${c.id === sel.id ? "on" : ""} ${c.owned ? "" : "locked"}`, `data-kind="${kind}" data-preview="${c.id}"`)).join("")}</div>
    <p class="muted small">Purement visuel : aucun avantage, aucune règle modifiée. Le dos de cartes et le décor ne s’affichent que chez vous.</p>`,
    "sheet-modal",
  );
}
function reportModal(id, name) {
  modal(
    `<div class="modal-head"><span class="modal-icon">🚩</span><h2>Signaler ${e(name)}</h2></div>
    <form id="report-player-form" class="form"><input type="hidden" name="target" value="${e(id)}">
      <div class="radios">${Object.entries(REPORT_REASONS).map(([k, l], i) => `<label class="radio"><input type="radio" name="category" value="${k}" ${i ? "" : "checked"}><span>${l}</span></label>`).join("")}</div>
      <label>Commentaire <small>facultatif</small><textarea name="comment" maxlength="500"></textarea></label>
      <p class="muted small">La partie en cours et les derniers échanges sont joints automatiquement pour la modération.</p>
      <button class="cta small wide">Envoyer le signalement</button></form>`,
    "sheet-modal",
  );
}
function joinConfirm(t, action, data = "") {
  rulesModal(
    t.rules,
    `${t.stake ? `<div class="stake-warning">${coins(t.stake, "big")}<p>${e(stakeRisk(t.stake))}</p><small>Votre solde disponible : ${fmt(state.player.wallet.available / 2)} jetons</small></div>` : '<p class="free-note">Partie gratuite : aucun jeton engagé.</p>'}${btn(t.stake ? "J’ai compris, rejoindre" : "Accepter et rejoindre", action, "cta small wide", data)}`,
  );
}
function resultModal(r) {
  modal(`<div class="confirm"><span class="confirm-icon">${r.delta > 0 ? "🎉" : "🃏"}</span><h2>Résultat de « ${e(r.table)} »</h2><p class="muted">Vous aviez quitté la partie : un robot l’a terminée à votre place.</p>${moneyLines(r)}${btn("OK", "dismissResult", "cta small")}</div>`, "confirm-modal");
}

// ———————————————————————————————————————————————————————————— création de table
function createModal(r = DEFAULT_RULES, editing = false) {
  const num = (k, label, min, max) => `<label>${label}<input name="${k}" type="number" value="${r[k]}" min="${min}" max="${max}" required></label>`;
  const sw = (k, label) => `<label class="switch"><input name="${k}" type="checkbox" ${r[k] ? "checked" : ""}><span class="knob"></span>${label}</label>`;
  modal(
    `<div class="modal-head"><span class="modal-icon">${editing ? "⚙️" : "👑"}</span><h2>${editing ? "Règles de la table" : "Créer une table entre amis"}</h2></div>
    <form id="${editing ? "rules-form" : "create-form"}" class="form">
      ${editing ? "" : `<label>Nom de la table<input name="name" placeholder="Le salon de Sophie" maxlength="40" required></label>
      <div class="seg radio"><label><input type="radio" name="vip" value="true" checked><span>👑 Privée</span></label><label><input type="radio" name="vip" value="false"><span>🌍 Publique</span></label></div>
      <label>Mot de passe <small>facultatif</small><input name="password" type="password" maxlength="128" autocomplete="new-password"></label>`}
      <fieldset class="stakes"><legend>Mise par joueur</legend><div class="seg radio wrap">${[0, ...STAKES].map((n) => `<label><input type="radio" name="stake" value="${n}" ${n === (editing ? state.table.stake : 0) ? "checked" : ""}><span>${n ? `🪙 ${fmt(n)}` : "Gratuit"}</span></label>`).join("")}</div><small class="muted">Avec jetons : quatre joueurs, perte limitée à la mise.</small></fieldset>
      <details class="advanced" ${editing ? "open" : ""}><summary>Règles et délais</summary>
      <div class="form-grid">${num("target", "Points pour gagner", 100, 10000)}${num("turnSeconds", "Temps par tour (s)", 5, 120)}${num("counterWindowSeconds", "Délai de surcontre (s)", 2, 30)}${num("capotValue", "Valeur du capot", 160, 500)}${num("reconnectSeconds", "Délai d’absence (s)", 10, 600)}
      <label>Score<select name="scoring"><option value="added" ${r.scoring === "added" ? "selected" : ""}>Points + contrat</option><option value="contract" ${r.scoring === "contract" ? "selected" : ""}>Contrat seul</option></select></label>
      <label>Si tous passent<select name="allPass"><option value="redeal" ${r.allPass === "redeal" ? "selected" : ""}>Même donneur</option><option value="rotate" ${r.allPass === "rotate" ? "selected" : ""}>Donneur suivant</option></select></label></div>
      ${sw("flyingCounter", "Contre à la volée")}${sw("beloteRetained", "Belote conservée à la chute")}${sw("beloteCountsContract", "La belote compte pour le contrat")}
      </details>
      <button class="cta small wide">${editing ? "Enregistrer" : "Créer la table"}</button>
    </form>`,
    "sheet-modal",
  );
}
function joinModal(prefill = {}) {
  modal(
    `<h2>Rejoindre avec un code</h2><p class="lead">Saisissez le code donné par l’hôte, par exemple VIP-482.</p>
    <form id="invite-form" class="stack">
      ${prefill.tableId ? `<input type="hidden" name="tableId" value="${e(prefill.tableId)}"><input type="hidden" name="invite" value="${e(prefill.invite)}">` : field("link", "code", "text", "Code d’invitation", `value="${e(prefill.code ?? "")}" required autocapitalize="characters"`)}
      ${field("lock", "password", "password", "Mot de passe (si demandé)", 'maxlength="128"')}
      <button class="gold-btn wide">Voir les règles</button></form>`,
    "sheet-modal",
  );
}
// ———————————————————————————————————————————————————————————— interactions
const ADMIN_ACTIONS = new Set(["tourNew", "tourEdit", "tourAdminBack", "tourPublish", "purchasesResync", "tourDelete", "tourDuplicate", "tourPostpone", "tourCancel", "tourDetails", "adminPrestige", "admin", "adminTab", "adminLogout", "clientOpen", "clientBack", "clientSuspend", "clientDelete", "suspendPlayer", "deleteTable", "backupDownload", "backupNow", "reviewAlert", "cancelGame", "resolveReport", "maintenance"]);
const ADMIN_FORMS = new Set(["tour-form", "tour-postpone-form", "tour-cancel-form", "client-credit-form", "client-points-form", "client-diamonds-form", "client-edit-form", "bonus-form", "admin-form"]);
document.addEventListener("click", async (ev) => {
  const el = ev.target.closest("[data-action]");
  if (!el || el.disabled) return;
  const a = el.dataset.action,
    t = state?.table,
    g = t?.game;
  const me = t ? t.seats.findIndex((s) => s?.id === state.player.id) : -1;
  // Back-office : module chargé à la demande (jamais pour les joueurs).
  if (ADMIN_ACTIONS.has(a)) return (await import("./admin.js")).adminAction(a, el, ev);
  switch (a) {
    case "close":
      closeModal();
      break;
    case "closeSheet":
      // Le fond ferme le panneau ; le dernier pli se ferme d'une touche n'importe où.
      if (el.classList.contains("sheet-close") || ev.target === el || sheet === "lastTrick") {
        sheet = null;
        render();
      }
      break;
    case "menu":
    case "chat":
      if (a === "chat" && !state.table?.game) break;
    case "auction":
    case "scores":
    case "lastTrick":
      sheet = sheet === a ? null : a;
      render();
      break;
    case "referral":
      ask("refInfo", {}, (r) => referralModal(r));
      break;
    case "refShare":
    case "refCopy": {
      const link = el.dataset.link;
      const text = `Viens jouer à la belote avec moi sur Belote Prestige ! Les parties sont gratuites :`;
      // Le lien est passé une seule fois (url) : le partage du téléphone l'ajoute lui-même au texte.
      if (a === "refShare" && navigator.share) navigator.share({ title: "Belote Prestige", text, url: link }).catch(() => {});
      else navigator.clipboard?.writeText(link).then(() => toast("Lien copié"), () => toast(link));
      break;
    }
    case "shareWin":
      shareVictory();
      break;
    case "quickClassic":
      cmd("quick", { variant: "classique" });
      break;
    case "callYes":
    case "callNo":
      openCall = null;
      closeModal();
      cmd("callAnswer", { tableId: el.dataset.id, accept: a === "callYes" });
      break;
    case "fillNow":
      cmd("fillNow");
      break;
    case "spin":
    case "wheel":
      break;
    case "vibra":
      setVibra(!vibra);
      try {
        localStorage.setItem("beloteVibra", String(vibra));
      } catch {}
      buzz(30);
      render();
      break;
    case "sound":
      setSound(!sound);
      cmd("settings", { sounds: sound });
      tone([523, 784]);
      render();

      break;
    case "auth":
      go(el.dataset.mode === "register" ? "register" : "login");
      break;
    case "retryRanking":
      rankingAt = 0;
      rankingError = false;
      render();
      break;
    case "go":
      if (["home", "tables", "profile", "boutique", "settings"].includes(el.dataset.page) && !el.dataset.f) pageStack = [];
      go(el.dataset.page, { ...(el.dataset.tab ? { tab: el.dataset.tab } : {}), ...(el.dataset.id ? { id: el.dataset.id } : {}), ...(el.dataset.f ? { f: el.dataset.f } : {}) });
      break;
    case "createFromLogin":
      try {
        adopt(await api("/api/auth/register", loginDraft));
        closeModal();
        localStorage.setItem("welcomed", "1");
        toast("Compte créé, bienvenue !");
        go("avatar", { onboarding: true });
      } catch (err) {
        toast(err.message);
      }
      break;
    case "inviteOnline":
      ask("invite", { id: el.dataset.id }, () => toast("Invitation envoyée"));
      break;
    case "inbox":
      inboxModal();
      break;
    case "delNotice":
      state.player.inbox = (state.player.inbox ?? []).filter((n) => n.id !== el.dataset.id);
      cmd("delNotice", { id: el.dataset.id });
      inboxModal();
      render();
      break;
    case "clearInbox":
      state.player.inbox = [];
      cmd("clearInbox");
      inboxModal();
      render();
      break;
    case "enablePush":
      await ensurePush();
      closeModal();
      render();
      break;
    case "bracketRound":
      page.params.round = Number(el.dataset.round);
      render();
      break;
    case "tourRegister":
    case "tourRegisterWith":
      ask("tourRegister", { id: page.params.id, ...(a === "tourRegisterWith" ? { partner: el.dataset.id } : {}) }, () => {
        closeModal();
        toast("Inscription enregistrée !");
        tone([523, 659, 784], 0.08, 0.05);
        ensurePush();
      });
      break;
    case "tourPartnerPick":
      partnerModal();
      break;
    case "tourPartnerYes":
    case "tourPartnerNo":
      ask("tourPartner", { id: page.params.id, accept: a === "tourPartnerYes" }, () => a === "tourPartnerYes" && ensurePush());
      break;
    case "tourUnregister":
      modal(`<div class="confirm"><span class="confirm-icon">🎟️</span><h2>Se désinscrire ?</h2><p>Votre place sera proposée à la liste d’attente.</p><div class="row">${btn("Rester inscrit", "close", "chip-btn ghost")}${btn("Me désinscrire", "tourUnregisterYes", "danger-btn")}</div></div>`, "confirm-modal");
      break;
    case "tourUnregisterYes":
      closeModal();
      ask("tourUnregister", { id: page.params.id }, () => toast("Désinscription enregistrée"));
      break;
    case "tourConfirm":
      ask("tourConfirm", { id: page.params.id }, () => toast("Présence confirmée, à tout à l’heure !"));
      break;
    case "backToTour": {
      const tid = state.table?.tournament?.id;
      cmd("leave");
      if (tid) go("tournament", { id: tid });
      break;
    }
    case "back":
      if (state.table) cmd("leave");
      else back();
      break;
    case "peek": {
      const input = el.parentElement.querySelector("input");
      input.type = input.type === "password" ? "text" : "password";
      break;
    }
    case "checkVerified": {
      const me = await (await fetch("/api/session", { method: "POST" })).json();
      if (me.account?.verified) {
        toast("Adresse confirmée, merci !");
        go("home");
      } else toast("Pas encore confirmé : ouvrez le lien reçu par e-mail.");
      break;
    }
    case "changeEmail":
      toast("Déconnectez-vous puis créez un compte avec la bonne adresse.");
      go("settings");
      break;
    case "editName":
      modal(`<h2>Modifier mon pseudo</h2><form id="profile-form" class="stack">${field("user", "name", "text", "Pseudo", `minlength="2" maxlength="24" required value="${e(state.player.name)}"`)}<button class="gold-btn wide">Enregistrer</button></form>`, "sheet-modal");
      break;
    case "avatarTab":
    case "historyTab":
      setPage({ ...page, params: { ...page.params, tab: el.dataset.tab } });
      render();
      break;
    case "pickAvatar":
      setPage({ ...page, params: { ...page.params, pick: el.dataset.avatar } });
      render();
      break;
    case "useAvatar":
      cmd("profile", { avatar: el.dataset.avatar });
      toast("Avatar enregistré");
      if (page.params.onboarding) go(needVerify() ? "verify" : "home");
      else back();
      break;
    case "afterAvatar":
      go(needVerify() ? "verify" : "home");
      break;
    case "createPublic":
      createModal();
      setTimeout(() => document.querySelector('#create-form input[name="vip"][value="false"]')?.click(), 0);
      break;
    case "enterTable":
      cmd("enter", { tableId: el.dataset.id });
      break;
    case "copyCode":
      try {
        await navigator.clipboard.writeText(t.code);
        toast(`Code ${t.code} copié !`);
      } catch {
        toast(t.code);
      }
      break;
    case "shareInvite": {
      const link = siteOrigin() + "/#" + encodeURIComponent(JSON.stringify({ code: t.code }));
      try {
        if (navigator.share) await navigator.share({ title: t.name, text: `Rejoins ma table de contrée ! Code ${t.code}`, url: link });
        else {
          await navigator.clipboard.writeText(link);
          toast("Lien d’invitation copié !");
        }
      } catch {}
      break;
    }
    case "roomMenu":
      modal(`<h2>${e(t.name)}</h2><div class="menu-card">${menuLink("doc", "Règles de la table", "rulesInfo")}${t.owner === state.player.id && !t.quick ? menuLink("pen", "Modifier les règles", "editRules") : ""}${menuLink("users", "Inviter un ami", "friends")}${menuLink("logout", "Quitter la table", "leave")}${t.vip && t.host === state.player.id && t.seats.filter((s) => s && !s.bot).length <= 1 ? menuLink("trash", "Fermer définitivement la table", "closeTable", `data-id="${t.id}"`) : ""}</div>`, "sheet-modal");
      break;
    case "closeTableAsk": {
      const mt = state.player.myTables.find((x) => x.id === el.dataset.id);
      modal(`<div class="confirm"><span class="confirm-icon">🗑️</span><h2>Supprimer cette table ?</h2><p>« ${e(mt?.name ?? "")} » disparaîtra de vos tables.</p><div class="row">${btn("Annuler", "close", "chip-btn ghost")}${btn("Supprimer", "closeTable", "danger-btn", `data-id="${el.dataset.id}"`)}</div></div>`, "confirm-modal");
      break;
    }
    case "closeTable":
      closeModal();
      cmd("closeTable", { tableId: el.dataset.id });
      closeModal();
      break;
    case "teams":
      modal(`<h2>Choisir les équipes</h2><p class="lead">Places 1 et 3 contre 2 et 4. Déplacer un joueur vers une place occupée échange les deux places.</p>${t.seats.map((s, i) => `<label class="lbl">Place ${i + 1} · ${e(s?.name ?? "libre")}<select data-move="${i}">${[0, 1, 2, 3].map((j) => `<option value="${j}" ${j === i ? "selected" : ""}>Place ${j + 1} · équipe ${(j % 2) + 1}</option>`).join("")}</select></label>`).join("")}`, "sheet-modal");
      break;
    case "help":
      modal(`<h2>Aide & contact</h2><div class="text-card"><p><b>Une question sur les règles ?</b> Consultez « Règles de la table ».</p><p><b>Un problème avec un joueur ?</b> Touchez son avatar pendant la partie puis « Signaler ».</p><p><b>Un souci technique ?</b> Écrivez-nous ici : la modération reçoit votre message avec le contexte de votre table.</p></div>${btn("Signaler un problème", "report", "gold-btn wide")}`, "sheet-modal");
      break;
    case "changePassword":
      modal(`<h2>Modifier mon mot de passe</h2><form id="password-form" class="stack">${field("lock", "current", "password", "Mot de passe actuel", 'autocomplete="current-password" required')}${field("lock", "password", "password", "Nouveau mot de passe", 'minlength="8" autocomplete="new-password" required')}<button class="gold-btn wide">Enregistrer</button></form>`, "sheet-modal");
      break;
    case "pickSuit":
      if (!HAND_ORDER.includes(el.dataset.suit) || pendingBid?.key === bidKey) break;
      bidSuit = el.dataset.suit;
      syncBidControls(el.closest("form"));
      break;
    case "announceBid":
      sendBid();
      break;
    case "oidc":
      oidc(el.dataset.provider);
      break;
    case "profile":
      go("profile");
      break;
    case "setAvatar":
      cmd("profile", { avatar: el.dataset.avatar });
      document.querySelectorAll(".av-pick").forEach((b) => b.classList.toggle("on", b === el));
      document.querySelectorAll(".profile-head .avatar").forEach((img) => (img.src = avatarUrl(el.dataset.avatar)));
      break;
    case "savePhoto":
      savePhoto();
      break;
    case "resend":
      try {
        await api("/api/auth/resend");
        toast("Lien de confirmation renvoyé");
      } catch (err) {
        toast(err.message);
      }
      break;
    case "logout":
      try {
        await api("/api/auth/logout");
        closeModal();
        pageStack = [];
        go("welcome");
        toast("Vous êtes déconnecté");
      } catch (err) {
        toast(err.message);
      }
      break;
    case "deleteAccount":
      modal(`<div class="confirm"><span class="confirm-icon">⚠️</span><h2>Supprimer votre compte ?</h2><p>Profil, avatar, statistiques et tables seront définitivement effacés.</p><form id="delete-form" class="form">${state.player.account?.hasPassword ? '<label>Mot de passe<input name="password" type="password" required autocomplete="current-password"></label>' : ""}<div class="row">${btn("Annuler", "profile", "chip-btn ghost")}<button class="danger-btn">Supprimer</button></div></form></div>`, "confirm-modal");
      break;
    case "quick":
      cmd("quick");
      break;
    case "create":
      createModal();
      break;
    case "editRules":
      createModal(t.rules, true);
      break;
    case "joinCode":
      joinModal();
      break;
    case "join": {
      // Entrée directe, sans fenêtre de règles (consultables dans le salon).
      const target = state.tables.find((x) => x.id === el.dataset.table);
      if (needFunds(target.stake)) break;
      cmd("join", { tableId: target.id });
      break;
    }
    case "playLobby": {
      const stake = Number(el.dataset.stake);
      if (!state.player.account) {
        toast("Créez un compte pour jouer avec des jetons");
        go("register");
        break;
      }
      const d = state.player.ranking?.divisions?.find(x => x.id === STAKE_LOOK[stake]?.[0]);
      if (!d || (state.player.ranking?.points ?? 200) < d.min) { toast("Classement insuffisant"); break; }
      ask("playLobby", { stake }, () => toast(`${d.name} : en attente de joueurs…`));
      break;
    }
    case "wallet":
      walletModal();
      break;
    case "seasonClaim":
      ask("seasonClaim",{},()=>toast("Récompenses récupérées"));
      break;
    case "seasonChoose":
      ask("seasonChoose",{id:el.dataset.id},()=>toast("Cadeau Royal ajouté à votre collection"));
      break;
    case "shop":
      shopModal(el.dataset.plan);
      break;
    case "piggyBreak":
      break;
    case "shopFilter":
      setPage({ ...page, params: { ...page.params, f: el.dataset.f } });
      render();
      break;
    case "shopCat":
      setPage({ ...page, params: { ...page.params, cat: el.dataset.cat === "all" ? undefined : el.dataset.cat } });
      render();
      scrollTo(0, 0);
      break;
    case "shopDetail":
      boutiqueDetail(el.dataset.id, el.dataset.source);
      break;
    case "boutiqueApply":
      boutiqueApply(el.dataset.id, el.dataset.source);
      break;
    case "restorePurchases": {
      // Achats non consommables : Apple impose un bouton « Restaurer » (règle 3.1.1). Les transactions sont renvoyées au serveur, qui ne crédite jamais deux fois la même.
      try {
        const plugin = window.Capacitor?.Plugins?.NativePurchases;
        if (!isIosApp() || !plugin?.restorePurchases) throw Error("Restauration indisponible");
        await plugin.restorePurchases();
        const r = await plugin.getPurchases({ productType: "inapp" });
        let n = 0;
        for (const tx of r?.purchases ?? []) {
          const signedTransaction = tx?.jwsRepresentation ?? tx?.signedTransaction;
          if (!signedTransaction) continue;
          try { if ((await api("/api/shop/apple", { signedTransaction }))?.credited) n++; } catch {}
        }
        toast(n ? "Achats restaurés" : "Aucun nouvel achat à restaurer");
        render();
      } catch (err) {
        toast(err.message);
      }
      break;
    }
    case "diamondBuy":
      ask("shopBuy", { id: el.dataset.id }, () => { closeModal(); toast("Objet débloqué et équipé"); render(); });
      break;
    case "shopItem":
      shopItemModal(el.dataset.id);
      break;
    case "shopBuyAsk":
      shopBuyAsk(el.dataset.id);
      break;
    case "shopBuy":
      shopBuy(el.dataset.id);
      break;
    case "shopGiftAsk":
      shopGiftAsk(el.dataset.id);
      break;
    case "feltDefault":
      cmd("equip", { id: "felt-emeraude" });
      toast("Tapis vert d’origine remis");
      closeModal();
      break;
    case "shopUse":
      shopUse(el.dataset.id);
      break;
    case "history":
      historyModal();
      break;
    case "buy": {
      try {
        const c = shopConfig ?? {};
        const cap = window.Capacitor;
        if (cap?.isNativePlatform?.() && cap.getPlatform?.() === "ios") {
          // iPhone : achat intégré Apple obligatoire (règle 3.1.1), jamais de paiement externe.
          const plugin = cap.Plugins?.NativePurchases;
          if (!plugin || !c.apple) throw Error("Achat indisponible pour le moment");
          const tx = await plugin.purchaseProduct({ productIdentifier: el.dataset.pack.replace(/-/g, "_"), productType: "inapp", quantity: 1 });
          const signedTransaction = tx?.jwsRepresentation ?? tx?.signedTransaction;
          if (!signedTransaction) throw Error("Achat non confirmé par l’App Store");
          await api("/api/shop/apple", { signedTransaction });
          toast("Achat confirmé");
          closeModal();
        } else if (cap?.isNativePlatform?.() && cap.getPlatform?.() === "android") {
          // Android : achat intégré Google Play obligatoire.
          const plugin = cap.Plugins?.NativePurchases;
          if (!plugin || !c.google) throw Error("Achat indisponible pour le moment");
          const tx = await plugin.purchaseProduct({ productIdentifier: el.dataset.pack.replace(/-/g, "_"), productType: "inapp", quantity: 1 });
          await api("/api/shop/google", { productId: tx?.productIdentifier ?? el.dataset.pack.replace(/-/g, "_"), purchaseToken: tx?.purchaseToken, orderId: tx?.orderId ?? tx?.transactionId });
          toast("Achat confirmé");
          closeModal();
        } else if (c.stripe && c.purchases) {
          const r = await api("/api/shop/checkout", { pack: el.dataset.pack });
          location.href = r.url;
        } else if (c.test) {
          await api("/api/shop/test", { pack: el.dataset.pack });
          toast("Achat confirmé (paiement de test)");
          closeModal();
        }
      } catch (err) {
        toast(err.message);
      }
      break;
    }
    case "cheaper":
      fundsModal(state.table?.stake ?? 100);
      break;
    case "arcMode":
      arcMode = el.dataset.mode === "classique" ? "classique" : "contree";
      writeLocal("beloteMode", arcMode);
      render();
      break;
    case "friends":
      // Place libre touchée : l'ami invité s'assiéra sur cette place-là.
      inviteSeat = el.dataset.seat !== undefined ? Number(el.dataset.seat) : null;
      friendsModal(el.dataset.tab ?? "friends");
      break;
    case "challenges":
      challengesModal();
      break;
    case "progress":
      progressModal();
      break;
    case "collection":
      collectionModal(el.dataset.kind ?? "frame", el.dataset.preview ?? null);
      break;
    case "equip":
      cmd("equip", { id: el.dataset.id });
      setTimeout(() => collectionModal(el.dataset.kind, el.dataset.id), 250);
      break;
    case "friendRequest":
    case "friendAccept":
    case "friendDecline":
    case "friendRemove":
      cmd(a, { id: el.dataset.id });
      if (a === "friendRequest") toast("Demande d’ami envoyée");
      if ($("#modal").open && $(".friends-modal")) setTimeout(() => friendsModal(a === "friendRequest" ? "search" : "requests"), 250);
      break;
    case "favorite":
      cmd("favorite", { id: el.dataset.id, on: el.dataset.on === "true" });
      setTimeout(() => friendsModal("friends"), 250);
      break;
    case "challengeFriend": {
      const id = el.dataset.id;
      ask("create", { name: "Défi entre amis", vip: true, rules: DEFAULT_RULES, stake: 0, fillBots: true }, () => {
        cmd("invite", { id });
        toast("Défi envoyé : votre ami est invité à votre table");
      });
      break;
    }
    case "voiceTry":
      sayVoice("Belote", el.dataset.id);
      break;
    case "inviteFriend":
      cmd("invite", inviteSeat === null ? { id: el.dataset.id } : { id: el.dataset.id, seat: inviteSeat });
      inviteSeat = null;
      closeModal();
      toast("Invitation envoyée");
      break;
    case "inviteOpen": {
      const inv = state.player.invites.find((i) => i.id === el.dataset.id);
      if (!inv || needFunds(inv.stake)) break;
      // Invitation acceptée : on rejoint directement la table, sans récapitulatif des règles.
      cmd("inviteAccept", { id: inv.id });
      closeModal();
      break;
    }
    case "inviteAccept":
    case "inviteDecline":
      cmd(a, { id: el.dataset.id });
      closeModal();
      break;
    case "player":
      sheet = "player:" + el.dataset.id;
      if (state.table?.game) render();
      else modal(`<div class="sheet-lite">${playerSheet(el.dataset.id)}</div>`, "sheet-modal");
      break;
    case "hide":
    case "block":
      cmd(a, { id: el.dataset.id, on: el.dataset.on === "true" });
      toast(a === "block" ? (el.dataset.on === "true" ? "Joueur bloqué" : "Joueur débloqué") : el.dataset.on === "true" ? "Messages masqués" : "Messages affichés");
      sheet = null;
      closeModal();
      render();
      break;
    case "reportPlayer":
      sheet = null;
      render();
      reportModal(el.dataset.id, el.dataset.name);
      break;
    case "react":
      sheet = sheet === "react" ? null : "react";
      render();
      break;
    case "sendReaction":
      cmd("react", { id: el.dataset.id });
      sheet = null;
      render();
      break;
    case "toggleAnim":
      cmd("settings", { animations: !state.player.settings.animations });
      break;
    case "rematchYes":
      if (state.table.stake && needFunds(state.table.stake)) break;
      cmd("rematchVote", { accept: true });
      break;
    case "rematchNo":
      cmd("rematchVote", { accept: false });
      break;
    case "dismissResult":
      cmd("dismissResult");
      closeModal();
      break;
    case "confirmJoin":
      cmd("join", { tableId: el.dataset.table });
      closeModal();
      break;
    case "confirmVip":
      cmd("join", pendingInvite);
      closeModal();
      break;
    case "rulesInfo":
      if (sheet) {
        sheet = null;
        render();
      }
      rulesModal(t?.rules ?? DEFAULT_RULES);
      break;
    case "practice":
      rulesModal(DEFAULT_RULES, btn("🤖 Jouer contre les robots", "confirmPractice", "cta small wide"));
      break;
    case "confirmPractice":
      cmd("practice");
      closeModal();
      break;
    case "copyInvite": {
      const link = siteOrigin() + "/#" + encodeURIComponent(JSON.stringify({ tableId: t.id, invite: t.invite }));
      try {
        await navigator.clipboard.writeText(link);
        toast("Lien d’invitation copié !");
      } catch {
        modal(`<h2>Lien d’invitation</h2><input class="copy-field" readonly value="${e(link)}" aria-label="Lien à copier">`);
      }
      break;
    }
    case "stepAmount": {
      const i = bidOptions.indexOf(bidAmount) + Number(el.dataset.dir);
      if (i < 0 || i >= bidOptions.length) break;
      bidAmount = bidOptions[i];
      el.form.querySelector(".a-amt").textContent = amountLabel(bidAmount);
      const [minus, plus] = el.form.querySelectorAll(".a-stepper button");
      minus.disabled = i <= 0;
      plus.disabled = i >= bidOptions.length - 1;
      syncBidControls(el.form);
      break;
    }
    case "pickAmount":
      if (!bidOptions.includes(Number(el.dataset.amount)) || pendingBid?.key === bidKey) break;
      bidAmount = Number(el.dataset.amount);
      syncBidControls(el.closest("form"));
      break;
    case "take":
      cmd("action", { version: g.version, action: { type: "take", suit: el.dataset.suit } });
      break;
    case "pass":
      // Un double clic ne doit pas envoyer deux « Passe » (le second arrivait hors tour).
      if (el.disabled) break;
      el.disabled = true;
      cmd("action", { version: g.version, action: { type: a } });
      break;
    case "counter":
    case "surcounter":
      cmd("action", { version: g.version, action: { type: a } });
      break;
    case "pick": {
      // Une seule touche : la carte est jouée si c'est votre tour et qu'elle est autorisée.
      const c = el.dataset.card;
      // Une carte vient d'être jouée dès l'appui (pointerdown) : le clic qui suit, parfois sur la
      // carte voisine après le rafraîchissement, est ignoré pour ne jamais jouer deux fois.
      if (playedOnDown || Date.now() - lastDownPlay < 700) {
        playedOnDown = null;
        break;
      }
      const myTurn = g.phase === "playing" && g.turn === me && !collection;
      if (!myTurn) {
        // Présélection avant son tour : la carte partira dès que ce sera à vous (si elle est permise).
        if (g.phase === "playing" && me >= 0) {
          selected = selected === c ? null : c;
          render();
        }
        break;
      }
      if (!g.legal.includes(c)) {
        toast("Cette carte n’est pas autorisée ici");
        shakeCard(el);
        break;
      }
      markSent(c, g.version);
      cmd("action", { version: g.version, action: { type: "play", card: c } });
      render();
      break;
    }
    case "quitGame":
      sheet = null;
      render();
      modal(`<div class="confirm"><span class="confirm-icon">🚪</span><h2>Quitter la partie ?</h2><p>${state.table?.tournament ? "Tournoi : quitter la rencontre fait perdre votre équipe par forfait." : "Un robot prendra votre place."}${state.table?.game && state.table.game.phase !== "finished" && !state.table.practice && !state.table.money && (state.table.quick || state.table.city) && state.player.account ? "<br><b>Votre série infernale sera remise à zéro. Votre record sera conservé.</b>" : ""}</p><div class="row">${btn("Rester", "close", "chip-btn ghost")}${btn("Quitter", "confirmLeave", "danger-btn")}</div></div>`, "confirm-modal");
      break;
    case "confirmLeave":
      closeModal();
      cmd("leave");
      break;
    case "bot":
    case "kick":
    case "seat":
      cmd(a, { seat: Number(el.dataset.seat) });
      break;
    case "admit":
    case "reject":
      cmd(a, { playerId: el.dataset.player });
      break;
    case "start":
    case "next":
    case "rematch":
      cmd(a);
      break;
    case "leave":
      closeModal();
      cmd(a);
      break;
    case "reaction":
      cmd("chat", { text: el.dataset.text });
      sheet = null;
      render();
      break;
    case "report":
      sheet = null;
      render();
      modal('<div class="modal-head"><span class="modal-icon">🚩</span><h2>Signaler un problème</h2></div><form id="report-form" class="form"><label>Que s’est-il passé ?<textarea name="reason" maxlength="500" required></textarea></label><button class="cta small wide">Envoyer</button></form>', "sheet-modal");
      break;
  }
});
document.addEventListener("change", (ev) => {
  if (/^photo-input/.test(ev.target.id) && ev.target.files[0]) openCropper(ev.target.files[0]);
  if (ev.target.dataset?.local) localStorage.setItem(ev.target.dataset.local, ev.target.checked ? "on" : "off");
  if (ev.target.hasAttribute?.("data-skin-toggle")) {
    skin = ev.target.checked ? "arcade" : "classique";
    writeLocal("beloteSkin", skin);
    document.documentElement.dataset.skin = skin;
    render();
  }
  const k = ev.target.dataset?.setting;
  if (k) cmd("settings", { [k]: ev.target.type === "checkbox" ? ev.target.checked : ev.target.value });
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && sheet) {
    sheet = null;
    render();
  }
});
let loginDraft = null; // identifiants saisis à la connexion, réutilisés pour créer le compte
document.addEventListener("submit", async (ev) => {
  const f = ev.target;
  ev.preventDefault();
  if (f.id === "bid-form") return sendBid();
  const d = Object.fromEntries(new FormData(f, ev.submitter));
  if (f.classList.contains("shop-item-form") || ADMIN_FORMS.has(f.id)) return (await import("./admin.js")).adminSubmit(f, d);
  try {
    switch (f.id) {
      case "chat-form":
        cmd("chat", { text: d.text });
        f.reset();
        return;
      case "create-form":
      case "rules-form": {
        const r = {};
        for (const k of ["target", "turnSeconds", "counterWindowSeconds", "reconnectSeconds", "capotValue"]) r[k] = Number(d[k]);
        for (const k of ["scoring", "allPass"]) r[k] = d[k];
        for (const k of ["flyingCounter", "beloteRetained", "beloteCountsContract"]) r[k] = d[k] === "on";
        if (f.id === "create-form" && needFunds(Number(d.stake))) return;
        cmd(f.id === "create-form" ? "create" : "rules", { name: d.name, password: d.password || undefined, vip: d.vip === "true", rules: r, stake: Number(d.stake ?? 0), fillBots: d.fillBots === "on" });
        break;
      }
      case "gift-form": {
        if (!d.to) return toast("Choisissez un ami");
        ask("shopGift", { id: f.dataset.id, to: d.to, note: d.note }, () => {
          tone([523, 659, 784], 0.08, 0.05);
          toast("Cadeau envoyé !");
          closeModal();
        });
        return;
      }
      case "search-form": {
        const id = crypto.randomUUID();
        pendingAcks[id] = (m) => {
          const ul = $("#search-results");
          if (ul)
            ul.innerHTML =
              m.found.map((o) => `<li class="friend">${avatar(o.avatar)}<div><b>${e(o.name)}</b><small>${e(o.tag)}</small></div>${o.friend ? "<small>Ami</small>" : o.pending ? "<small>Demande envoyée</small>" : btn("Ajouter", "friendRequest", "pill small", `data-id="${o.id}"`)}</li>`).join("") || '<li class="empty">Aucun joueur trouvé.</li>';
        };
        ws.send(JSON.stringify({ id, type: "search", data: d }));
        return;
      }
      case "report-player-form":
        cmd("report", d);
        toast("Merci, le signalement a été transmis à la modération");
        break;
      case "profile-form":
        cmd("profile", { name: d.name });
        closeModal();
        toast("Pseudo enregistré");
        return;
      case "invite-form":
        pendingInvite = d;
        cmd("inspectInvite", d);
        return;
      case "report-form":
        cmd("report", d);
        toast("Merci, signalement envoyé");
        break;
      case "login-form":
        try {
          adopt(await api("/api/auth/login", d));
          localStorage.setItem("lastEmail", d.email.trim());
        } catch (err) {
          if (err.status !== 404) throw err;
          // Adresse inconnue : on propose de créer le compte tout de suite avec ces identifiants.
          loginDraft = d;
          modal(`<div class="confirm"><span class="confirm-icon">✉️</span><h2>Nouvelle adresse</h2><p>Aucun compte n’existe pour <b>${e(d.email)}</b>. Voulez-vous le créer maintenant avec ce mot de passe ?</p><div class="stack">${btn("Créer mon compte", "createFromLogin", "gold-btn wide")}${btn("Corriger l’adresse", "close", "line-btn wide")}</div></div>`, "confirm-modal");
          return;
        }
        localStorage.setItem("welcomed", "1");
        toast("Heureux de vous revoir !");
        go("home");
        break;
      case "register-form":
        adopt(await api("/api/auth/register", d));
        localStorage.setItem("lastEmail", d.email.trim());
        localStorage.setItem("welcomed", "1");
        pendingName = d.name;
        go("avatar", { onboarding: true });
        return;
      case "forgot-form":
        await api("/api/auth/forgot", d);
        setPage({ ...page, params: { sent: true } });
        render();
        break;
      case "reset-form":
        adopt(await api("/api/auth/reset", { ...d, token: resetToken }));
        history.replaceState(null, "", "/");
        toast("Mot de passe modifié, vous êtes connecté");
        go("home");
        break;
      case "password-form":
        await api("/api/auth/password", d);
        toast("Mot de passe modifié");
        break;
      case "delete-form":
        await api("/api/auth/delete", d);
        toast("Compte supprimé");
        break;
    }
    closeModal();
  } catch (err) {
    toast(err.message);
  }
});

// ———————————————————————————————————————————————————————————— connexion
function handleDeepLink() {
  // Lien d'une notification : /?tournoi=<id> ouvre le tournoi (après connexion si nécessaire).
  const q = new URLSearchParams(location.search);
  if (/^[A-Za-z0-9]{4,12}$/.test(q.get("ref") ?? "")) {
    try {
      localStorage.setItem("beloteRef", q.get("ref").toUpperCase());
    } catch {}
    history.replaceState(null, "", "/");
  }
  if (q.get("tournoi")) {
    setPage({ name: "tournament", params: { id: q.get("tournoi") } });
    pageStack = [{ name: "tournaments", params: {} }];
    localStorage.setItem("welcomed", "1");
    history.replaceState(null, "", "/");
  }
}
function handleHash() {
  const h = location.hash;
  if (h === "#verified") toast("Adresse e-mail confirmée, merci !");
  if (h === "#verify-failed") toast("Ce lien de confirmation n’est plus valable.");
  if (h.startsWith("#reset=")) {
    resetToken = h.slice(7);
    setPage({ name: "reset", params: {} });
  }
  if (["#verified", "#verify-failed"].includes(h)) history.replaceState(null, "", "/");
}
// Roue : échéance recalculée sur l'horloge du serveur (changer l'heure du téléphone n'y change rien).
function fixWheel(player) {
  const lb = player?.wallet?.loginBonus;
  if (lb && typeof lb.wait === "number") lb.next = Date.now() + lb.wait;
}
// Mises à jour « profil » ou « accueil » : un seul affichage même si plusieurs messages se suivent
// (un message `table` qui arrive juste après affiche aussitôt et annule celui-ci).
let renderRaf = 0;
function scheduleRender() {
  if (renderRaf) return;
  renderRaf = requestAnimationFrame(() => {
    renderRaf = 0;
    render();
  });
}
async function connect() {
  try {
    // Juste après une connexion, le cookie de session peut arriver en retard (web view iOS) : le serveur ne crée alors
    // pas d'invité (401), on réessaie quelques fois au lieu de perdre le compte.
    const session = await fetch("/api/session", { method: "POST", headers: expectAccount ? { "X-Expect-Account": "1" } : {} });
    if (session.status === 401 && expectAccount && sessionTries++ < 6) return void setTimeout(connect, 500);
    dbg(`connect : session ${session.status}`);
    expectAccount = false;
    if (!session.ok) return toast("Accès au profil indisponible. Contactez l’administrateur.");
    if (!shopConfig) fetch("/api/shop/config").then((r) => r.json()).then((c) => (setShopConfig(c), loadApplePrices(), render())).catch(() => {});
    const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?delta=1${sessionToken() ? `&st=${encodeURIComponent(sessionToken())}` : ""}`); // delta : messages table / player / lobby
    setWs(sock);
    ws.onopen = () => {
      dbg("ws ouvert");
      ws.send(JSON.stringify({ id: crypto.randomUUID(), type: "timezone", data: { timeZone: myTz() } }));
      if (retry) toast("Connexion rétablie · partie restaurée");
      retry = 0;
    };
    const onWsMessage = (ev) => {
      // Message d'un ancien canal (celui de l'invité, fermé par le serveur à la connexion) : on l'ignore, il écraserait
      // le compte qu'on vient d'adopter et ramènerait à l'écran d'accueil (il fallait se connecter deux fois).
      if (sock !== ws) return dbg("message d'un ancien canal ignoré");
      perf?.msg(ev.data);
      const msg = JSON.parse(ev.data);
      if (msg.type === "state" || msg.type === "player") dbg(`ws ${msg.type} · compte ${msg.player?.account ? "oui" : "non"}`);
      if (perf && (msg.type === "ack" || msg.type === "error")) perf.ack(msg.id);
      // `state` : état complet (connexion, reconnexion, ancien serveur). `table` / `player` / `lobby` : mises à jour
      // partielles, fusionnées dans `state`.
      if (msg.type === "state" || (msg.type === "table" && state)) {
        const first = !state;
        const prevDeal = state?.table?.game?.deal;
        const ng = msg.table?.game;
        if (ng?.allPassed && prevDeal && ng.deal > prevDeal)
          toast(`Tout le monde a passé · nouvelle donne, ${msg.table.seats[ng.dealer]?.name ?? "le joueur suivant"} distribue`);
        const m = msg.table?.game?.multiplier ?? 1;
        if (m > lastMultiplier) tone([880, 660, 990], 0.1, 0.07);
        lastMultiplier = m;
        if (msg.table?.game?.trick.length > (state?.table?.game?.trick.length ?? 0)) tone([300], 0.05, 0.05);
        const prevTable = state?.table;
        if (msg.type === "state") {
          if (state?.player?.account && !msg.player?.account && expectAccount) return; // état « invité » périmé
          fixWheel(msg.player);
          setState(msg);
        } else {
          state.table = msg.table;
          state.online = msg.online;
        }
        gameEffects(prevTable, msg.table);
        render();
        if (first && pendingInvite && !state.table) joinModal(pendingInvite);
      } else if (msg.type === "player" && state) {
        if (state.player?.account && !msg.player?.account && expectAccount) return;
        fixWheel(msg.player);
        state.player = msg.player;
        scheduleRender();
      } else if (msg.type === "lobby" && state) {
        const { type, ...rest } = msg;
        Object.assign(state, rest);
        scheduleRender();
      }
      if (msg.type === "bonus") showBonus(msg);
      if (msg.type === "tableCall") showCall(msg);
      if (msg.type === "callCancel" && openCall === msg.tableId) {
        openCall = null;
        closeModal();
        toast("La partie a commencé sans vous");
      }
      if (msg.type === "notice") {
        state.player.inbox = [msg.notice, ...(state.player.inbox ?? [])];
        toast(`🔔 ${msg.notice.title}`);
        tone([660, 880], 0.08, 0.05);
        render();
      }
      const wasBidReply = (msg.type === "ack" || msg.type === "error") && clearPendingBid(msg.id);
      if (msg.type === "ack" && pendingAcks[msg.id]) {
        pendingAcks[msg.id](msg);
        delete pendingAcks[msg.id];
      }
      if (["state", "table", "player", "lobby"].includes(msg.type) && state) {
        if (pendingName && state.player.account) {
          cmd("profile", { name: pendingName });
          pendingName = null;
        }
        if (state.player.invites.length > seenInvites) {
          invitePopup(state.player.invites.at(-1));
          tone([660, 990], 0.08, 0.05);
        }
        seenInvites = state.player.invites.length;
        if (state.player.lastResult && !$("#modal").open && !state.table) resultModal({ ...state.player.lastResult, table: state.player.lastResult.table });
        let refPending = null;
        try {
          refPending = localStorage.getItem("beloteRef");
        } catch {}
        if (refPending && state.player.account) {
          try {
            localStorage.removeItem("beloteRef");
          } catch {}
          ask("referral", { code: refPending }, (r) => toast(`Invité par ${r.referrer} !`));
        }

        const r = state.table?.reactions?.at(-1);
        if (r && r.id !== lastReactionSeen) {
          lastReactionSeen = r.id;
          setTimeout(render, 3600);
        }
      }
      if (msg.type === "ack" && msg.invitation)
        rulesModal(msg.invitation.rules, `<p class="muted small">Table « ${e(msg.invitation.name)} »</p>${btn("Accepter et demander une place", "confirmVip", "cta small wide")}`);
      if (msg.type === "error") {
        // Coup refusé : la carte affichée par anticipation revient dans la main aussitôt.
        if (sentCard) {
          sentCard = null;
          playedOnDown = null;
          render();
        }
        shopBuying = false;
        if (msg.code === "shopFunds") {
          shopBuying = false;
          delete pendingAcks[msg.id];
          const it = state.player.shop.items.find((x) => x.price === msg.price) ?? { name: "Cet article", price: msg.price };
          return shopFundsModal(it, msg.missing);
        }
        if (msg.code === "funds") {
          delete pendingAcks[msg.id];
          return fundsTourModal(msg);
        }
        delete pendingAcks[msg.id];
        if (/Solde insuffisant/.test(msg.message)) fundsModal(state.table?.stake ?? 100);
        // Coup envoyé sur un état déjà dépassé : la table vient d'être actualisée, rien à signaler.
        if (wasBidReply || !/Action périmée/.test(msg.message)) toast(msg.message);
      }
    };
    ws.onmessage = perf
      ? (ev) => {
          const t0 = performance.now();
          try {
            onWsMessage(ev);
          } finally {
            perf.done(t0);
          }
        }
      : onWsMessage;
    ws.onclose = (ev) => {
      if (sock !== ws) return; // ancien canal déjà remplacé
      dbg(`ws fermé · code ${ev.code}`);
      if (ev.code === 4001) {
        // Session changée (connexion, déconnexion). Le serveur ferme l'ancien canal AVANT que la réponse de la connexion
        // soit traitée : se reconnecter tout de suite renvoyait l'ancien jeton d'invité, le serveur créait un nouvel invité
        // et son jeton écrasait celui du compte (retour à l'accueil, connexion à refaire).
        dbg("ws 4001 : on attend la fin de la connexion");
        const wait = () => (authBusy > 0 ? setTimeout(wait, 100) : connect());
        return setTimeout(wait, 100);
      }
      toast("Connexion perdue · reconnexion…");
      setTimeout(connect, Math.min(8000, 800 * 2 ** retry++));
    };
  } catch {
    setTimeout(connect, 3000);
  }
}
// Écran de chargement : une astuce de joueur pendant que la partie se prépare.
{
  const sp = document.querySelector("#app .splash p");
  if (sp && location.pathname.replace(/\/$/, "") !== "/admin") {
    const tip = nextTip();
    sp.insertAdjacentHTML("afterend", `<p class="tip-line"><span>💡 Astuce · ${e(tip.category)}</span>${e(tip.text)}</p>`);
  }
}
// Back office : page séparée (/admin), jamais affichée dans l'application des joueurs.
if (location.pathname.replace(/\/$/, "") === "/admin") {
  import("./admin.js").then((m) => m.initAdmin());
} else {
  dbgInit(() => ({
    adresse: location.origin,
    page: page?.name,
    "compte dans l'app": !!state?.player?.account,
    "attente du compte": expectAccount,
    jeton: sessionToken() ? `présent (${sessionToken().length} car.)` : "absent",
    ws: ["connexion", "ouvert", "fermeture", "fermé"][ws?.readyState] ?? "aucun",
  }));
  loadAuthConfig();
  handleHash();
  handleDeepLink();
  connect();
}

