# Checklist avant chaque soumission à Apple

À remplir à chaque nouvelle soumission (build ou changement de fiche). Ne rien soumettre sans l'accord de Jacques.

## 1. Tests sur iPad ET iPhone (build TestFlight, pas le simulateur seul)
- [ ] App **désinstallée puis réinstallée** (état propre).
- [ ] **Compte de démo** : connexion fonctionnelle (identifiants dans les notes pour la revue, jamais dans le dépôt).
- [ ] **Connexion par e-mail** et **Sign in with Apple** : les deux aboutissent, sans retour à l'écran de connexion.
- [ ] **Partie complète** (gratuite, puis avec jetons si possible) jusqu'au résultat.
- [ ] **Boutique** : les packs affichent **le prix fourni par Apple** (devise du joueur), jamais un prix en euros écrit en dur ; aucun « ≈ x € » à côté des jetons ; aucune mention d'un paiement sur le site.
- [ ] **Achat test en sandbox** (compte testeur Apple) : jetons crédités, solde mis à jour. Côté serveur, `APPLE_IAP_SANDBOX=on` (à conserver ensuite : voir section 3).
- [ ] **Photo de profil** : « Prendre une photo » et « Choisir dans la photothèque » (clés caméra/photos dans Info.plist).
- [ ] **Suppression du compte** depuis les réglages.
- [ ] **Fermer puis rouvrir** l'app (session conservée), et mise en arrière-plan pendant une partie.
- [ ] **Wi-Fi puis 4G/5G**, et perte de réseau brève pendant une partie.
- [ ] Format iPad (portrait et paysage) : aucun élément coupé ni plantage.

## 2. Règles Apple à revérifier
- [ ] **Classification d'âge** : « Simulation de jeux de hasard » = **Fréquent** (18+), « Jeux de hasard » (argent réel) = Non, toutes les nouvelles questions renseignées.
- [ ] **Compte** : Apple peut exiger une organisation pour les apps de jeux d'argent (réponse du 09/12/2026 à suivre).
- [ ] **Confidentialité** : étiquettes de confidentialité de l'app à jour ; politique en ligne (`/confidentialite`) ; manifeste de confidentialité présent.
- [ ] **Achats intégrés** : chacun des packs existe dans App Store Connect avec prix, capture d'écran de revue, et est **ajouté à la version soumise** (page de la version > « Achats intégrés et abonnements »).
- [ ] **Aucun paiement hors Apple** visible dans l'app iOS (règle 3.1.1) ; pas de prix en dur, pas de lien d'achat sur le site.
- [ ] **Jetons** : texte visible « sans valeur réelle, non échangeables contre argent ou lots, non transférables » (boutique, CGU, aide).
- [ ] **Captures d'écran iPad** à jour (tailles exigées par App Store Connect) et fiche (nom, sous-titre, description) cohérente avec l'app.
- [ ] **Notes pour la revue** : compte de démo, étapes pour tester l'achat, explication « jetons virtuels, pas d'argent réel ».
- [ ] **Assistance** (`/assistance`) et **suppression de compte** accessibles en ligne.
- [ ] Après soumission : relever le statut dans « Vérification de l'app » ; ne répondre à Apple qu'après relecture du message.

## 3. Après approbation (rappel)
1. **Ne PAS repasser `APPLE_IAP_SANDBOX` à `off`** : Apple teste chaque mise à jour en Sandbox, des achats refusés = refus de la mise à jour. À la place (à faire APRÈS l'approbation, pas avant) :
   - n'accepter les achats Sandbox que pour une **liste de comptes de test**, ou les **marquer dans le back-office** (pour qu'ils ne comptent pas comme du vrai chiffre d'affaires) ;
   - ajouter l'**`appAccountToken`** (identifiant du joueur) à l'achat côté app, et ne créditer que ce joueur côté serveur (aujourd'hui l'achat est crédité au compte qui envoie la transaction en premier).
2. Changer le mot de passe du compte de test et `BELOTE_ADMIN_KEY`.
3. Révoquer la clé API App Store Connect `NY5Q3244H9` et supprimer son `.p8`.
4. Retirer le mode diagnostic (5 touches sur le logo).
