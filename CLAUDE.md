# CLAUDE.md — Belote Prestige

Belote contrée et belote classique en ligne, **en français**.
Site : https://www.beloteprestige.com (ancienne adresse https://appi-belote.up.railway.app toujours active) · version en ligne : `/api/health` (champ `version`) · back-office : `/admin`.
Documentation détaillée (à lire seulement si besoin) : `docs/DOCUMENTATION-COMPLETE.md` (le plan économie/monétisation est dans sa section 14) · intégration Figma/MCP : `docs/figma-design-system.md`.

## Économie de tokens — règles obligatoires

1. **Lire uniquement les fichiers nécessaires** à la tâche : chercher d'abord (`grep -n` / Grep), puis lire la plage utile (`sed -n 'a,bp'`, Read avec `offset`/`limit`). Jamais `app.js`, `server.js` ou `style.css` en entier. Ne pas relire un fichier déjà vu sans raison.
2. **Jamais de réécriture complète** si une modification ciblée suffit : Edit ou remplacement exact d'un passage ; pas de reformatage, pas de renommage gratuit.
3. **Ne pas modifier l'existant sans nécessité** : aucune régression ; ne pas toucher à ce qui n'est pas demandé (moteur, comptes, jetons, serveur si la demande est visuelle).
4. **Réutiliser les composants existants** : `btn()`, `icon()`, `coins()`, `fmt()`, `modal()`, `toast()`, `ask()`/`cmd()`, `feeOf()`, `stakeLevels()`, `economy.post()`, `progression.grant()`/`award()`, `registry.record()`, `check()` ; classes CSS existantes avant d'en créer.
5. **Réponses courtes**, en français simple : le résultat d'abord, puis l'essentiel. Pas de répétition ni d'analyse déjà faite ; s'appuyer sur ce fichier.
6. **Ne pas afficher de code** dans les réponses sauf demande explicite.
7. **Conserver les décisions techniques** (section ci-dessous) ; les mettre à jour ici quand une nouvelle décision importante est prise.
8. **Vérifier après chaque modification** : `node --check public/app.js` pour le client ; test ciblé (ex. `node --test test/engine.test.js`) ; suite complète (`npm test` + `npx playwright test`) avant la mise en ligne ; capture si changement visuel.
9. **Jamais modifier ce qui fonctionne déjà sans l'accord de Jacques** : proposer d'abord, attendre son « oui » avant de changer un comportement existant.
10. **Pas d'analyse répétée ou inutile** : ne pas réexaminer ce qui est déjà établi dans ce fichier ou dans la conversation ; aller droit à la cause.
11. **Documentation courte et à jour** : après chaque décision ou règle importante, mettre à jour ce fichier en une ligne (pas de long texte) ; la doc détaillée reste dans `docs/`.

## Architecture

- **Node 22**, une seule dépendance (`ws`), **aucune étape de build**. Données : base **SQLite** `belote.db` sur le volume Railway (`src/storage.js`, `node:sqlite`), même objet `db` en mémoire ; ancien `state.json` importé puis conservé ; `BELOTE_STORAGE=json` = retour arrière.
- `src/server.js` : HTTP + WebSocket, tables, salons, robots, commandes des joueurs (`switch` sur `msg.type`), back-office `/api/admin`, minuteries (tours, tournois, nettoyages, sauvegarde).
- `src/engine.js` : moteur (donne, enchères, contre, jeu, score) et **robots** (`botBid`, `botPlay`, `botAction`).
- `src/economy.js` jetons · `src/accounts.js` comptes/sessions · `src/tournaments.js` tournois · `src/progression.js` niveaux/badges/défis · `src/shop.js` boutique · `src/purchases.js` vérification des achats (désactivés) · `src/registry.js` registre des achats · `src/push.js` notifications · `src/integrity.js` alertes anti-triche · `src/backup.js` sauvegarde R2.
- `public/store.js` : état partagé (`state`, `page`, `ws`, `sound`…) en liaisons importées, **affectation par setters** (`setState`, `setPage`…) ; `public/ui.js` : constantes, utilitaires HTML/réseau/sons (`btn`, `icon`, `fmt`, `modal`, `toast`, `cmd`, `ask`, `api`). `public/admin.js` : back-office `/admin`, **chargé à la demande** (`import()`, jamais pour les joueurs ; clics `ADMIN_ACTIONS`, formulaires `ADMIN_FORMS`). Découpage de `app.js` en cours (ensuite boutique, classement, après-partie).
- `public/app.js` : toute l'application (pages = fonctions `xxxPage()`, table = `gameView()`, actions = `switch` sur `data-action`, formulaires = `switch` sur l'id du formulaire). `public/style.css` : styles (thème Arcade en fin de fichier, sous `:root[data-skin="arcade"]`).
- Tests : `test/*.test.js` (`npm test`, ~107) ; `e2e/*.spec.js` (`npx playwright test`, 22 tests, ~7 min, serveur isolé port 3100). Un seul fichier/test : `node --test test/engine.test.js`, `node --test --test-name-pattern="nom du test" test/server.test.js`, `npx playwright test e2e/boutique.spec.js`. Pas de linter configuré.
- Lancer en local : `PORT=3999 BELOTE_DATA_DIR=$(mktemp -d) node src/server.js` (ou `npm run dev` pour le rechargement automatique).

## Fonctionnalités principales

- **Contrée** (80→160, Capot, contre/surcontre à la volée, belote/rebelote) et **classique** (carte retournée, 750 pts).
- **JOUER** : partie rapide 750 pts (200 jetons si compte et solde suffisant). **Villes** en contrée 1 000 pts : Paris 500, Monaco 1 000, Dubaï 2 500, Las Vegas 10 000.
- Appel des joueurs en ligne puis **robots** (badge ROBOT) ; système d'annonces de la maison (100 maître, 90 cherche V/9, 80 deux As ; réponses, annonces collées/sauts, appels indirects) — détail dans la doc, section 5.
- **Tournois** (inscriptions, présence, élimination directe, pause 1 min entre tours, robots en complément, invitation WhatsApp).
- Comptes, amis, invitations, parrainage, roue du jour, défis, niveaux, boutique, classement, thème Arcade retiré des réglages (code conservé, tout le monde en classique).
- **Back-office** : tableau de bord + sauvegarde, clients, tournois, modération, boutique, tables, réglages.

## Décisions techniques à conserver

- Montants internes en **demi-crédits** (`toUnits`/`toCredits`) ; tout mouvement passe par `economy.post` (clé unique, jamais deux fois).
- **Droit de table supprimé** (0 % par défaut, décision de Jacques) ; réactivable avec `BELOTE_TABLE_FEE_PCT`.
- **Lot 1 (29/10) villes/jetons** : Paris 500, Cannes 1 500 (nouvelle, image provisoire), Monaco 5 000, Dubaï 15 000, Las Vegas 50 000 ; **commission** de 10 % sur le gain (`BELOTE_COMMISSION_PCT`) versée dans la **tirelire** du joueur (`wallet.piggy`), plafonnée à 20 000 (`BELOTE_PIGGY_CAP`), l'excédent reste sur le solde ; « Casser la tirelire » prêt mais inactif (achats fermés).
- **Lot 2 (30/10) packs** : Petit 10 000/1,99 €, Moyen 30 000/4,99 €, Grand 65 000/9,99 €, Prestige 140 000/19,99 €, **Royal** (nouveau) 400 000/49,99 € ; Fondateur relevé à 30 000. Étiquette « +N % » et « Meilleure valeur » **calculées** (`economy.packBonuses`, jamais écrites à la main). Écran « Plus de jetons » réordonné : gratuit, Fondateur, packs, **Membre Prestige tout en bas**. Texte légal : rétractation 14 jours (plus « non remboursables en argent »).
- **Lot 3 (30/10) « Il te manque X »** : cadenas sur une ville trop chère (`stakeGrid`, bouton « Débloquer » → boutique) ; écrans « Il te manque » (tables `fundsModal`, objets `shopFundsModal`) réordonnés gratuit d'abord (roue, défis, table moins chère) puis `packSuggest()` (plus petit pack, solde après achat) — fonction commune, réutilisée.
- **Lot 4 (30/10) boutique d'objets** : avatars (10 classiques) gratuits, plus vendus ; catalogue refondu en 24 objets (`src/shop.js`) — tapis/dos/cadre par ville (Paris, Cannes, Monaco, Dubaï, Las Vegas, images provisoires réutilisant les tapis/dos/cadres existants), 3 cadres génériques, 3 effets de victoire, 1 emoji + 2 packs de réactions. Collection ville complète (tapis+dos+cadre) → titre (`progression.js`, règle `unlock.type:"collection"`), via `CITY_COLLECTION` partagé. Page boutique : « Collections par ville » (cartes de progression) + « Autres objets » ; fiche objet avec aperçu (cadre sur avatar, icône d'effet, emojis du pack).
- **Lot 5 (30/10) packs ville, offrir, premier achat doublé** : 3 packs ville (Monaco 4,99 €/30 000+tapis, Dubaï 9,99 €/65 000+tapis, Las Vegas 19,99 €/140 000+tapis, une fois par compte (`once`, refus serveur, masqué une fois acheté), `src/economy.js`, champ `item` sur le pack → objet attribué par `shop.grant()` dans `creditPurchase()`) ; exclus de `packBonuses` (jetons + objet, pas comparable). Après `BELOTE_FIRST_PURCHASE_DOUBLE_AFTER` (31/01/2027 par défaut) : premier achat doublé, une seule fois par compte (`registry.js`, jamais le pack Fondateur). Bouton « Offrir à un ami » dans la fiche objet (`shop.gift()`) : débite l'offreur, attribue l'objet à l'ami choisi parmi ses amis, jamais de jetons transférés, notification avec le petit mot.
- **Cadres de la boutique** : image du cadre posée sur l'avatar (`--frame-img` + `::before` sur `.seat-avatar`, `.me-av`, `.fr-wrap`), visible à table, accueil, profil ; objet équipable acheté = équipé aussitôt. Position/taille de chaque cadre calées sur le trou de son image (mesuré, variables `--fw`/`--fh`/`--fl`/`--ft` par cadre) : sans ça le cadre était décalé par rapport à l'avatar. **Cannes** : tapis bleu ciel `felt-ciel.webp` (`CITY_FELT.cannes`).
- **Tournois payants** : droit d'entrée prélevé au départ sur les seuls joueurs présents ; cagnotte = entrées − part Maison (10–20 %), 70 / 30.
- **Parrainage** versé après 10 parties et e-mail vérifié ; **Gmail normalisé** (points et « + ») ; connexion d'abord à l'adresse exacte.
- **Achats fermés** ; registre `db.purchases` (clé `provider:ref`), reprise des jetons si remboursement/opposition ; plafond mensuel ; **Pack Fondateur** une fois, après 3 parties, jusqu'à `BELOTE_FOUNDER_UNTIL`.
- **Membre Prestige** attribué depuis le back-office (`p.prestige.until`) : jetons du jour avec la roue, cadre/étoile, voix d'annonce ; objets Prestige invalides à la fin de l'abonnement (`progression.shown`).
- Robots : contre sur le seuil de chute 163 − contrat (marge 20, `COUNTER_MARGIN`), surcontre du preneur seulement (V+9, main ≥ contrat + 20, jamais s'il perd la partie sur une chute) ; hausse de 10 = Valet, 9 ou 3 atouts ; 80 = deux As (n'importe où).
- Attente avant robots **15 s** ; « en ligne » = autres joueurs connectés, masqué à 0.
- **Animation des cartes : validée par Jacques le 30/10, ne plus y toucher** (`animateTrick`, `.tcard`/`playIn`, ramassage). Le saut à la pose venait de `playIn` rejoué en fin de vol ; corrigé par la classe `seen` (PR #171). Réglage du 19/12 (durées 440/500 ms, sans rebond, main 280/320 ms, classe `flying`) demandé par Jacques après un bug : validé, ne plus y toucher.
- **Fluidité réseau (nov.)** : WebSocket `permessage-deflate` (seuil 1 Ko, `BELOTE_WS_DEFLATE=0` = retour arrière) ; client sur `/ws?delta=1` = état complet à la connexion puis messages `table` / `player` (si changé) / `lobby` (liste des tables hors table, ≤ 1/s), un client sans `?delta=1` reçoit toujours l'état complet ; `?debug=perf` = mesures ; cartes légères `*-200.webp` (`scripts/build-cards-small.py`, `?v=` dans `cards.js`), villes `-740/-1100/-hd` selon la densité d'écran ; `node scripts/bench-ws.mjs` = mesure du trafic.
- **Apple « jeux d'argent » (déc. 2026)** : classification « Jeu de hasard simulé : Fréquent » (18+) ; Apple refuse désormais tout jeu de hasard simulé venant d'un compte **individuel** (refus du 11/12) ⇒ société avec numéro D-U-N-S + compte développeur **Organisation**, puis transfert de l'appli (fait par Jacques). Jetons sans valeur réelle, achats uniquement via Apple ; ne jamais proposer de lots réels ni de jetons convertibles/revendables.
- **Sans jetons partout (22/12, décision de Jacques)** : mises, roue, achats et tournois payants désactivés ; classement/divisions à la place ; soldes conservés mais inutilisés ; cadre Fondateur offert une fois aux comptes qui avaient des jetons (`p.jetonsMerci`).
- **Diamants (22/12)** : 1 diamant toutes les 10 victoires (`p.diamonds`), séparé du classement ; boutique payée en diamants (`shop.buyDiamonds`, prix `diamondsOf`) ; 12 avatars de Jacques à 2 diamants ; page saison « Soirées parisiennes » retirée. Euros seulement avec accord explicite.
- **Objets en euros (22/12, « ouvre les achats »)** : chaque objet à diamants aussi vendu 0,99–3,99 € (`EURO_OFFERS`, pack 12 avatars 2,99 €), sans jetons, une fois par compte ; bouton seulement là où le paiement marche (Apple sur iPhone, Google sur Android, Stripe sur le site) ; packs de jetons toujours refusés (403). Produits : `docs/PRODUITS-STORES.md`.
- **Stores (22–24/12)** : affichage « 💎 2 ou 0,99 € » ; effet « Pluie d’or » (identifiant Apple `offer_effect_jetons` conservé, non modifiable) ; captures des 37 achats `docs/captures-achats/`, fiche App Store `docs/captures-appstore/`. Apple : v1.1 build 5 + 37 achats soumis le 22/12, « Jeu de hasard simulé » = Aucun, 9 packs jetons retirés. Google : test fermé 12 testeurs/14 jours, puis demande de production ; achats Android actifs seulement avec `GOOGLE_PLAY_PACKAGE` + `GOOGLE_PLAY_SERVICE_ACCOUNT` dans Railway.
- **Android (23/12)** : objets non consommables → le serveur *reconnaît* l'achat Google (`:acknowledge`, jamais `:consume`, qui le rendrait rachetable) ; pas de boutons Apple/Google à la connexion dans l'appli Android (e-mail seulement).
- Écartés par Jacques (ne pas refaire) : explication des annonces des robots, Classique sur les villes, accessibilité (taille du texte, 4 couleurs), tournoi quotidien, ligues, classement par équipe.

## Règles de développement

1. Une branche par sujet → PR GitHub → tests automatiques (`.github/workflows/tests.yml`, unitaires + e2e) verts → fusion **squash** ; Railway déploie `main` automatiquement.
2. Tests avant chaque mise en ligne ; 1–2 tests serveur parfois instables : relancer.
3. **Changement visuel : montrer une capture** (avec le compte rendu).
3b. **Mise en ligne automatique** (consigne de Jacques, 30/10) : une fois le travail fini et testé, fusionner et mettre en ligne sans redemander. Exceptions inchangées : achats, App Store/Google Play, jetons (section 14.2).
4. Textes de l'application et messages **en français**.
5. **CSP stricte** : aucun style en ligne ; styles dynamiques via `style.setProperty` ou classes.
6. **Aucun secret dans le dépôt** (variables Railway uniquement).
7. Les robots sont toujours présentés comme des robots.
8. **Ne jamais toucher** au dépôt `app-jardinage`, au service Postgres ni à l'environnement Railway `production` (application jardin).
9. **Rien sur l'App Store / Google Play sans accord explicite** (PR #64 en attente).
10. Jetons, achats, robots, offres : respecter la section 14 de la doc (lignes rouges 14.2). Achats désactivés (`BELOTE_PURCHASES`) sans accord explicite.
