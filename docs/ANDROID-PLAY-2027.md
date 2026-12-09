# Google Play — exigences de février 2027 (rapport du 09/12/2026)

## Exigences réelles (sources Google)
- **Mémoire utilisée** (RSS anonyme + swap/zRAM), nouvelle mesure Android vitals « à partir de février 2027 » ; seuils selon la RAM de l'appareil et l'état du processus. Dépassement : moindre visibilité + avertissement sur la fiche. https://developer.android.com/topic/performance/vitals/memory-usage · https://support.google.com/googleplay/android-developer/answer/9844486
- **Mémoire des images (bitmaps)** : même date ; seuils lus partiellement (~200 Mo / 400 Mo), à confirmer sur la page d'aide.
- **Optimisation du code DEX** : mesurée par Play (https://developer.android.com/google/play/vitals/code-optimization). Les chiffres « > 10 Mo (app) / > 50 Mo (jeu) ⇒ 25 % » viennent de blogs, pas de Google. **Date exacte « 15 février 2027 » : aucune source officielle trouvée.**
- **Pages mémoire 16 Ko** : obligatoires pour les mises à jour (API 35+) ; une app 100 % Java/Kotlin est compatible. https://developer.android.com/guide/practices/page-sizes
- **API cible** : 36 exigée depuis le 31/08/2026 pour nouvelles apps et mises à jour (le projet vise déjà 36).
- **AAB** : obligatoire depuis 2021, rien de nouveau.

## Mesures du jeu (WebView = la quasi-totalité de la mémoire)
Chromium, profil Android entrée de gamme (412×915, DPR 2,625, CPU ÷4), 6 min de parties automatiques (8 donnes) :
- Tas JavaScript : 2,0 → 3,3 Mo puis **stable** ; nœuds DOM 440–750 (oscillent, ne montent pas) ; écouteurs d'événements **stables** (32) ; documents 5 ; **0 erreur**.
- RSS anonyme du processus de rendu : 62 → 77 Mo puis **plateau**. **Aucune fuite mémoire détectée.**
- Images décodées : 32 cartes en 400 px = **29,6 Mo** sur écran haute densité (7,4 Mo en 200 px), fond de table 6,3 Mo, tapis ~2,4 Mo : environ **40 Mo**, loin des seuils annoncés.

## Projet Android (branche `mobile-ios-prep`, `mobile/android`)
- Coquille Capacitor 7.6 (Java/Kotlin) qui charge le site ; modules : Firebase Messaging, social login (Capgo), achats (Capgo), App, SplashScreen, StatusBar.
- `targetSdk 36`, `compileSdk 36`, `minSdk 24` : conformes.
- **R8 désactivé** (`minifyEnabled false`, `proguard-android.txt`) : aucun rétrécissement ni obfuscation. Taille DEX **non mesurée** (SDK Android non téléchargeable dans l'environnement cloud) ; estimation 8–15 Mo sans R8 à cause de Firebase et des modules de connexion, donc potentiellement au-dessus du seuil « 10 Mo app » si celui-ci est confirmé.

## Corrections proposées (à faire et tester sur le Mac, pas encore appliquées)
`mobile/android/app/build.gradle`, bloc `release` :
```
minifyEnabled true
shrinkResources true
proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
```
`proguard-rules.pro` : garder les numéros de ligne pour les rapports de plantage
```
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
```
(Capacitor, Firebase et les modules Capgo fournissent leurs propres règles R8 ; si un module casse, ajouter `-keep class <paquet>.** { *; }` pour ce module.)

Vérifications après build (`./gradlew bundleRelease`) :
1. Taille DEX avant/après : `unzip -l app-release.aab | grep dex` (objectif ≥ 25 % de réduction).
2. Pages 16 Ko : `bundletool` ou l'APK Analyzer d'Android Studio (aucune bibliothèque native non alignée).
3. Tests sur appareil : connexion e-mail et Google, notifications, achat de test, partie complète.
4. Play Console → Android vitals : surveiller « mémoire » et « optimisation du code » après publication.

## Optimisation possible du jeu (non appliquée, accord de Jacques requis)
- Sur les appareils à peu de mémoire (`navigator.deviceMemory ≤ 2`), précharger les cartes en 200 px au lieu de 400 px : −22 Mo d'images décodées, cartes un peu moins nettes.
