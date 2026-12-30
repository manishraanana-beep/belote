import { randomInt, createHash } from "node:crypto";
export const SUITS = ["S", "H", "D", "C"];
export const RANKS = ["7", "8", "9", "J", "Q", "K", "10", "A"];
export const DEFAULT_RULES = {
  target: 1000,
  turnSeconds: 20,
  reconnectSeconds: 90,
  counterWindowSeconds: 8,
  flyingCounter: true,
  scoring: "added",
  beloteRetained: false,
  beloteCountsContract: true,
  capotValue: 250,
  allPass: "rotate",
};
const normal = ["7", "8", "9", "J", "Q", "K", "10", "A"],
  trump = ["7", "8", "Q", "K", "10", "A", "9", "J"];
const values = { 7: 0, 8: 0, 9: 0, J: 2, Q: 3, K: 4, 10: 10, A: 11 },
  tv = { ...values, 9: 14, J: 20 };
export const team = (s) => s % 2;
export const suit = (c) => c.slice(-1);
export const rank = (c) => c.slice(0, -1);
export const value = (c, t) => (suit(c) === t ? tv : values)[rank(c)];
export const strength = (c, t) =>
  (suit(c) === t ? trump : normal).indexOf(rank(c));
// Carte la plus forte parmi des cartes autorisées : un atout bat toute autre couleur ; à égalité
// de catégorie, l'ordre de force (atout : V 9 A 10 R D 8 7 ; sinon A 10 R D V 9 8 7), puis la valeur.
export function strongestCard(cards, t) {
  const score = (c) => (suit(c) === t ? 100 : 0) + strength(c, t) * 10 + value(c, t) / 100;
  return [...cards].sort((a, b) => score(b) - score(a))[0];
}
export function winner(trick, t) {
  let w = trick[0];
  for (const p of trick.slice(1)) {
    if (
      (suit(p.card) === suit(w.card) &&
        strength(p.card, t) > strength(w.card, t)) ||
      (suit(p.card) === t && suit(w.card) !== t)
    )
      w = p;
  }
  return w.seat;
}
export function legalCards(hand, trick, t, seat) {
  if (!trick.length) return [...hand];
  const led = suit(trick[0].card),
    following = hand.filter((c) => suit(c) === led),
    trumps = hand.filter((c) => suit(c) === t);
  const win = winner(trick, t),
    master = trick.find((p) => p.seat === win).card;
  if (following.length) {
    if (led === t) {
      const higher = following.filter(
        (c) => strength(c, t) > strength(master, t),
      );
      return higher.length ? higher : following;
    }
    return following;
  }
  if (team(win) === team(seat)) return [...hand];
  if (trumps.length) {
    const higher = trumps.filter(
      (c) => suit(master) !== t || strength(c, t) > strength(master, t),
    );
    // Un adversaire a déjà coupé plus haut que tous vos atouts : pas d'obligation de
    // « pisser » (sous-couper), vous jouez la carte de votre choix.
    return higher.length ? higher : [...hand];
  }
  return [...hand];
}
export function newGame(rules = {}, dailySeed = null) {
  const g = {
    rules: { ...DEFAULT_RULES, ...rules },
    scores: [0, 0],
    dealer: 3,
    deal: 0,
    history: [],
    version: 0,
    dailySeed,
  };
  deal(g);
  return g;
}
export function deal(g) {
  const deck = SUITS.flatMap((s) => RANKS.map((r) => r + s));
  for (let i = 31; i > 0; i--) {
    const j = g.dailySeed ? createHash("sha256").update(`${g.dailySeed}:${g.deal}:${i}`).digest().readUInt32BE(0) % (i + 1) : randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const classic = g.rules?.variant === "classique";
  Object.assign(g, {
    // Belote classique : 5 cartes chacun, une carte retournée, le reste distribué après la prise.
    hands: [0, 1, 2, 3].map((i) => (classic ? deck.slice(i * 5, i * 5 + 5) : deck.slice(i * 8, i * 8 + 8))),
    stock: classic ? deck.slice(21) : null,
    turnUp: classic ? deck[20] : null,
    round: 1,
    phase: "bidding",
    turn: (g.dealer + 1) % 4,
    leader: (g.dealer + 1) % 4,
    contract: null,
    passes: 0,
    auction: [],
    multiplier: 1,
    trick: [],
    tricks: [],
    points: [0, 0],
    belote: [0, 0],
    belotePlayed: [],
    counterDeadline: null,
    lastEvent: "Nouvelle donne",
    allPassed: false,
    deal: g.deal + 1,
  });
  if (classic) {
    g.beloteOwner = -1;
    g.version++;
    return;
  }
  g.beloteOwner = g.hands.findIndex((h) =>
    SUITS.some((s) => h.includes("K" + s) && h.includes("Q" + s)),
  );
  g.version++;
}
function fail(message) {
  throw new Error(message);
}
function startPlay(g) {
  g.phase = "playing";
  g.turn = g.leader;
  g.counterDeadline = null;
  g.lastEvent = "À vous de jouer";
}
// Belote classique : le preneur doit faire plus de points que la défense (belote comprise) ;
// sinon il est « dedans » et la défense marque 162. Capot : 250. Chacun marque ses points.
function scoreClassic(g) {
  const taker = team(g.contract.seat),
    def = 1 - taker;
  const capotT = g.tricks.every((t) => team(t.winner) === taker),
    capotD = g.tricks.every((t) => team(t.winner) === def);
  const tot = (i) => g.points[i] + g.belote[i];
  const made = tot(taker) > tot(def);
  const score = [0, 0];
  if (capotT) {
    score[taker] = 250 + g.belote[taker];
    score[def] = g.belote[def];
  } else if (made) {
    score[taker] = tot(taker);
    score[def] = tot(def);
  } else {
    score[def] = (capotD ? 250 : 162) + g.belote[def];
    score[taker] = g.rules.beloteRetained ? g.belote[taker] : 0;
  }
  return { made, capot: capotT, score, points: [...g.points], belote: [...g.belote], contract: { ...g.contract }, multiplier: 1, tricks: structuredClone(g.tricks), deal: g.deal };
}
export function scoreDeal(g) {
  if (g.rules.variant === "classique") return scoreClassic(g);
  const taker = team(g.contract.seat),
    def = 1 - taker,
    capot = g.contract.amount === 250;
  const made = capot
    ? g.tricks.every((t) => team(t.winner) === taker)
    : g.points[taker] + (g.rules.beloteCountsContract ? g.belote[taker] : 0) >=
      g.contract.amount;
  const score = [0, 0],
    base = capot ? g.rules.capotValue : g.contract.amount;
  // Capot réalisé sans l'avoir annoncé : annonce + 250 points (les points des plis ne s'ajoutent pas).
  const unannouncedCapot = !capot && g.tricks.length === 8 && g.tricks.every((t) => team(t.winner) === taker);
  if (made && unannouncedCapot) {
    score[taker] = (g.contract.amount + 250) * g.multiplier + g.belote[taker];
    score[def] = g.belote[def];
  } else if (made) {
    score[taker] =
      (g.rules.scoring === "contract" ? base : g.points[taker] + base) *
        g.multiplier +
      g.belote[taker];
    score[def] = g.points[def] + g.belote[def];
  } else {
    score[def] =
      (g.rules.scoring === "contract" ? base : 162 + base) * g.multiplier +
      g.belote[def];
    score[taker] = g.rules.beloteRetained ? g.belote[taker] : 0;
  }
  return {
    made,
    capot: capot || unannouncedCapot,
    score,
    points: [...g.points],
    belote: [...g.belote],
    contract: { ...g.contract },
    multiplier: g.multiplier,
    tricks: structuredClone(g.tricks),
    deal: g.deal,
  };
}
export function act(g, seat, a, now = Date.now()) {
  if (!Number.isInteger(seat) || seat < 0 || seat > 3) fail("Place invalide");
  if (a.type === "counter") {
    if (
      g.rules.variant === "classique" ||
      g.phase !== "bidding" ||
      !g.contract ||
      team(seat) === team(g.contract.seat) ||
      (!g.rules.flyingCounter && seat !== g.turn)
    )
      fail("Contre interdite");
    (g.auction ??= []).push({ seat, type: "counter", at: now });
    g.multiplier = 2;
    g.phase = "counter";
    g.counterDeadline = now + g.rules.counterWindowSeconds * 1000;
    g.lastEvent = "CONTRÉ !";
  } else if (a.type === "surcounter") {
    if (
      g.phase !== "counter" ||
      now >= g.counterDeadline ||
      team(seat) !== team(g.contract.seat)
    )
      fail("Surcontre interdite");
    (g.auction ??= []).push({ seat, type: "surcounter", at: now });
    g.multiplier = 4;
    startPlay(g);
    g.lastEvent = "SURCONTRÉ !";
  } else if (g.rules.variant === "classique" && (a.type === "take" || (a.type === "pass" && g.phase === "bidding"))) {
    if (g.phase !== "bidding" || seat !== g.turn) fail("Ce n’est pas votre tour");
    const up = suit(g.turnUp);
    if (a.type === "take") {
      const s = g.round === 1 ? up : a.suit;
      if (!SUITS.includes(s) || (g.round === 2 && s === up)) fail("Couleur invalide");
      g.auction.push({ seat, type: "bid", amount: 0, suit: s, at: now });
      g.contract = { seat, amount: 0, suit: s };
      // Le preneur reçoit la carte retournée et 2 cartes, les autres 3 cartes.
      g.hands[seat].push(g.turnUp);
      for (let k = 1; k <= 4; k++) {
        const p = (g.dealer + k) % 4;
        g.hands[p].push(...g.stock.splice(0, p === seat ? 2 : 3));
      }
      g.turnUp = null;
      g.stock = null;
      g.beloteOwner = g.hands.findIndex((h) => h.includes("K" + s) && h.includes("Q" + s));
      g.lastEvent = `${g.round === 1 ? "Je prends" : "Je prends à " + s}`;
      startPlay(g);
    } else {
      g.auction.push({ seat, type: "pass", at: now });
      g.passes++;
      g.turn = (g.turn + 1) % 4;
      if (g.passes === 4 && g.round === 1) {
        g.round = 2;
        g.passes = 0;
        g.lastEvent = "Deuxième tour : choisissez une autre couleur";
      } else if (g.passes === 4) {
        g.dealer = (g.dealer + 1) % 4;
        deal(g);
        g.allPassed = true;
        g.lastEvent = "Tout le monde a passé · nouvelle donne";
      }
    }
  } else if (a.type === "pass" || a.type === "bid") {
    if (g.phase !== "bidding" || seat !== g.turn)
      fail("Ce n’est pas votre tour d’enchérir");
    if (a.type === "bid") {
      if (
        !SUITS.includes(a.suit) ||
        ![80, 90, 100, 110, 120, 130, 140, 150, 160, 250].includes(a.amount) ||
        (g.contract && a.amount <= g.contract.amount)
      )
        fail("Enchère invalide");
      (g.auction ??= []).push({
        seat,
        type: "bid",
        amount: a.amount,
        suit: a.suit,
        at: now,
      });
      g.contract = { seat, amount: a.amount, suit: a.suit };
      g.passes = 0;
      g.lastEvent = `Contrat ${a.amount === 250 ? "capot" : a.amount}`;
    } else {
      (g.auction ??= []).push({ seat, type: "pass", at: now });
      g.passes++;
    }
    g.turn = (g.turn + 1) % 4;
    if (g.contract && g.passes === 3) startPlay(g);
    else if (!g.contract && g.passes === 4) {
      // Tout le monde a passé : on redistribue, le donneur suivant prend la main.
      if (g.rules.allPass === "rotate") g.dealer = (g.dealer + 1) % 4;
      deal(g);
      g.allPassed = true;
      g.lastEvent = "Tout le monde a passé · nouvelle donne";
    }
  } else if (a.type === "play") {
    if (g.phase !== "playing" || seat !== g.turn)
      fail("Ce n’est pas votre tour");
    if (
      !legalCards(g.hands[seat], g.trick, g.contract.suit, seat).includes(
        a.card,
      )
    )
      fail("Carte interdite");
    g.hands[seat].splice(g.hands[seat].indexOf(a.card), 1);
    g.trick.push({ seat, card: a.card });
    if (suit(a.card) === g.contract.suit && ["K", "Q"].includes(rank(a.card))) {
      const other = (rank(a.card) === "K" ? "Q" : "K") + g.contract.suit;
      if (
        g.hands[seat].includes(other) ||
        g.belotePlayed.some((p) => p.seat === seat && p.card === other)
      ) {
        g.belotePlayed.push({ seat, card: a.card });
        g.lastEvent =
          g.belotePlayed.filter((p) => p.seat === seat).length === 2
            ? "Rebelote !"
            : "Belote !";
        if (g.belotePlayed.filter((p) => p.seat === seat).length === 2)
          g.belote[team(seat)] = 20;
      }
    }
    if (g.trick.length === 4) {
      const w = winner(g.trick, g.contract.suit),
        p =
          g.trick.reduce((sum, c) => sum + value(c.card, g.contract.suit), 0) +
          (g.tricks.length === 7 ? 10 : 0);
      g.points[team(w)] += p;
      g.tricks.push({ cards: [...g.trick], winner: w, points: p });
      g.trick = [];
      g.turn = w;
      if (g.tricks.length === 8) {
        const result = scoreDeal(g);
        g.history.push(result);
        g.scores = g.scores.map((s, i) => s + result.score[i]);
        g.phase =
          g.dailySeed || (Math.max(...g.scores) >= g.rules.target && g.scores[0] !== g.scores[1])
            ? "finished"
            : "summary";
        g.lastEvent = result.made ? "Contrat réussi" : "Contrat chuté";
      }
    } else g.turn = (g.turn + 1) % 4;
  } else fail("Action inconnue");
  g.version++;
  return g;
}
export function expireCounter(g, now = Date.now()) {
  if (g.phase === "counter" && now >= g.counterDeadline) {
    startPlay(g);
    g.version++;
    return true;
  }
  return false;
}
export function nextDeal(g) {
  if (g.phase !== "summary") fail("Donne encore en cours");
  g.dealer = (g.dealer + 1) % 4;
  deal(g);
}
export function view(g, seat) {
  const { hands, beloteOwner, belotePlayed, stock, dailySeed, ...publicState } = g;
  return {
    ...structuredClone(publicState),
    // Belote / rebelote déjà jouées (cartes visibles de tous) : sert aux annonces.
    beloteCalls: belotePlayed.map((p) => ({ ...p })),
    hand:
      Number.isInteger(seat) && seat >= 0 && seat < 4 ? [...hands[seat]] : [],
    handCounts: hands.map((h) => h.length),
    legal:
      g.phase === "playing" && seat === g.turn
        ? legalCards(hands[seat], g.trick, g.contract.suit, seat)
        : [],
  };
}
// Robots : ils reçoivent exactement la même observation qu'un joueur humain (leur main et ce qui
// est public), jamais les cartes cachées. Stratégie de joueurs de contrée : annonces fondées sur
// Valet/9 d'atout et la longueur, soutien du partenaire (+10 avec le Valet ou 3 atouts, +10 par As
// extérieur), contre raisonné, jeu de la carte (faire tomber les atouts, protéger ses As, charger
// le pli du partenaire maître, ne pas couper son partenaire, ne pas donner de points).
const AMOUNTS = [80, 90, 100, 110, 120, 130, 140, 150, 160];
const roundBid = (n) => AMOUNTS.filter((a) => a <= n).at(-1) ?? null;
function handFor(hand, s) {
  const tr = hand.filter((c) => suit(c) === s);
  const has = (r) => tr.includes(r + s);
  const sideAces = hand.filter((c) => suit(c) !== s && rank(c) === "A").length;
  const sideTens = hand.filter((c) => suit(c) !== s && rank(c) === "10" && hand.includes("A" + suit(c))).length;
  return { n: tr.length, J: has("J"), nine: has("9"), A: has("A"), ten: has("10"), sideAces, sideTens, belote: has("K") && has("Q") };
}
// Valeur d'annonce estimée d'une main pour un atout donné (null : ne pas prendre).
function ownBid(hand, s) {
  const h = handFor(hand, s);
  let base = null;
  if (h.J && h.nine && h.n >= 3) base = 80 + (h.n - 3) * 10; // Valet + 9 : excellente base
  else if (h.J && h.A && h.n >= 3) base = 80 + Math.max(0, h.n - 4) * 10; // Valet + As, prudence sans le 9
  else if (h.J && h.n >= 4) base = 80 + (h.n - 4) * 10;
  else if (h.nine && h.A && h.n >= 4) base = 80; // sans le Valet, il faut de la longueur
  if (base === null) return null;
  base += h.sideAces * 10 + h.sideTens * 5 + (h.belote ? 10 : 0);
  return Math.min(160, base);
}
// Système d'annonces de la maison (ouvertures) :
// 100 = maître à l'atout (Valet + 9), demande les As extérieurs ;
// 90 = cherche le Valet ou le 9 d'atout (il en a un des deux) ;
// 80 = deux As.
function opening(hand) {
  const aces = hand.filter((c) => rank(c) === "A").length;
  const pick = (test) => SUITS.map((s) => ({ s, h: handFor(hand, s) })).filter((x) => test(x.h)).sort((a, b) => b.h.n - a.h.n)[0];
  const top = pick((h) => h.J && h.nine && (h.n >= 4 || (h.n >= 3 && h.A)));
  if (top) return { amount: 100, suit: top.s };
  const seek = pick((h) => h.J !== h.nine && h.n >= 3 && (h.n >= 4 || h.A));
  if (seek) return { amount: 90, suit: seek.s };
  if (aces >= 2) {
    // Couleur la plus longue (puis la plus garnie) pour l'annonce des deux As.
    const best = SUITS.map((s) => ({ s, h: handFor(hand, s) })).sort((a, b) => b.h.n - a.h.n || +b.h.J - +a.h.J || +b.h.nine - +a.h.nine)[0];
    return { amount: 80, suit: best.s };
  }
  return null;
}
// Réponse au partenaire qui vient d'ouvrir, selon le système.
function response(hand, open) {
  const h = handFor(hand, open.suit);
  if (open.amount === 90) {
    // +10 avec la pièce recherchée (Valet ou 9) ou avec 3 atouts (pas les deux), +10 de plus avec un As.
    let plus = h.J || h.nine || h.n >= 3 ? 10 : 0;
    if (plus && hand.some((c) => rank(c) === "A")) plus += 10;
    return plus;
  }
  if (open.amount === 100) return Math.min(3, h.sideAces) * 10; // +10 par As extérieur
  if (open.amount === 80) return h.n >= 3 ? 10 : 0; // trois atouts
  return 0;
}
// Points de la défense contre un contrat (cahier de stratégie, section 4) : on ne compte que ce que
// l'on voit dans sa main. Atouts maîtres de haut en bas (V, 9, A, 10), As hors atout au 1er tour,
// 10 derrière son As (moitié : il dépend de la coupe), et chaque pli gagné ramasse aussi d'autres cartes.
function defensePoints(hand, t) {
  const tr = hand.filter((c) => suit(c) === t);
  let sure = 0;
  for (const r of ["J", "9", "A", "10"]) {
    if (!tr.includes(r + t)) break;
    sure += value(r + t, t);
  }
  // Atouts non maîtres : demi-valeur (ils tombent sous le Valet ou le 9 du preneur).
  const loose = tr.filter((c) => value(c, t) > 0).reduce((n, c) => n + value(c, t), 0) - sure;
  let side = 0;
  for (const x of SUITS) {
    if (x === t) continue;
    if (hand.includes("A" + x)) side += 11 + (hand.includes("10" + x) ? 5 : 0);
  }
  // Contre « tentant » : avec un seul petit atout, les points hors atout seront coupés.
  if (tr.length <= 1 && !sure) side *= 0.4;
  const plis = (sure ? 1 + tr.length / 4 : 0) + side / 11; // plis probables de la défense
  return Math.round(sure + loose / 2 + side + plis * 6);
}
// Décision de contre : les points de défense dépassent le seuil de chute (163 − contrat) avec une marge.
function shouldCounter(hand, c) {
  const need = 163 - c.amount;
  return defensePoints(hand, c.suit) >= need + COUNTER_MARGIN;
}
const COUNTER_MARGIN = 20;
// Evaluer la menace de fin de partie avec les scores publics et le mode de comptage réel.
// Un contrat réussi n'est pas forcément une victoire si notre équipe reste devant.
function endgameThreat(v, me, c) {
  if (!Array.isArray(v.scores) || v.scores.length !== 2 || !v.scores.every(Number.isFinite)) return { likely: false, certain: false, counterHelps: false };
  const target = v.rules?.target ?? DEFAULT_RULES.target;
  const ours = v.scores[team(me)], theirs = v.scores[1-team(me)];
  const contractOnly = v.rules?.scoring === "contract";
  const capot = c.amount === 250, base = capot ? (v.rules?.capotValue ?? DEFAULT_RULES.capotValue) : c.amount;
  // Pour un contrat normal on teste un contrat juste réussi puis une donne réussie ordinaire (100 points).
  // La belote n'est pas supposée connue ; ces scénarios sont des estimations, pas des cartes cachées.
  const minPoints = capot ? 162 : Math.min(162, c.amount);
  const typical = capot ? 162 : Math.max(minPoints, 100);
  const enemyWins = (points, reserve = 0) => {
    const enemyGain = contractOnly ? base : base + points;
    const ourGain = (capot ? 0 : 162-points) + reserve;
    return theirs + enemyGain >= target && theirs + enemyGain > ours + ourGain;
  };
  // Une chute non contrée rapporte déjà base (+162 en comptage ajouté) ; doubler n'est utile
  // en urgence que si elle ne suffit pas encore à gagner la partie.
  const fallenGain = contractOnly ? base : 162 + base;
  const winsOnFall = ours + fallenGain >= target && ours + fallenGain > theirs;
  return { likely: enemyWins(typical), certain: enemyWins(minPoints, 20), counterHelps: !winsOnFall };
}
// Surcontre (section 5) : seulement pour le preneur, avec Valet + 9 d'atout et une main qui vaut
// nettement plus que le contrat ; jamais s'il risque de perdre la partie sur une chute, sauf main énorme.
export function botSurcounter(v, me) {
  const c = v.contract;
  if (!c || c.seat !== me || v.phase !== "counter") return null;
  const h = handFor(v.hand, c.suit);
  const own = ownBid(v.hand, c.suit) ?? 0;
  if (!(h.J && h.nine) || own < c.amount + 20) return null;
  const target = v.rules?.target ?? 1000;
  const oppScore = v.scores?.[1 - team(me)] ?? 0;
  const loss = (160 + (v.rules?.scoring === "contract" ? 0 : c.amount)) * 4; // ce que la défense marque sur une chute
  if (oppScore + loss >= target && own < c.amount + 40) return null;
  return { type: "surcounter" };
}
function bidAlreadyWins(v, me, c) {
  if(!v.scores || !v.rules?.target || c.amount===250)return false;
  const us=team(me), them=1-us;
  const base=c.amount, minPoints=Math.min(162,base);
  const ours=v.scores[us]+base+(v.rules.scoring==="contract"?0:minPoints);
  const theirs=v.scores[them]+162-minPoints+20; // marge pour une belote adverse
  return ours>=v.rules.target&&ours>theirs;
}
function botBid(v, me) {
  const partner = (me + 2) % 4,
    c = v.contract,
    auction = v.auction ?? [];
  const mine = SUITS.map((s) => ({ s, amount: ownBid(v.hand, s) })).filter((x) => x.amount).sort((a, b) => b.amount - a.amount)[0];
  if (!c) {
    const o = opening(v.hand);
    return o ? { type: "bid", ...o } : { type: "pass" };
  }
  if (c.seat === partner) {
    // Une seule réponse, à l'ouverture du partenaire (sa première annonce).
    const partnerBids = auction.filter((x) => x.type === "bid" && x.seat === partner).length;
    const iBid = auction.some((x) => x.type === "bid" && x.seat === me);
    if (partnerBids > 1 || iBid) return { type: "pass" };
    // Annonce « collée » juste au-dessus de l'adversaire (80 → 90, 90 → 100…) : le partenaire
    // cherche le Valet ou le 9, comme une ouverture à 90. Un saut (80 → 100) garde son sens : maître.
    const bids = auction.filter((x) => x.type === "bid");
    const at = bids.findIndex((x) => x.seat === partner);
    const before = at > 0 ? bids[at - 1] : null;
    const glued = before && team(before.seat) !== team(me) && c.amount === before.amount + 10;
    const plus = response(v.hand, glued ? { ...c, amount: 90 } : c);
    const target = c.amount + plus;
    // Si le contrat actuel suffit à finir la partie, inutile d'en augmenter le risque.
    if(bidAlreadyWins(v,me,c))return {type:"pass"};
    if (plus && target <= 160) return { type: "bid", amount: target, suit: c.suit };
    return { type: "pass" };
  }
  if (team(c.seat) === team(me)) return { type: "pass" }; // notre propre contrat
  // Contrat adverse : 80, 90 et 100 gardent le sens du système (le partenaire répond selon le système).
  const o = opening(v.hand);
  if (o && o.amount > c.amount && o.suit !== c.suit) return { type: "bid", ...o };
  // Fin de partie : ne pas laisser un contrat adverse vraisemblablement gagnant
  // si une surenchère raisonnable permet encore de jouer pour notre équipe.
  const danger = endgameThreat(v, me, c);
  if (danger.likely && c.amount < 160) {
    const next = c.amount + 10;
    const candidates = SUITS.map(s => ({ s, amount: ownBid(v.hand,s) ?? 0, h: handFor(v.hand,s) }))
      // Eviter de surenchérir dans la couleur adverse, sauf véritable maîtrise de l'atout.
      .filter(x => x.s !== c.suit || (x.h.J && x.h.nine && x.h.n >= 4))
      .filter(x => x.amount >= next ||
        // En danger, accepter au plus dix points de risque supplémentaire avec une base solide.
        (x.amount >= next - 10 && x.h.n >= 4 && (x.h.J || x.h.nine) && (x.h.A || x.h.sideAces > 0 || x.h.nine && x.h.J)))
      .sort((a,b) => b.amount-a.amount || b.h.n-a.h.n);
    if (candidates.length) return { type: "bid", amount: next, suit: candidates[0].s };
  }
  // Au-delà de 100 : surenchérir seulement avec une vraie main, sinon envisager le contre.
  if (c.amount >= 100 && mine && mine.amount >= c.amount + 10) {
    const amount = roundBid(Math.min(mine.amount, c.amount + 20));
    if (amount && amount > c.amount) return { type: "bid", amount, suit: mine.s };
  }
  let counter = c.amount <= 160 && shouldCounter(v.hand, c);
  if(counter && v.scores && v.rules?.target){
    const us=team(me), them=1-us;
    const gain=(v.rules.scoring==="contract"?c.amount:c.amount+Math.max(c.amount,100));
    const ordinary=v.scores[them]+gain;
    const doubled=v.scores[them]+gain*2;
    const other=v.scores[us]+Math.max(0,162-Math.max(c.amount,100));
    // Ne pas faire cadeau de la partie par un contre marginal.
    if(!(ordinary>=v.rules.target&&ordinary>other)&&doubled>=v.rules.target&&doubled>other&&
       defensePoints(v.hand,c.suit)<163-c.amount+35)counter=false;
  }
  // Si réussir ce contrat donne déjà la victoire à l'adversaire et qu'une chute simple
  // ne suffit pas à notre équipe, on peut contrer avec une défense crédible mais moins confortable.
  // Ne jamais contrer au hasard : le Valet/9 d'atout ou plusieurs plis probables restent nécessaires.
  const h = handFor(v.hand,c.suit);
  const defense = defensePoints(v.hand,c.suit);
  const urgentCounter = danger.certain && danger.counterHelps && c.amount <= 160 &&
    defense >= Math.max(28, 163-c.amount) &&
    (h.J || h.nine || h.n >= 3 || h.sideAces >= 2);
  // Le Valet d'atout garantit au moins un pli à la défense : il bloque un capot annoncé.
  const blockCapot = c.amount === 250 && danger.certain && h.J;
  if ((counter || urgentCounter || blockCapot) && !auction.some(a => a.type === "counter")) return { type: "counter" };
  return { type: "pass" };
}
function botPlay(v, me) {
  const t = v.contract.suit, legal = v.legal, trick = v.trick, partner = (me + 2) % 4;
  if (legal.length === 1) return legal[0];
  const history = [...(v.tricks ?? []).map(x => x.cards), trick];
  const played = new Set(history.flatMap(cards => cards.map(p => p.card)));
  const outside = SUITS.flatMap(s => RANKS.map(r => r + s)).filter(c => !played.has(c) && !v.hand.includes(c));
  const opponents = [(me + 1) % 4, (me + 3) % 4];
  const takers = team(v.contract.seat) === team(me);
  // Un capot annoncé se joue pli par pli jusqu'à la première levée de la défense.
  const capotLive = v.contract.amount === 250 && (v.tricks ?? []).every(x => team(x.winner) === team(v.contract.seat));
  const voids = Array.from({ length: 4 }, () => new Set());
  const maxTrump = [7, 7, 7, 7];
  // Public information only: failure to follow, and failure to make an obligatory overtrump.
  for (const cards of history) {
    if (!cards.length) continue;
    const led = suit(cards[0].card);
    for (let i = 1; i < cards.length; i++) {
      const { seat, card } = cards[i], s = suit(card);
      if (s !== led) voids[seat].add(led);
      const previous = cards.slice(0, i);
      const w = winner(previous, t);
      const wc = previous.find(p => p.seat === w).card;
      if (led === t && s === t && strength(card,t) <= strength(wc,t))
        maxTrump[seat] = Math.min(maxTrump[seat], strength(wc,t));
      if (led !== t && s !== led && team(seat) !== team(w)) {
        if (suit(wc) !== t && s !== t) voids[seat].add(t);
        else if (suit(wc) === t && (s !== t || strength(card,t) <= strength(wc,t)))
          maxTrump[seat] = Math.min(maxTrump[seat],strength(wc,t));
      }
    }
  }
  const possible = Array.from({length: 4}, (_,seat) => outside.filter(c => seat !== me && !voids[seat].has(suit(c)) && (suit(c) !== t || strength(c,t) <= maxTrump[seat])));
  const canHaveTrump = seat => possible[seat].some(c => suit(c) === t);
  const oppsHaveTrump = opponents.some(canHaveTrump);
  const master = c => !outside.some(x => suit(x) === suit(c) && strength(x,t) > strength(c,t));
  const cheap = c => value(c,t) + strength(c,t)*0.1 + (suit(c) === t ? 30 : 0);
  const byCheap = [...legal].sort((a,b) => cheap(a)-cheap(b));
  const lowCost = c => cheap(c) + (suit(c) !== t && master(c) && value(c,t) >= 10 ? 24 : 0);
  // Estimate threat from yet-unplayed opponents with public remaining card counts and known voids.
  // No access to hidden hands; this is a deliberately conservative probability, not a prediction.
  const nCards = seat => v.handCounts?.[seat] ?? Math.max(1,8-(v.tricks?.length ?? 0));
  const none = (pool, count, draw) => {
    if (!count || !draw || !pool) return 1;
    draw = Math.min(pool,draw);
    if (pool-count < draw) return 0;
    let p=1;
    for(let k=0;k<draw;k++) p *= (pool-count-k)/(pool-k);
    return p;
  };
  const riskOf = (cards, winCard) => {
    const led = suit(cards[0].card), ws = suit(winCard);
    let safe = 1;
    const already = new Set(cards.map(p => p.seat));
    for (const seat of opponents) {
      if (already.has(seat)) continue;
      const pool=possible[seat], n=pool.length, draw=nCards(seat);
      if (!n) continue;
      const higher=pool.filter(c => suit(c)===ws && strength(c,t)>strength(winCard,t)).length;
      const trump=pool.filter(c=>suit(c)===t).length;
      const follow=pool.filter(c=>suit(c)===led).length;
      let p;
      if(ws===t) {
        const high=1-none(n,higher,draw);
        // If led side suit, cannot cut when able to follow.
        p=led===t ? high : high*none(n,follow,draw);
      } else {
        const high=1-none(n,higher,draw);
        const cut=none(n,follow,draw)*(1-none(n,trump,draw));
        p=Math.min(1,high+cut);
      }
      safe*=1-p;
    }
    return 1-safe;
  };
  // Indirect calls are weak hints, only from a small discard, never a certain hidden As.
  const SISTER = { S:"C", C:"S", H:"D", D:"H" };
  const calledBy=seat=>{
    const out=new Set();
    for(const cards of history) {
      if(!cards.length) continue;
      const lead=suit(cards[0].card);
      for(const p of cards) if(p.seat===seat && suit(p.card)!==lead && suit(p.card)!==t && SISTER[suit(p.card)]!==t && value(p.card,t)<10)
        out.add(SISTER[suit(p.card)]);
    }
    return out;
  };
  const signal=()=>{
    const lead=trick[0] && suit(trick[0].card);
    if(!lead || legal.some(c=>suit(c)===lead)) return null;
    for(const x of SUITS) {
      const sis=SISTER[x];
      if(x===t || sis===t || !v.hand.includes("A"+x)) continue;
      const small=legal.filter(c=>suit(c)===sis && value(c,t)<10 && !master(c)).sort((a,b)=>cheap(a)-cheap(b));
      if(small.length) return small[0];
    }
    return null;
  };
  if(!trick.length) {
    const myTrumps=legal.filter(c=>suit(c)===t);
    const masters=myTrumps.filter(master).sort((a,b)=>strength(b,t)-strength(a,t));
    if(capotLive && takers && oppsHaveTrump && masters.length) return masters[0];
    if(takers && me!==v.contract.seat && v.contract.amount>=90 && v.tricks.length<=1 && myTrumps.length && oppsHaveTrump)
      return masters[0] ?? [...myTrumps].sort((a,b)=>strength(a,t)-strength(b,t))[0];
    if(takers && me===v.contract.seat && oppsHaveTrump && masters.length) return masters[0];
    const side=byCheap.filter(c=>suit(c)!==t);
    const cutRisk=c=>opponents.some(s=>voids[s].has(suit(c))&&canHaveTrump(s));
    const sideMasters=side.filter(c=>master(c)&&value(c,t)>=10&&!cutRisk(c) && (!oppsHaveTrump || [...played].filter(x=>suit(x)===suit(c)).length<=3)).sort((a,b)=>value(b,t)-value(a,t));
    if(sideMasters.length) return sideMasters[0];
    const calls=calledBy(partner);
    const toCall=side.filter(c=>calls.has(suit(c))&&!played.has("A"+suit(c))&&!v.hand.includes("A"+suit(c))&&!cutRisk(c));
    if(toCall.length) return toCall[0];
    const toCut=side.filter(c=>value(c,t)<10&&voids[partner].has(suit(c))&&canHaveTrump(partner)&&!cutRisk(c));
    if(toCut.length) return toCut[0];
    const safeSide=side.filter(c=>!cutRisk(c)||value(c,t)<10);
    return safeSide[0] ?? [...side].sort((a,b)=>lowCost(a)-lowCost(b))[0] ?? byCheap[0];
  }
  const w=winner(trick,t), winCard=trick.find(p=>p.seat===w).card;
  const last=trick.length===3, led=suit(trick[0].card);
  const beats=c=>winner([...trick,{seat:me,card:c}],t)===me;
  const riskAfter=c=>riskOf([...trick,{seat:me,card:c}],c);
  const winners=legal.filter(beats).sort((a,b)=>cheap(a)-cheap(b));
  const discard=pool=>[...pool].sort((a,b)=>lowCost(a)-lowCost(b))[0];
  // Pour un capot encore possible, chaque pli compte, même à zéro point.
  // Monter sur un petit atout du partenaire si le 9/Valet protège mieux le pli ;
  // ne pas gaspiller un maître si le pli est déjà assuré. Même logique en défense
  // pour saisir la première occasion de faire chuter le capot.
  if(capotLive && winners.length) {
    const best = [...winners].sort((a,b)=>riskAfter(a)-riskAfter(b)||cheap(a)-cheap(b))[0];
    if(team(w)!==team(me)) return best;
    const currentRisk = riskOf([...trick,{seat:me,card:legal[0]}],winCard);
    if(!last && riskAfter(best) + 0.001 < currentRisk) return best;
  }
  if(team(w)===team(me)) {
    const risk=riskOf([...trick,{seat:me,card:legal[0]}],winCard);
    // If a higher non-trump can secure a genuinely endangered teammate's trick, cover it.
    // Do not cut a teammate solely to steal the lead; if trump is led, respect mandatory overtrumping.
    const cover=winners.filter(c=>suit(c)!==t && riskAfter(c)+0.28<risk).sort((a,b)=>riskAfter(a)-riskAfter(b)||cheap(a)-cheap(b));
    if(!last && cover.length && risk>0.35) return cover[0];
    if(led===t) {
      const tr=legal.filter(c=>suit(c)===t);
      if(tr.length) return tr.sort((a,b)=>strength(a,t)-strength(b,t))[0];
    }
    const nonTrump=legal.filter(c=>suit(c)!==t);
    const pool=nonTrump.length?nonTrump:legal;
    const call=signal();
    if(last || risk<=0.43) {
      // Load non-master points, but keep independent winners (especially an ace with its ten).
      const load=c=>{
        if(suit(c)===led) return value(c,t) - (master(c)&&beats(c)?23:0);
        if(suit(c)===t) return value(c,t)-35;
        if(rank(c)==="A") return opponents.some(s=>voids[s].has(suit(c))&&canHaveTrump(s)) && v.hand.includes("10"+suit(c)) ? 14 : -45;
        if(master(c)) return value(c,t)-25;
        if(rank(c)==="10") return v.hand.includes("A"+suit(c)) ? 3 : 20;
        return value(c,t);
      };
      const best=[...pool].sort((a,b)=>load(b)-load(a)||lowCost(a)-lowCost(b))[0];
      return call && load(best)<10 ? call : best;
    }
    return call ?? discard(pool);
  }
  if(winners.length) {
    if(last) return winners[0];
    const points=trick.reduce((sum,p)=>sum+value(p.card,t),0);
    const min=winners[0];
    const sorted=[...winners].sort((a,b)=>riskAfter(a)-riskAfter(b)||cheap(a)-cheap(b));
    const sure=winners.filter(c=>master(c)&&riskAfter(c)<=.30);
    if(sure.length && (points>=10 || suit(sure[0])!==t)) return sure[0];
    if(points>=10 || suit(min)!==t) {
      const best=sorted[0];
      if(riskAfter(min)-riskAfter(best)>.18 && (trick.length===2 || points>=15)) return best;
      return min;
    }
  }
  return signal() ?? discard(legal);
}
// Recherche par simulation de donnes compatibles avec les seules informations publiques.
// Toutes les cartes non vues sont redistribuées, jamais lues dans l'état privé du serveur.
const BOT_DECK = SUITS.flatMap(s => RANKS.map(r => r+s));
function botWorlds(v, me, count) {
  if (!Array.isArray(v.handCounts) || v.handCounts.length !== 4 ||
      !Array.isArray(v.tricks) || !Array.isArray(v.trick) ||
      !v.rules || !v.points || !v.scores ||
      v.handCounts[me] !== v.hand.length) return [];
  const history = [...v.tricks.map(x=>x.cards), v.trick];
  const seen = [...v.hand, ...history.flatMap(cards=>cards.map(p=>p.card))];
  if (new Set(seen).size !== seen.length || seen.some(c=>!BOT_DECK.includes(c))) return [];
  const unknown = BOT_DECK.filter(c=>!seen.includes(c));
  if (unknown.length !== v.handCounts.reduce((n,x,i)=>n+(i===me?0:x),0)) return [];
  const t=v.contract.suit;
  const seats=[0,1,2,3].filter(s=>s!==me);
  const mask=unknown.map(c=>seats.filter(s=>{
    if (!v.handCounts[s]) return false;
    // Une annonce de belote publique révèle la possession du roi/de la dame correspondant.
    const other = (rank(c)==="K" ? "Q" : "K")+t;
    if(suit(c)===t && ["K","Q"].includes(rank(c))) {
      const call=v.beloteCalls?.find(p=>p.card===other);
      if(call && call.seat!==s) return false;
    }
    // Une carte encore en main était aussi présente lors de chaque pli précédent.
    // Vérifier que la carte effectivement jouée serait restée autorisée avec elle.
    return history.every(cards=>{
      const i=cards.findIndex(p=>p.seat===s);
      if(i<1) return true;
      return legalCards([cards[i].card,c],cards.slice(0,i),t,s).includes(cards[i].card);
    });
  }));
  if(mask.some(m=>!m.length)) return [];
  // Graine reproductible exclusivement issue de l'observation publique. Aucun usage de dailySeed.
  let seed=2166136261;
  for(const ch of JSON.stringify([v.hand,history,v.contract,v.handCounts])) seed=Math.imul(seed^ch.charCodeAt(0),16777619);
  const rnd=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
  const worlds=[];
  for(let n=0;n<count;n++){
    const rem=[...v.handCounts]; rem[me]=0;
    const hands=Array.from({length:4},()=>[]);hands[me]=[...v.hand];
    const order=unknown.map((_,i)=>({i,r:rnd()})).sort((a,b)=>mask[a.i].length-mask[b.i].length||a.r-b.r);
    let budget=350;
    const assign=k=>{
      if(k===order.length) return true;
      if(--budget<0) return false;
      const i=order[k].i;
      const choices=mask[i].filter(s=>rem[s]>0).map(s=>({s,r:Math.pow(rnd(),1/rem[s])})).sort((a,b)=>b.r-a.r);
      for(const {s} of choices){
        rem[s]--;hands[s].push(unknown[i]);
        // Vérification de capacité, évite les impasses coûteuses.
        let feasible=true;
        for(const q of seats) if(rem[q]>0){
          let avail=0;for(let j=k+1;j<order.length;j++) if(mask[order[j].i].includes(q)) avail++;
          if(avail<rem[q]){feasible=false;break;}
        }
        if(feasible&&assign(k+1))return true;
        hands[s].pop();rem[s]++;
      }
      return false;
    };
    if(assign(0))worlds.push(hands);
  }
  return worlds;
}
// Politique de simulation légère. Pour chaque siège, seules sa main et les cartes
// déjà jouées sont utilisées pour estimer ses choix ; pas de vision double-mort.
function rolloutCard(hand,trick,t,seat,takers,remaining,capotLive){
  const legal=legalCards(hand,trick,t,seat);
  if(legal.length===1)return legal[0];
  const isT=c=>suit(c)===t, st=c=>strength(c,t);
  const master=c=>!remaining.some(x=>suit(x)===suit(c)&&st(x)>st(c)&&!hand.includes(x)&&!trick.some(p=>p.card===x));
  const cost=c=>value(c,t)+(isT(c)?26:0)+(master(c)?14:0)+st(c)*.15;
  const low=cards=>cards.reduce((a,b)=>cost(b)<cost(a)?b:a);
  const high=(cards,fn)=>cards.reduce((a,b)=>fn(b)>fn(a)?b:a);
  if(!trick.length){
    const tr=legal.filter(isT), side=legal.filter(c=>!isT(c));
    const outsideTrump=remaining.some(c=>isT(c)&&!hand.includes(c));
    const mt=tr.filter(master);
    if(takers&&outsideTrump&&mt.length)return high(mt,st);
    const aces=side.filter(c=>master(c)&&value(c,t)>=10);
    if(aces.length)return high(aces,c=>value(c,t));
    if(takers&&outsideTrump&&tr.length>=3)return low(tr);
    return low(side.length?side:legal);
  }
  const w=winner(trick,t), wc=trick.find(p=>p.seat===w).card, last=trick.length===3;
  const wins=legal.filter(c=>winner([...trick,{seat,card:c}],t)===seat);
  if(team(w)===team(seat)){
    if(!last&&wins.length&&(capotLive||!master(wc))){
      const protect=wins.filter(c=>master(c)&&(!isT(c)||suit(trick[0].card)===t||capotLive));
      if(protect.length&&!master(wc))return low(protect);
    }
    if(suit(trick[0].card)===t&&legal.some(isT))return low(legal.filter(isT));
    if(last||master(wc)){
      return high(legal,c=>value(c,t)-(isT(c)?35:0)-(master(c)?24:0)-(rank(c)==="A"?15:0));
    }
    return low(legal);
  }
  if(wins.length){
    if(last)return low(wins);
    const sure=wins.filter(master);
    if(sure.length)return low(sure);
    if(capotLive||trick.reduce((n,p)=>n+value(p.card,t),0)>=12)return high(wins,c=>st(c)+(isT(c)?8:0));
    return low(wins);
  }
  return low(legal);
}
function botOutcome(v,me,world,first){
  const t=v.contract.suit, taker=team(v.contract.seat);
  const hands=world.map(h=>[...h]);
  let trick=v.trick.map(p=>({...p})), turn=me, card=first;
  const tricks=v.tricks.slice(), points=[...v.points], belote=[...v.belote];
  const calls=(v.beloteCalls??[]).slice();
  let remaining=hands.flat();
  let capotLive=v.contract.amount===250&&tricks.every(x=>team(x.winner)===taker);
  while(remaining.length){
    if(!card)card=rolloutCard(hands[turn],trick,t,turn,team(turn)===taker,remaining,capotLive);
    hands[turn].splice(hands[turn].indexOf(card),1);
    remaining=remaining.filter(c=>c!==card);
    trick.push({seat:turn,card});
    if(suit(card)===t&&["K","Q"].includes(rank(card))){
      const other=(rank(card)==="K"?"Q":"K")+t;
      if(hands[turn].includes(other)||calls.some(p=>p.seat===turn&&p.card===other)){
        calls.push({seat:turn,card});
        if(calls.filter(p=>p.seat===turn).length===2)belote[team(turn)]=20;
      }
    }
    if(trick.length===4){
      turn=winner(trick,t);const p=trick.reduce((n,x)=>n+value(x.card,t),0)+(tricks.length===7?10:0);
      points[team(turn)]+=p;
      tricks.push({winner:turn});trick=[];
      if(team(turn)!==taker)capotLive=false;
    }else turn=(turn+1)%4;
    card=null;
  }
  const result=scoreDeal({...v,points,belote,tricks});
  const ours=team(me), theirs=1-ours, total=v.scores.map((s,i)=>s+result.score[i]);
  const diff=result.score[ours]-result.score[theirs];
  const ended=Math.max(...total)>=v.rules.target && total[ours]!==total[theirs];
  // La victoire réelle prime sur quelques points supplémentaires ; une chute ou un capot
  // sont déjà valorisés par le barème exact de la table, y compris contre/surcontre.
  return diff+(ended?(total[ours]>total[theirs]?500:-500):0);
}
// Convention de Jacques : une ouverture adverse de 80 annonce deux As ; une
// surenchère collée à 90 dans une autre couleur recherche le Valet ou le 9.
// Garder le siège du joueur qui a formulé cette demande même après un soutien.
function convention90(v) {
  if (v.rules?.variant === "classique" || !v.contract || v.contract.amount === 250) return null;
  const bids = (v.auction ?? []).filter(a => a.type === "bid");
  const opening = bids[0], request = bids[1];
  if (!opening || !request || opening.amount !== 80 || request.amount !== 90 ||
      team(opening.seat) === team(request.seat) || opening.suit === request.suit ||
      v.contract.suit !== request.suit || team(v.contract.seat) !== team(request.seat)) return null;
  return { opening, request };
}
// Une enchère est un indice, pas une preuve : vérifier uniquement les cartes
// vues, notre main et les obligations de jeu révélées par les plis précédents.
function possiblePublicCard(v, me, card, seat, history, seen) {
  if (seat === me || v.hand.includes(card) || seen.has(card) || v.handCounts?.[seat] === 0) return false;
  return history.every(cards => {
    const i = cards.findIndex(p => p.seat === seat);
    return i < 1 || legalCards([cards[i].card, card], cards.slice(0, i),
      v.contract.suit, seat).includes(cards[i].card);
  });
}
function conventionPlay(v, me) {
  const conv = convention90(v);
  if (!conv || v.trick.length || team(me) !== team(conv.request.seat)) return null;
  const t = v.contract.suit, history = (v.tricks ?? []).map(x => x.cards);
  const seen = new Set(history.flatMap(cards => cards.map(p => p.card)));
  const opponents = [(me + 1) % 4, (me + 3) % 4];
  const possibleIn = (card, seat) => possiblePublicCard(v, me, card, seat, history, seen);
  // Ne pas poursuivre une recherche déjà résolue, ni épuiser les atouts
  // du partenaire lorsque la défense n'en possède manifestement plus.
  if (seen.has("9" + t)) return null;
  const enemyTrump = opponents.some(seat => RANKS.some(r => possibleIn(r + t, seat)));
  if (!enemyTrump) return null;

  if (me === conv.request.seat && history.length === 0 &&
      v.hand.includes("J" + t) && !v.hand.includes("9" + t)) {
    // L'entame cherche d'abord à faire sortir les As annoncés par le 80.
    // Ne pas sacrifier un 10/As, ni jouer une couleur dont on détient l'As.
    const small = v.legal.filter(c => suit(c) !== t && value(c, t) < 10 &&
      possibleIn("A" + suit(c), conv.opening.seat));
    small.sort((a, b) => Number(suit(b) === conv.opening.suit) - Number(suit(a) === conv.opening.suit) ||
      value(a, t) - value(b, t) || strength(a, t) - strength(b, t));
    if (small.length) return small[0];
  }

  // Le partenaire a pris la main avec un As extérieur : retour atout.
  // Le demandeur pourra faire travailler son Valet (ou son 9), au lieu de
  // subir une nouvelle relance extérieure sans rapport avec l'annonce.
  if (me === (conv.request.seat + 2) % 4 && history.length) {
    const last = v.tricks.at(-1);
    const wonWith = last.cards.find(p => p.seat === me)?.card;
    if (last.winner === me && wonWith && rank(wonWith) === "A" && suit(wonWith) !== t) {
      const trumps = v.legal.filter(c => suit(c) === t)
        .sort((a, b) => strength(a, t) - strength(b, t));
      if (trumps.length) return trumps.includes("J" + t) ? "J" + t : trumps[0];
    }
  }
  return null;
}
function searchedPlay(v,me){
  // Une convention explicite a priorité sur une estimation aléatoire des plis.
  const convention = conventionPlay(v, me);
  if (convention && v.legal.includes(convention)) return convention;
  const baseline=botPlay(v,me);
  if(v.legal.length<=1)return baseline;
  // Echantillons bornés pour ne jamais bloquer le serveur de jeu.
  const n=v.hand.length<=4?20:12;
  const worlds=botWorlds(v,me,n);
  if(worlds.length<Math.min(n,8))return baseline;
  const base=worlds.map(w=>botOutcome(v,me,w,baseline));
  let best=baseline,bestGain=0;
  for(const c of v.legal){
    if(c===baseline)continue;
    let gain=0,positive=0,negative=0;
    for(let i=0;i<worlds.length;i++){
      const d=botOutcome(v,me,worlds[i],c)-base[i];
      gain+=d;if(d>0)positive++;else if(d<0)negative++;
    }
    gain/=worlds.length;
    // Il faut un avantage mesurable sur les mêmes donnes hypothétiques, pas juste
    // une distribution favorable isolée. En cas d'incertitude, conserver la convention.
    if(gain>bestGain&&gain>=8&&positive>=negative&&positive>=3){best=c;bestGain=gain;}
  }
  return best;
}

// Belote classique : prendre avec une bonne main dans la couleur (5 cartes + la carte retournée).
function classicStrength(hand, s, withUp) {
  const h = withUp ? [...hand, withUp] : hand;
  const tr = h.filter((c) => suit(c) === s);
  const has = (r) => tr.includes(r + s);
  let n = (has("J") ? 4 : 0) + (has("9") ? 3 : 0) + (has("A") ? 1.5 : 0) + (has("10") ? 1 : 0) + tr.length * 1.2;
  n += h.filter((c) => suit(c) !== s && rank(c) === "A").length * 1.2;
  return n;
}
function botClassic(v) {
  const up = suit(v.turnUp);
  if (v.round === 1) return classicStrength(v.hand, up, v.turnUp) >= 8.5 ? { type: "take" } : { type: "pass" };
  const best = SUITS.filter((s) => s !== up)
    .map((s) => ({ s, n: classicStrength(v.hand, s, null) + 1.5 })) // 3 cartes encore à recevoir
    .sort((a, b) => b.n - a.n)[0];
  return best.n >= 8.5 ? { type: "take", suit: best.s } : { type: "pass" };
}
export function botAction(v) {
  const me = v.turn;
  if (v.phase === "playing") return { type: "play", card: searchedPlay(v, me) };
  if (v.phase === "bidding" && v.rules?.variant === "classique") return botClassic(v);
  if (v.phase === "bidding") return botBid(v, me);
  return null;
}


