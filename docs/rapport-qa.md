# Rapport QA : JASAM-ROUTE (étape 8)

## 0. Version Cloudflare (2026-12-28)

Le reste du rapport (parties 1 à 6) décrit la version Firebase, gardée pour l'historique. Essais faits en local : simulateur officiel de Cloudflare, faux Telegram, Chrome avec micro simulé. **Aucun essai en ligne, sur un vrai téléphone ni avec le vrai bot.**

| Contrôle | Résultat |
|---|---|
| Types (application et serveur), version de production | Réussi |
| `npm test` | 385 réussis |
| `npm run test:worker` | 118 réussis |
| `npm run test:e2e` | 46 essais : 45 réussis, 1 défaut connu reproduit (A1) |
| `wrangler dev` et `wrangler deploy --dry-run` | Réussi, sans R2 pour le premier |

| Anomalie | État |
|---|---|
| A1 / C1 : ancien SOS non terminé qui masque « Nouveau contrôle » | **Ouvert, critique**, décision D13 |
| A2 / I3 : comptes anonymes en double, audio refusé | Corrigé, essais passés |
| A3 : suivi inaccessible si le réseau tombe à la première visite | Corrigé, essai passé |
| A4 : numéro sous deux formats | Ouvert, mineur |
| I1 : audio perdu si le stockage est plein puis l'application tuée | Corrigé. Le premier test écrit passait aussi sans la correction ; refait, il échoue bien sans elle |
| C8 : données des SOS ouverts visibles des avocats | Corrigé par le serveur |

**Avis : pas de pilote tant que A1 est ouvert et que le protocole de la partie 5 n'est pas fait.**

Date : 2026-12-28. Code testé : `ae5ce30`, plus les tests E2E ajoutés ensuite. Émulateurs locaux, projet fictif `demo-jasam-route`, Chrome avec micro simulé, écran 360 x 640 pour le conducteur. Aucun essai sur un vrai téléphone ni sur un vrai projet Firebase.

**Avis : pas de pilote en l'état.** A1 et A2 sont à corriger d'abord, puis règles B (S11) et essais sur téléphones.

## 1. Résultats

| Contrôle | Résultat |
|---|---|
| Types (application et fonctions) | Réussi |
| `npm test` | 490 réussis |
| `npm run test:rules` | 62 réussis, Storage compris |
| Build | Réussi |
| `npm run test:e2e` | 45 essais : 41 réussis, 3 défauts connus reproduits (A1, A2, A3), 1 échec (deux onglets, A2) |

Les défauts connus sont marqués `test.fail()` : l'essai est compté « réussi » tant que le défaut existe et échoue une fois corrigé ; retirer alors la marque. L'essai « deux onglets » a reçu cette marque après la série, une fois sa cause établie ; la série n'a pas été relancée depuis.

Corrections faites dans les essais eux-mêmes, écrits le 27 et le 28 : « REC » trouvait aussi « rechargée » ; un texte présent deux fois ; format attendu du numéro (voir A4) ; US-02.4 prépare désormais le service worker (le cas sans préparation est devenu A3).

## 2. Anomalies

### A1. Critique : un ancien SOS non terminé masque le nouveau contrôle (revue C1), reproduit
- **Étapes** : SOS, fermer l'application sans « Terminer », clore le dossier côté serveur, rouvrir.
- **Obtenu** : ni « Début de contrôle » ni « Nouveau contrôle » sur l'accueil.
- **Où** : `src/sos/vigilance.ts`, `src/routes/Home.tsx`, `src/routes/Vigilance.tsx`. Dépend de la décision D13.
- **Agents** : backend-developer, frontend-developer.

### A2. Critique : deux comptes anonymes créés, audio du SOS refusé (revue I3), reproduit
- **Un onglet, réseau lent** : SOS lancé pendant la première connexion : 2 créations de compte au lieu d'une. L'audio est passé lors de l'essai ; la perte dépend de l'ordre des réponses.
- **Deux onglets, premier usage hors ligne** : au retour du réseau, un seul segment arrive. Les suivants sont refusés à chaque nouvel essai (`storage/unauthorized`), pendant toute l'observation (plus de 75 s). L'écran affiche « 1/3 segments envoyés » et « Alerte non confirmée ». En ligne dès le départ, les deux onglets fonctionnent.
- **Cause** : deux `signInAnonymously` concurrents ; le SOS appartient à un compte, l'onglet qui enregistre en utilise un autre. Établie d'après les refus observés et le code, sans relevé des deux identifiants.
- **Où** : `src/lib/session.ts` (`ensureUser`). Partager la promesse en cours ne suffit pas : il faut aussi un verrou entre onglets (`navigator.locks`).
- **Agent** : backend-developer.

### A3. Importante : suivi du SOS inaccessible si le réseau tombe à la première visite
- **Étapes** : première ouverture, contrôle, SOS, coupure du réseau, « Suivre le SOS ».
- **Obtenu** : « Cette page n'est pas encore disponible hors ligne », avec un bouton qui interromprait l'enregistrement. L'enregistrement continue et un SOS lancé juste après la coupure part bien au retour du réseau (essai réussi).
- **Où** : `src/App.tsx` (page chargée à la demande), `vite.config.ts` (le service worker ne contrôle pas la première page). Piste : charger la page de suivi dès le début du contrôle.
- **Agent** : frontend-developer.

### A4. Mineure : numéro enregistré sous deux formats
Saisi avant le SOS : `699000111` ; ajouté après : `+237699112233`. L'affichage et l'appel ajoutent l'indicatif. Où : `src/lib/driverInfo.ts`. Agent : backend-developer.

Restent aussi ouverts I1 (copie de secours effacée trop tôt) et les points mineurs de `docs/revue-code.md`, non reproduits ici.

## 3. Critères d'acceptation vérifiés dans le navigateur

| Story | Vérifié | Non vérifié dans le navigateur |
|---|---|---|
| US-01 | 1, 2, 4, 6, 7, 8 (micro absent ou occupé), 9 | 3 (vibration), 5, navigateur non compatible |
| US-02 | 2 à 8 ; 9 (micro coupé) | 1 et 10, non ciblés |
| US-03 | 3, 5, 8 ; 4 sur le suivi du SOS | 1, 2, 6, 7 non ciblés |
| US-04 | 1 (sauf maintien des 10 segments), 2 à 5 | 6 : téléphones réels |
| US-05 | 1, 4, 5 | 3 et 6 : couverts par les tests de règles |
| US-06 | | Tout : micro et GPS réels nécessaires |
| US-07 | 1, 2 (durée), 4 (clavier) | 3 (clavier ouvert), 5, lecteur d'écran |
| US-08, US-09 | | Contrastes, tailles et ordre des écrans non mesurés |
| US-10 | 1 à 4 | 5 non mesuré |

« Non vérifié » ne veut pas dire « non testé » : une partie est couverte par les tests unitaires, non rapprochés ici critère par critère.

## 4. Sécurité et avocats (S12)

Réussis : alerte de la ville seulement et message sans numéro ; prise simultanée (un seul gagnant) ; prise hors ligne jamais mise en attente ; avocat retiré (dossier libéré, accès coupé) ; demande d'un autre avocat et délai affiché ; suppression du compte ; pages réservées ; six fonctions réservées refusées sans session et à un conducteur ; rôle et fiche avocat non modifiables ; webhook refusé sans secret ; SOS d'un ancien client ; texte hostile affiché sans être exécuté.

Limite connue : tant que les règles B ne sont pas en place, un avocat validé peut lire les données personnelles des SOS ouverts (C8).

## 5. Protocole manuel (à faire : 1 Android d'entrée de gamme en 3G, 1 iPhone)

1. Installer l'application, autoriser micro et GPS, noter le temps avant l'enregistrement.
2. Contrôle de 6 min, écran allumé, puis « Terminer » : audio effacé.
3. SOS en 3G : heure d'arrivée chez l'avocat, écoute de l'audio, « Intégrité vérifiée ».
4. Mode avion, SOS, attendre 1 min, réseau rétabli : un seul dossier, aucun segment manquant.
5. Pendant un contrôle : appel entrant, écran verrouillé, autre application. Noter ce qui est capté et affiché.
6. Fermer l'application de force pendant un contrôle, rouvrir, « Reprendre », SOS.
7. Lire l'écran en plein soleil ; parcourir contrôle et SOS avec TalkBack ou VoiceOver.
8. L'avocat ouvre sur iPhone un audio enregistré sur Android, et inversement.

## 6. Non vérifié

Vrai projet Firebase (index, droits, délais), vrai Telegram, envoi d'e-mails, Safari et Firefox, performance, stockage plein dans un navigateur réel.
