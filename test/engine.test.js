import test from "node:test";
import assert from "node:assert/strict";
import {
  strongestCard,
  newGame,
  act,
  view,
  legalCards,
  scoreDeal,
  botAction,
  nextDeal,
  expireCounter,
  winner,
  value,
  SUITS,
} from "../src/engine.js";
test("fournir, couper, surcouper, partenaire maître et monter", () => {
  assert.deepEqual(
    legalCards(["7H", "JS"], [{ seat: 0, card: "AH" }], "S", 1),
    ["7H"],
  );
  assert.deepEqual(
    legalCards(["7D", "7S"], [{ seat: 0, card: "AH" }], "S", 1),
    ["7S"],
  );
  assert.deepEqual(
    legalCards(["7D", "7S"], [{ seat: 0, card: "AH" }], "S", 2),
    ["7D", "7S"],
  );
  assert.deepEqual(
    legalCards(
      ["7D", "7S", "JS"],
      [
        { seat: 0, card: "AH" },
        { seat: 1, card: "9S" },
      ],
      "S",
      2,
    ),
    ["JS"],
  );
  assert.deepEqual(
    legalCards(["7S", "JS"], [{ seat: 0, card: "9S" }], "S", 2),
    ["JS"],
  );
  assert.deepEqual(
    legalCards(
      ["7D", "7S"],
      [
        { seat: 0, card: "AH" },
        { seat: 1, card: "JS" },
      ],
      "S",
      2,
    ),
    ["7D", "7S"], // impossible de surcouper : pas d'obligation de sous-couper
  );
  assert.equal(
    winner(
      [
        { seat: 0, card: "AS" },
        { seat: 1, card: "9S" },
        { seat: 2, card: "JS" },
      ],
      "S",
    ),
    2,
  );
  assert.equal(value("JS", "S"), 20);
});
test("contre à la volée, droits, délai et enchère remplacée", () => {
  const g = newGame();
  act(g, 0, { type: "bid", amount: 80, suit: "S" });
  assert.throws(() => act(g, 2, { type: "counter" }));
  act(g, 1, { type: "bid", amount: 90, suit: "H" });
  assert.throws(() => act(g, 3, { type: "counter" }));
  act(g, 2, { type: "counter" }, 1000);
  assert.equal(g.phase, "counter");
  assert.throws(() => act(g, 2, { type: "bid", amount: 100, suit: "S" }));
  assert.throws(() => act(g, 2, { type: "surcounter" }, 1001));
  act(g, 3, { type: "surcounter" }, 1001);
  assert.equal(g.multiplier, 4);
  assert.equal(g.phase, "playing");
  const h = newGame();
  act(h, 0, { type: "bid", amount: 80, suit: "S" });
  act(h, 3, { type: "counter" }, 1000);
  assert.equal(expireCounter(h, 8999), false);
  assert.equal(expireCounter(h, 9000), true);
});
test("redistribution après quatre passes, 32 cartes distinctes et mains privées", () => {
  const g = newGame();
  for (let i = 0; i < 4; i++) act(g, i, { type: "pass" });
  assert.equal(g.deal, 2);
  assert.equal(new Set(g.hands.flat()).size, 32);
  assert.equal(view(g, 0).hand.length, 8);
  assert.equal("hands" in view(g, 0), false);
  assert.equal(view(g, null).hand.length, 0);
});
test("scores réussite, chute, belote, capot et multiplication", () => {
  const g = newGame({ beloteRetained: true });
  g.contract = { seat: 0, amount: 80, suit: "S" };
  g.points = [90, 72];
  assert.deepEqual(scoreDeal(g).score, [170, 72]);
  g.points = [70, 92];
  g.belote = [20, 0];
  assert.equal(scoreDeal(g).made, true);
  g.rules.beloteCountsContract = false;
  assert.deepEqual(scoreDeal(g).score, [20, 242]);
  g.multiplier = 2;
  assert.deepEqual(scoreDeal(g).score, [20, 484]);
  g.contract.amount = 250;
  g.points = [162, 0];
  g.tricks = Array.from({ length: 8 }, () => ({ winner: 0 }));
  assert.equal(scoreDeal(g).made, true);
  assert.deepEqual(scoreDeal(g).score, [844, 0]);
  g.tricks[0].winner = 1;
  assert.equal(scoreDeal(g).made, false);
});
test("parties complètes de robots sans accès caché, dix de der et fin de partie", () => {
  for (let n = 0; n < 20; n++) {
    const g = newGame({ target: 300 });
    let steps = 0;
    while (g.phase !== "finished" && steps++ < 20000) {
      if (g.phase === "summary") {
        nextDeal(g);
        continue;
      }
      if (g.phase === "counter") {
        expireCounter(g, Infinity);
        continue;
      }
      const v = view(g, g.turn);
      assert.equal("hands" in v, false);
      act(g, g.turn, botAction(v));
    }
    assert.equal(g.phase, "finished");
    for (const h of g.history) {
      assert.equal(h.points[0] + h.points[1], 162);
      assert.equal(h.tricks.length, 8);
    }
  }
});
test("belote et rebelote automatiques au jeu des deux cartes", () => {
  const g = newGame();
  g.phase = "playing";
  g.contract = { seat: 0, suit: "S", amount: 80 };
  g.hands = [
    ["KS", "QS"],
    ["7S", "8S"],
    ["9S", "JS"],
    ["10S", "AS"],
  ];
  g.turn = 0;
  act(g, 0, { type: "play", card: "KS" });
  assert.equal(g.lastEvent, "Belote !");
  g.trick = [];
  g.turn = 0;
  act(g, 0, { type: "play", card: "QS" });
  assert.equal(g.belote[0], 20);
});

test("historique public des enchères : passes, enchères, contre et surcontre", () => {
  const g = newGame();
  act(g, 0, { type: "pass" }, 1000);
  act(g, 1, { type: "bid", amount: 80, suit: "H" }, 2000);
  act(g, 2, { type: "counter" }, 3000);
  act(g, 3, { type: "surcounter" }, 4000);
  assert.deepEqual(
    view(g, 0).auction.map((a) => [a.seat, a.type]),
    [
      [0, "pass"],
      [1, "bid"],
      [2, "counter"],
      [3, "surcounter"],
    ],
  );
  assert.equal(g.auction[1].suit, "H");
  assert.equal(g.auction[1].amount, 80);
  const before = structuredClone(g.auction);
  assert.throws(() => act(g, 0, { type: "counter" }));
  assert.deepEqual(g.auction, before);
});

test("règles par défaut : belote perdue à la chute, donneur suivant si tous passent", () => {
  const g = newGame();
  assert.equal(g.rules.beloteRetained, false);
  assert.equal(g.rules.allPass, "rotate");
  assert.equal(g.rules.flyingCounter, true);
  assert.deepEqual([g.rules.target, g.rules.turnSeconds, g.rules.counterWindowSeconds, g.rules.capotValue, g.rules.reconnectSeconds, g.rules.scoring], [1000, 20, 8, 250, 90, "added"]);
});
test("temps écoulé : carte autorisée la plus forte", () => {
  assert.equal(strongestCard(["7H", "AH", "10H"], "S"), "AH");
  assert.equal(strongestCard(["AH", "7S"], "S"), "7S"); // l'atout l'emporte
  assert.equal(strongestCard(["AS", "9S", "JS"], "S"), "JS"); // valet d'atout
  assert.equal(strongestCard(["10D", "KD"], "S"), "10D");
});

test("robots : soutien du partenaire, pas de coupe sur le partenaire maître, pas de points donnés", () => {
  const bid = (seat, amount, suit) => ({ seat, type: "bid", amount, suit });
  const base = { phase: "bidding", turn: 3, auction: [], tricks: [], trick: [], legal: [] };
  // Ouverture à 100 : Valet + 9 d'atout (maître à l'atout).
  let a = botAction({ ...base, contract: null, hand: ["JH", "9H", "7H", "8H", "7C", "8C", "9D", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 100, suit: "H" });
  // Ouverture à 90 : le Valet sans le 9, cherche le 9.
  a = botAction({ ...base, contract: null, hand: ["JH", "AH", "7H", "8H", "7C", "8C", "9D", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 90, suit: "H" });
  // Ouverture à 80 : deux As.
  a = botAction({ ...base, contract: null, hand: ["AS", "AD", "7H", "8H", "7C", "8C", "9D", "QH"] });
  assert.deepEqual(a, { type: "bid", amount: 80, suit: "H" });
  // Main faible : passe.
  a = botAction({ ...base, contract: null, hand: ["7S", "8H", "9D", "7C", "8C", "QH", "KD", "7D"] });
  assert.equal(a.type, "pass");
  // Partenaire (siège 1) à 90 pique : le 9 recherché → +10.
  a = botAction({ ...base, contract: { seat: 1, amount: 90, suit: "S" }, auction: [bid(1, 90, "S")], hand: ["9S", "7H", "KH", "8D", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 100, suit: "S" });
  // Le 9 et un As → +20.
  a = botAction({ ...base, contract: { seat: 1, amount: 90, suit: "S" }, auction: [bid(1, 90, "S")], hand: ["9S", "7H", "AH", "8D", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 110, suit: "S" });
  // Sur 90, trois atouts → +10.
  a = botAction({ ...base, contract: { seat: 1, amount: 90, suit: "S" }, auction: [bid(1, 90, "S")], hand: ["7S", "8S", "QS", "8D", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 100, suit: "S" });
  // Le Valet et trois atouts ne se cumulent pas : +10 ; avec un As → +20.
  a = botAction({ ...base, contract: { seat: 1, amount: 90, suit: "S" }, auction: [bid(1, 90, "S")], hand: ["JS", "8S", "QS", "7D", "8C", "9C", "QH", "8D"] });
  assert.deepEqual(a, { type: "bid", amount: 100, suit: "S" });
  a = botAction({ ...base, contract: { seat: 1, amount: 90, suit: "S" }, auction: [bid(1, 90, "S")], hand: ["JS", "8S", "QS", "AD", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 110, suit: "S" });
  // Aucune pièce, moins de 3 atouts : passe, même avec un As.
  a = botAction({ ...base, contract: { seat: 1, amount: 90, suit: "S" }, auction: [bid(1, 90, "S")], hand: ["7S", "8S", "AD", "8D", "8C", "9C", "QH", "7D"] });
  assert.equal(a.type, "pass");
  // Sur 80, trois atouts → +10.
  a = botAction({ ...base, contract: { seat: 1, amount: 80, suit: "S" }, auction: [bid(1, 80, "S")], hand: ["7S", "8S", "QS", "8D", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 90, suit: "S" });
  // Contrat adverse à 80 cœur (siège 0 = adversaire du robot, siège 3) : Valet + 9 de pique → 100 (sens du système).
  a = botAction({ ...base, contract: { seat: 0, amount: 80, suit: "H" }, auction: [bid(0, 80, "H")], hand: ["JS", "9S", "7S", "8S", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 100, suit: "S" });
  // Contrat adverse à 80 : Valet de pique sans le 9 → 90 (cherche le 9).
  a = botAction({ ...base, contract: { seat: 0, amount: 80, suit: "H" }, auction: [bid(0, 80, "H")], hand: ["JS", "AS", "7S", "8S", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 90, suit: "S" });
  // Sur 100, +10 par As extérieur.
  a = botAction({ ...base, contract: { seat: 1, amount: 100, suit: "S" }, auction: [bid(1, 100, "S")], hand: ["7S", "AH", "AD", "8D", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 120, suit: "S" });
  // Jeu : le partenaire (siège 1) a joué l'As de cœur maître, le robot (siège 3, dernier) n'a plus de cœur.
  const play = { phase: "playing", turn: 3, contract: { seat: 0, amount: 80, suit: "S" }, tricks: [], auction: [] };
  const trick = [{ seat: 0, card: "7H" }, { seat: 1, card: "AH" }, { seat: 2, card: "8H" }];
  a = botAction({ ...play, trick, hand: ["7S", "10C", "8D"], legal: ["7S", "10C", "8D"] });
  assert.equal(a.card, "10C", "il charge le pli du partenaire au lieu de couper");
  // Pli perdu face à un adversaire : la plus petite carte.
  const lost = [{ seat: 0, card: "AH" }, { seat: 1, card: "7H" }, { seat: 2, card: "8H" }];
  a = botAction({ ...play, contract: { seat: 1, amount: 80, suit: "S" }, trick: lost, hand: ["9H", "10H"], legal: ["9H", "10H"] });
  assert.equal(a.card, "9H");
  // Défausse sur le pli sûr du partenaire : protéger son As, même accompagné du Dix.
  a = botAction({ ...play, trick, hand: ["AC", "10C", "10D"], legal: ["AC", "10C", "10D"] });
  assert.equal(a.card, "10D", "le robot charge avec le Dix non maître et conserve son As et son Dix de trèfle");
  // Sans le Dix, le robot ne jette pas son As : il donne le Dix d'une autre couleur.
  a = botAction({ ...play, trick, hand: ["AC", "9C", "10D"], legal: ["AC", "9C", "10D"] });
  assert.equal(a.card, "10D");
  a = botAction({ ...play, trick, hand: ["AC", "8C", "7D"], legal: ["AC", "8C", "7D"] });
  assert.notEqual(a.card, "AC");
});

test("robots : rejouer atout pour le preneur, et plus d'atout quand les adversaires n'en ont plus", () => {
  const lead = (o) => botAction({ phase: "playing", turn: 2, trick: [], auction: [], tricks: [], contract: { seat: 0, amount: 90, suit: "S" }, ...o }).card;
  // Partenaire du preneur (siège 2), contrat à 90, il a la main à la 1re levée : il joue atout (le plus petit, sans être maître).
  assert.equal(lead({ hand: ["7S", "QS", "AH", "10H"], legal: ["7S", "QS", "AH", "10H"] }), "7S");
  // Avec le Valet (maître) : le Valet.
  assert.equal(lead({ hand: ["JS", "7S", "AH"], legal: ["JS", "7S", "AH"] }), "JS");
  // À la 2e levée aussi.
  const t1 = { cards: [{ seat: 1, card: "7D" }, { seat: 2, card: "AD" }, { seat: 3, card: "8D" }, { seat: 0, card: "9D" }], winner: 2 };
  assert.equal(lead({ tricks: [t1], hand: ["8S", "AH", "10H"], legal: ["8S", "AH", "10H"] }), "8S");
  // Contrat à 80 : pas d'obligation.
  assert.notEqual(lead({ contract: { seat: 0, amount: 80, suit: "S" }, hand: ["7S", "AH", "10H"], legal: ["7S", "AH", "10H"] }), "7S");
  // Les deux adversaires n'ont pas fourni atout : ni le preneur ni son partenaire ne rejouent atout.
  const trumpRound = { cards: [{ seat: 0, card: "AS" }, { seat: 1, card: "7H" }, { seat: 2, card: "8S" }, { seat: 3, card: "7C" }], winner: 0 };
  assert.equal(lead({ tricks: [trumpRound], hand: ["JS", "AH", "8D"], legal: ["JS", "AH", "8D"] }) === "JS", false);
  assert.notEqual(botAction({ phase: "playing", turn: 0, trick: [], auction: [], tricks: [trumpRound, t1], contract: { seat: 0, amount: 90, suit: "S" }, hand: ["JS", "9S", "KH", "8D"], legal: ["JS", "9S", "KH", "8D"] }).card.slice(-1), "S");
});

test("capot non annoncé : annonce + 250 points", () => {
  const g = newGame();
  g.contract = { seat: 0, amount: 90, suit: "S" };
  g.multiplier = 1;
  g.points = [162, 0];
  g.belote = [0, 0];
  g.tricks = Array.from({ length: 8 }, () => ({ winner: 0, cards: [], points: 0 }));
  let r = scoreDeal(g);
  assert.deepEqual(r.score, [340, 0]);
  assert.equal(r.capot, true);
  // Contré : (annonce + 250) × 2.
  g.multiplier = 2;
  assert.deepEqual(scoreDeal(g).score, [680, 0]);
  // Sans capot : calcul habituel.
  g.multiplier = 1;
  g.tricks[7].winner = 1;
  g.points = [150, 12];
  r = scoreDeal(g);
  assert.equal(r.capot, false);
  assert.deepEqual(r.score, [240, 12]);
});

test("tout le monde passe : nouvelle donne, donneur suivant, partie en 1 000 points", () => {
  const g = newGame({});
  assert.equal(g.rules.target, 1000);
  const dealer = g.dealer;
  for (let i = 0; i < 4; i++) act(g, g.turn, { type: "pass" });
  assert.equal(g.dealer, (dealer + 1) % 4);
  assert.equal(g.deal, 2);
  assert.equal(g.phase, "bidding");
  assert.equal(g.allPassed, true);
  assert.equal(g.turn, (g.dealer + 1) % 4, "le joueur après le nouveau donneur parle en premier");
  assert.ok(g.hands.every((h) => h.length === 8));
  // Une donne normale efface l'indication.
  act(g, g.turn, { type: "bid", amount: 80, suit: "S" });
  for (let i = 0; i < 3; i++) act(g, g.turn, { type: "pass" });
  assert.equal(g.phase, "playing");
});

test("belote classique : 5 cartes + retourne, deux tours de prise, 8 cartes après la prise, 162 points", () => {
  const g = newGame({ variant: "classique" });
  assert.ok(g.hands.every((h) => h.length === 5) && g.turnUp && g.stock.length === 11);
  assert.equal(view(g, 0).stock, undefined, "le talon reste secret");
  const up = g.turnUp.slice(-1);
  // Premier tour : tout le monde passe ; deuxième tour : la couleur retournée est interdite.
  for (let i = 0; i < 4; i++) act(g, g.turn, { type: "pass" });
  assert.equal(g.round, 2);
  assert.throws(() => act(g, g.turn, { type: "take", suit: up }), /Couleur invalide/);
  const other = SUITS.find((s) => s !== up);
  const taker = g.turn;
  act(g, taker, { type: "take", suit: other });
  assert.equal(g.phase, "playing");
  assert.deepEqual([g.contract.suit, g.contract.amount], [other, 0]);
  assert.ok(g.hands.every((h) => h.length === 8));
  // Contre impossible en belote classique.
  const g2 = newGame({ variant: "classique" });
  assert.throws(() => act(g2, (g2.turn + 1) % 4, { type: "counter" }));
  // Partie jouée par les robots jusqu'au bout : 162 points (+ belote) par donne.
  const g3 = newGame({ variant: "classique", target: 300 });
  for (let n = 0; n < 4000 && g3.phase !== "finished"; n++) {
    if (g3.phase === "summary") {
      const h = g3.history.at(-1);
      assert.equal(h.points[0] + h.points[1], 162);
      nextDeal(g3);
      continue;
    }
    act(g3, g3.turn, botAction(view(g3, g3.turn)));
  }
  assert.equal(g3.phase, "finished");
});

test("robots : annonce collée, saut à 100, garder le 9, appels indirects, cartes maîtresses", () => {
  const bid = (seat, amount, suit) => ({ type: "bid", seat, amount, suit });
  const base = { phase: "bidding", turn: 3, tricks: [], trick: [], legal: [] };
  // Adversaire (siège 0) à 80 ♥, partenaire (siège 1) colle à 90 ♠ : 3 atouts → +10.
  let a = botAction({ ...base, contract: { seat: 1, amount: 90, suit: "S" }, auction: [bid(0, 80, "H"), bid(1, 90, "S")], hand: ["7S", "8S", "QS", "8D", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 100, suit: "S" });
  // Adversaire à 90, partenaire colle à 100 : c'est une recherche (Valet ou 9) et non « maître ».
  a = botAction({ ...base, contract: { seat: 1, amount: 100, suit: "S" }, auction: [bid(0, 90, "H"), bid(1, 100, "S")], hand: ["9S", "7H", "KH", "8D", "8C", "9C", "QH", "7D"] });
  assert.deepEqual(a, { type: "bid", amount: 110, suit: "S" });
  // Adversaire à 80, partenaire saute à 100 : maître, on annonce ses As (+10 par As).
  a = botAction({ ...base, contract: { seat: 1, amount: 100, suit: "S" }, auction: [bid(0, 80, "H"), bid(1, 100, "S")], hand: ["7D", "AH", "AC", "8D", "8C", "9C", "QH", "9D"] });
  assert.deepEqual(a, { type: "bid", amount: 120, suit: "S" });

  const play = { phase: "playing", auction: [], tricks: [] };
  // Le preneur (siège 1) entame le Valet d'atout : son partenaire garde le 9 et fournit un petit atout.
  a = botAction({ ...play, turn: 3, contract: { seat: 1, amount: 90, suit: "S" }, trick: [{ seat: 1, card: "JS" }, { seat: 2, card: "7S" }], hand: ["9S", "8S", "AH", "7D"], legal: ["9S", "8S"] });
  assert.equal(a.card, "8S", "le 9 reste maître derrière le Valet");
  // Appel indirect : il ne peut pas fournir, il tient l'As de cœur → il défausse un petit carreau.
  a = botAction({ ...play, turn: 3, contract: { seat: 0, amount: 80, suit: "S" }, trick: [{ seat: 0, card: "AC" }, { seat: 1, card: "7C" }, { seat: 2, card: "8C" }], hand: ["AH", "7H", "8D"], legal: ["AH", "7H", "8D"] });
  assert.equal(a.card, "8D", "carreau défaussé = appel à cœur");
  // Le partenaire a appelé cœur (défausse d'un carreau) : à la main, on rejoue cœur.
  const called = { cards: [{ seat: 0, card: "AC" }, { seat: 1, card: "7C" }, { seat: 2, card: "8C" }, { seat: 3, card: "8D" }], winner: 0 };
  a = botAction({ ...play, turn: 1, contract: { seat: 0, amount: 80, suit: "S" }, trick: [], tricks: [called], hand: ["7H", "9C", "QD"], legal: ["7H", "9C", "QD"] });
  assert.equal(a.card, "7H", "il joue la couleur appelée par son partenaire");
  // Pli sûr du partenaire : on ne gaspille pas une carte maîtresse (10 de trèfle, As déjà tombé).
  a = botAction({ ...play, turn: 3, contract: { seat: 0, amount: 80, suit: "S" }, tricks: [{ cards: [{ seat: 0, card: "AC" }, { seat: 1, card: "7C" }, { seat: 2, card: "8C" }, { seat: 3, card: "9C" }], winner: 0 }], trick: [{ seat: 0, card: "7H" }, { seat: 1, card: "AH" }, { seat: 2, card: "8H" }], hand: ["7S", "10C", "KD"], legal: ["7S", "10C", "KD"] });
  assert.equal(a.card, "KD", "le 10 maître est gardé pour un pli plus tard");
});

test("robots : contre calculé sur le seuil de chute, pas de contre « tentant », surcontre prudent", async () => {
  const { botAction, botSurcounter } = await import("../src/engine.js");
  const bid = (hand, amount, suit = "H") => botAction({ phase: "bidding", turn: 1, hand, contract: { seat: 0, amount, suit }, auction: [{ seat: 0, type: "bid", amount, suit }], rules: {} });
  // V, 9, A d'atout + As de pique : contre un 120 (seuil 43), pas un 90 (seuil 73).
  const fort = ["JH", "9H", "AH", "AS", "7C", "8C", "7D", "8D"];
  assert.equal(bid(fort, 120).type, "counter");
  assert.equal(bid(fort, 90).type, "pass");
  // Beaucoup de points hors atout avec un seul petit atout : pas de contre, même à 120.
  assert.notEqual(bid(["7H", "AS", "10S", "AC", "10C", "AD", "KS", "KC"], 120).type, "counter");
  // Surcontre : seulement le preneur avec Valet + 9 et une main bien supérieure au contrat.
  const v = (hand, amount, scores = [0, 0]) => ({ phase: "counter", hand, contract: { seat: 0, amount, suit: "S" }, scores, rules: { target: 1000, scoring: "added" } });
  const enorme = ["JS", "9S", "AS", "10S", "KS", "AH", "AD", "AC"];
  assert.equal(botSurcounter(v(enorme, 80), 0)?.type, "surcounter");
  assert.equal(botSurcounter(v(enorme, 100), 0), null, "une chute à 100 surcontré ferait perdre la partie (1 040 points)");
  assert.equal(botSurcounter(v(["JS", "9S", "7S", "7H", "8H", "7D", "8D", "7C"], 80), 0), null, "main juste : pas de surcontre");
  assert.equal(botSurcounter(v(enorme, 80), 2), null, "seul le preneur surcontre");
  // Une chute ferait perdre la partie : pas de surcontre avec une main seulement bonne.
  const bonne = ["JS", "9S", "AS", "10S", "7H", "AH", "8D", "7C"];
  assert.equal(botSurcounter(v(bonne, 80, [100, 0]), 0)?.type, "surcounter");
  assert.equal(botSurcounter(v(bonne, 80, [100, 700]), 0), null);
});


test("robot : ne charge pas un pli de son partenaire si le dernier adversaire peut couper", () => {
  const v = {
    phase:"playing",turn:2,contract:{seat:0,amount:90,suit:"S"},auction:[],
    tricks:[
      {cards:[{seat:0,card:"7H"},{seat:1,card:"AH"},{seat:2,card:"9H"},{seat:3,card:"7D"}],winner:1},
      {cards:[{seat:1,card:"8D"},{seat:2,card:"10D"},{seat:3,card:"KD"},{seat:0,card:"AD"}],winner:0}
    ],
    trick:[{seat:0,card:"10H"},{seat:1,card:"8H"}],
    hand:["10C","7C","8C","9C","QS","JD"], legal:["10C","7C","8C","9C","QS","JD"],handCounts:[5,5,6,6]
  };
  const a=botAction(v);
  assert.ok(["7C","8C","9C","JD"].includes(a.card),"il garde le 10 : l'adversaire restant a déjà défaussé sur coeur");
});
test("robot : couvre un pli de son partenaire en danger avec un meilleur coeur", () => {
  const v={phase:"playing",turn:2,contract:{seat:0,amount:90,suit:"S"},auction:[],
    tricks:[],trick:[{seat:0,card:"QH"},{seat:1,card:"8H"}],
    hand:["AH","7H","7S","8S","9D","JD","QD","KD"],legal:["AH","7H"],handCounts:[7,7,8,8]};
  const a=botAction(v);
  assert.equal(a.card,"AH");
});
test("robot : ne relance pas un As dans la coupe connue d'un adversaire", () => {
  const v={phase:"playing",turn:0,contract:{seat:1,amount:80,suit:"S"},auction:[],
    tricks:[
      {cards:[{seat:0,card:"7H"},{seat:1,card:"7S"},{seat:2,card:"KH"},{seat:3,card:"10H"}],winner:1},
      {cards:[{seat:1,card:"8C"},{seat:2,card:"9C"},{seat:3,card:"QC"},{seat:0,card:"AC"}],winner:0}
    ],trick:[],
    hand:["AH","8D","9D","7D","QS","KC"],legal:["AH","8D","9D","7D","QS","KC"],handCounts:[6,6,6,6]};
  const a=botAction(v);
  assert.notEqual(a.card,"AH");
});

test("robots : les annonces tiennent compte du score et de l'objectif de la partie", () => {
  const bid = (hand, amount, scores, rules = {target:750,scoring:"added"}) => botAction({
    phase:"bidding",turn:1,hand,contract:{seat:0,amount,suit:"H"},
    auction:[{seat:0,type:"bid",amount,suit:"H"}],scores,rules
  });
  // Trois atouts maîtres et un As annexe : annonce conventionnelle à 80 refusée au-dessus d'un 80,
  // mais une surenchère raisonnable à 90 est possible si les adversaires peuvent gagner.
  const viable=["JS","9S","7S","AD","7H","8H","7C","8C"];
  assert.equal(bid(viable,80,[100,100]).type,"pass");
  assert.deepEqual(bid(viable,80,[650,250]),{type:"bid",amount:90,suit:"S"});
  // Une défense solide, mais trop juste pour un contre normal : contre d'urgence
  // uniquement lorsque la réussite adverse fait perdre la partie.
  const defense=["JH","9H","AH","AS","7C","8C","7D","8D"];
  assert.equal(bid(defense,90,[100,100]).type,"pass");
  assert.equal(bid(defense,90,[650,250]).type,"counter");
  // Une main faible ne doit ni annoncer ni contrer au hasard.
  const faible=["7H","8S","9S","7D","8D","9D","7C","8C"];
  assert.equal(bid(faible,90,[650,250]).type,"pass");
  // Même score adverse mais autre objectif : pas de traitement d'urgence.
  assert.equal(bid(viable,80,[650,250],{target:1000,scoring:"added"}).type,"pass");
  // Contrat seul : le montant ne permet pas encore aux adversaires d'atteindre 750.
  assert.equal(bid(viable,80,[650,250],{target:750,scoring:"contract"}).type,"pass");
  // L'équipe du robot reste en tête si le contrat adverse est tout juste réussi ; le contre
  // d'urgence n'est pas nécessaire quand une chute simple rapporte déjà la victoire.
  assert.equal(bid(defense,90,[610,730]).type,"pass");
  // Aucun contre à l'aveugle sur un capot ; le Valet à la défense garantit un pli.
  assert.equal(bid(defense,250,[650,250]).type,"counter");
  assert.equal(bid(faible,250,[650,250]).type,"pass");
});

test("capot annoncé : le partenaire protège le pli avec le 9 plutôt que la Dame d'atout", () => {
  const contract={seat:0,amount:250,suit:"S"};
  const hand=["9S","QS","AH","7H","8D","KD","7C","8C"];
  const trick=[{seat:0,card:"7S"},{seat:1,card:"8S"}];
  const v={phase:"playing",turn:2,contract,auction:[],tricks:[],trick,hand,legal:legalCards(hand,trick,"S",2),handCounts:[7,7,8,8]};
  const a=botAction(v);
  assert.equal(a.card,"9S");
  assert.equal(winner([...trick,{seat:2,card:a.card},{seat:3,card:"10S"}],"S"),2);
  // Le partenaire a déjà joué le Valet : le 9 reste disponible pour le pli suivant.
  const safe=[{seat:0,card:"JS"},{seat:1,card:"8S"}];
  assert.equal(botAction({...v,trick:safe,legal:legalCards(hand,safe,"S",2)}).card,"QS");
  // En défense, ne pas laisser passer un pli même sans aucun point au milieu.
  const defHand=["9S","QS","7H","8H","7D","8D","7C","8C"];
  const first=[{seat:0,card:"7S"}];
  assert.equal(botAction({...v,turn:1,hand:defHand,trick:first,legal:legalCards(defHand,first,"S",1)}).card,"9S");
  // Même règle en attaque quand l'adversaire est temporairement maître.
  const opposing=[{seat:0,card:"7S"},{seat:1,card:"KS"}];
  assert.equal(botAction({...v,trick:opposing,legal:legalCards(hand,opposing,"S",2)}).card,"9S");
});


test("simulation : capot protégé et aucune dépendance à la distribution privée", () => {
  const g=newGame({target:750});
  Object.assign(g,{contract:{seat:0,amount:250,suit:"S"},phase:"playing",turn:0});
  const hand2=["9S","QS","AH","7H","8D","KD","7C","8C"];
  const h0=["7S","JS","10H","KH","AD","JD","AC","JC"];
  const h1=["8S","9H","JH","QH","7D","9D","9C","QC"];
  const h3=SUITS.flatMap(s=>["7","8","9","J","Q","K","10","A"].map(r=>r+s)).filter(c=>![...h0,...h1,...hand2].includes(c));
  g.hands=[h0,h1,hand2,h3];
  act(g,0,{type:"play",card:"7S"});
  act(g,1,{type:"play",card:"8S"});
  const observed=view(g,2);
  assert.equal(botAction(observed).card,"9S");
  // Deux donnes réellement différentes, mais la même observation du siège 2.
  [g.hands[1][0],g.hands[3][3]]=[g.hands[3][3],g.hands[1][0]];
  assert.deepEqual(view(g,2),observed);
  assert.deepEqual(botAction(view(g,2)),botAction(observed));
  assert.ok(observed.legal.includes(botAction(observed).card));
});

test("enchères : ne pas augmenter un contrat partenaire qui suffit déjà à gagner", () => {
  const v={phase:"bidding",turn:2,hand:["AH","AD","7S","8S","8H","9D","7C","8C"],
    contract:{seat:0,amount:100,suit:"S"},auction:[{seat:0,type:"bid",amount:100,suit:"S"}],
    rules:{target:750,scoring:"added"},scores:[100,100]};
  assert.deepEqual(botAction(v),{type:"bid",amount:120,suit:"S"});
  assert.deepEqual(botAction({...v,scores:[650,200]}),{type:"pass"});
  // Le partenaire adverse est encore devant à la réussite minimale : le robot répond normalement.
  assert.deepEqual(botAction({...v,scores:[550,740]}),{type:"bid",amount:120,suit:"S"});
});


test("convention 80 adverse puis 90 autre couleur : entame pour sortir les As et retour atout du partenaire", () => {
  // Distribution complète ; 80 coeur (deux As), 90 pique (Valet, recherche du 9).
  const g=newGame({target:750});
  const h0=["JS","7S","7H","8H","7D","8C","7C","10D"];
  const h1=["AH","AD","9S","8S","10H","KH","8D","9C"];
  const h2=["AC","QS","KS","9H","JD","QD","10C","KC"];
  const h3=SUITS.flatMap(s=>["7","8","9","J","Q","K","10","A"].map(r=>r+s))
    .filter(c=>![...h0,...h1,...h2].includes(c));
  g.hands=[h0,h1,h2,h3];
  Object.assign(g,{phase:"playing",turn:0,contract:{seat:0,amount:90,suit:"S"},
    auction:[{seat:1,type:"bid",amount:80,suit:"H"},{seat:0,type:"bid",amount:90,suit:"S"}]});
  // Le demandeur ne gaspille ni son Valet ni un 10 : il cherche d'abord l'As annoncé.
  assert.deepEqual(botAction(view(g,0)),{type:"play",card:"7H"});
  for(const [seat,card] of [[0,"7H"],[1,"AH"],[2,"9H"],[3,"JH"]])act(g,seat,{type:"play",card});
  // Le partenaire prend le pli suivant à l'As de trèfle.
  for(const [seat,card] of [[1,"9C"],[2,"AC"],[3,"JC"],[0,"7C"]])act(g,seat,{type:"play",card});
  assert.equal(g.turn,2);
  assert.deepEqual(botAction(view(g,2)),{type:"play",card:"QS"});
  // Un soutien ultérieur change le preneur officiel mais pas le demandeur initial.
  const supported={...view(g,2),contract:{seat:2,amount:100,suit:"S"},
    auction:[...g.auction,{seat:2,type:"bid",amount:100,suit:"S"}]};
  assert.deepEqual(botAction(supported),{type:"play",card:"QS"});
  // Même décision avec une autre répartition des cartes invisibles.
  [g.hands[0][0],g.hands[1][0]]=[g.hands[1][0],g.hands[0][0]];
  assert.deepEqual(botAction(view(g,2)),{type:"play",card:"QS"});
});
