# Documentation de JASAM-ROUTE

Mise à jour : 2026-12-28. Éditeur : JASAMTECH.

Ce document explique à quoi sert l'application, comment l'utiliser selon son rôle, comment elle fonctionne et comment l'installer, la tester et la mettre en ligne.

> **L'application n'est pas prête pour un pilote.** Le développement est en cours et rien de la nouvelle version n'est déployé. La partie 10 liste ce qui manque.

## Sommaire

1. [L'application en bref](#1-lapplication-en-bref)
2. [Guide du conducteur](#2-guide-du-conducteur)
3. [Guide de l'avocat](#3-guide-de-lavocat)
4. [Guide de l'administrateur](#4-guide-de-ladministrateur)
5. [Fonctionnement technique](#5-fonctionnement-technique)
6. [Données et sécurité](#6-données-et-sécurité)
7. [Installation et développement](#7-installation-et-développement)
8. [Mise en ligne](#8-mise-en-ligne)
9. [Exploitation et dépannage](#9-exploitation-et-dépannage)
10. [État actuel et limites](#10-état-actuel-et-limites)
11. [Lexique et autres documents](#11-lexique-et-autres-documents)

---

## 1. L'application en bref

JASAM-ROUTE aide les conducteurs au Cameroun pendant un contrôle routier. C'est une application web : elle s'ouvre avec un lien et peut être ajoutée à l'écran d'accueil, sans passer par un magasin d'applications.

| Fonction | Ce qu'elle apporte |
|---|---|
| **Vérifier une infraction** | Montant de l'amende, droits de l'agent et phrase à dire, même sans réseau |
| **Enregistrer le contrôle** | Garde en permanence les 5 dernières minutes d'audio |
| **SOS** | Un appui de 3 secondes envoie l'audio et la position, et alerte des avocats |
| **Dossier de preuve** | Audio découpé en segments, chacun protégé par une empreinte numérique |

**Trois rôles**

| Rôle | Ce qu'il fait | Compte |
|---|---|---|
| Conducteur | Vérifie, enregistre, lance un SOS | Facultatif, même pour un SOS |
| Avocat | Reçoit les alertes, prend un dossier, écoute l'audio, rappelle | Telegram, puis validation par JASAMTECH |
| Administrateur | Gère les infractions et les avocats | Telegram, identifiant inscrit dans la configuration du serveur |

---

## 2. Guide du conducteur

### Avant de prendre la route

1. Ouvrez le lien de l'application, puis ajoutez-la à l'écran d'accueil (page « Installer l'app ») :
   - Android, avec Chrome : menu ⋮, puis « Installer l'application » ;
   - iPhone, avec Safari (iOS 16.4 ou plus) : « Partager », puis « Sur l'écran d'accueil ».
2. Testez le micro. Le téléphone demandera l'autorisation à ce moment-là, et non devant l'agent.
3. Dans **Profil**, renseignez votre numéro pour que l'avocat puisse vous rappeler. La ville est facultative : sans elle, un SOS alerte les avocats de tout le Cameroun.

### Pendant un contrôle

1. Appuyez sur **Début de contrôle**, puis démarrez l'enregistrement.
2. **Ne verrouillez pas le téléphone.** L'application garde l'écran allumé ; s'il se verrouille, l'enregistrement peut s'arrêter, surtout sur iPhone.
3. Cherchez le motif annoncé, par exemple « extincteur ». La fiche indique ce que dit la loi, ce que l'agent peut faire et quoi dire. Si vous indiquez qui vous contrôle, l'application signale quand cet agent n'est pas compétent.
4. Le **mode discret** affiche un écran noir. Touchez-le pour revenir.

### Lancer un SOS

Appuyez **3 secondes** sur SOS.

- Le SOS part tout de suite, sans attendre l'audio ni le GPS.
- Les 5 dernières minutes d'audio suivent, puis chaque nouveau segment de 30 secondes.
- Sans réseau, tout est gardé sur le téléphone et part au retour de la connexion.
- Si le GPS est refusé, le SOS part quand même.

L'écran **Suivi du SOS** affiche les étapes :

| Étape | Signification |
|---|---|
| SOS envoyé | Le serveur l'a bien reçu |
| Avocats alertés | Au moins un message est parti ; cela ne prouve pas qu'il a été lu |
| Alerte non confirmée | Le serveur n'a pas confirmé l'alerte après 60 secondes |
| Un avocat a pris votre dossier | Son nom et son numéro s'affichent |
| L'avocat écoute l'audio | Il a ouvert le dossier |

### Terminer

Appuyez sur **Terminer**. Sans SOS, l'audio est effacé du téléphone et rien n'a été envoyé. Avec un SOS, les segments restants finissent de partir.

### Si l'application se ferme pendant un contrôle

L'audio est sauvegardé sur le téléphone toutes les 5 secondes environ. À la réouverture, l'application propose de reprendre, de lancer un SOS avec l'audio retrouvé, ou de terminer. L'enregistrement ne reprend jamais tout seul.

Sans action de votre part, cet audio n'est plus utilisable après **24 heures**. Si l'application reste fermée, il est effacé à l'ouverture suivante. Si un SOS avait déjà été lancé, l'audio restant est envoyé même après ce délai.

---

## 3. Guide de l'avocat

### S'inscrire

1. Page **Connexion** : ouvrez le bot Telegram et appuyez sur « Démarrer ». Il envoie un code, valable 10 minutes et une seule fois. Saisissez-le dans l'application.
2. Dans **Profil**, remplissez la demande d'avocat : nom, numéro, ville, barreau.
3. Attendez la validation de JASAMTECH.
4. Activez votre disponibilité. Les alertes arrivent dans la même conversation Telegram : ne bloquez pas le bot.

Ne donnez jamais ce code : il ouvre votre compte.

### Qui reçoit une alerte ?

1. Les avocats validés et disponibles de la ville du conducteur, si elle est connue.
2. Tous les autres avocats disponibles du Cameroun si aucun message n'a pu être envoyé dans cette ville, ou si la ville est inconnue.

Le message Telegram contient un lien vers le dossier, sans nom ni numéro du conducteur.

### Traiter un SOS

1. Le tableau **SOS** affiche la ville, l'heure, le type d'agent et, le cas échéant, « Alerte nationale ». Aucune donnée personnelle n'y figure.
2. Appuyez sur **Je prends**. Le premier avocat obtient le dossier.
3. Le dossier complet s'ouvre : nom, numéro, plaque, position, audio.
4. Écoutez, puis appelez le conducteur. L'application vérifie les empreintes de l'audio et signale les coupures.
5. Vos notes ne sont lisibles que par vous.
6. Appuyez sur **Clore le dossier** quand il est terminé. **La clôture est définitive.**

### Si vous ne pouvez pas suivre un dossier

Remettez-le à disposition : l'alerte repart vers les autres avocats. Vous ne pourrez plus reprendre ce SOS.

L'équipe JASAMTECH est prévenue quand un avocat a 3 dossiers pris et non ouverts depuis plus de 10 minutes. Un avocat retiré perd immédiatement l'accès à tous ses dossiers, anciens compris, et ses dossiers en cours sont remis à disposition.

---

## 4. Guide de l'administrateur

### Devenir administrateur

1. Écrivez `/start` au bot : il donne votre identifiant Telegram, un nombre. Il doit figurer dans `ADMIN_TELEGRAM_IDS` (`docs/deploiement.md`).
2. Connectez-vous, ouvrez `/profil#admin`, puis « Activer l'accès admin ».

Protégez ce compte Telegram par une validation en deux étapes : qui y accède devient administrateur. Retirer le nombre de `ADMIN_TELEGRAM_IDS` et redéployer coupe l'accès.

### Gérer les infractions

1. **Admin → Infractions** : importez la base de départ, puis ajoutez ou modifiez des fiches.
2. Faites valider chaque fiche par un juriste. Une fiche non validée affiche un avertissement.
3. Appuyez sur **Publier**. Les téléphones reçoivent la nouvelle version lorsqu'ils ont du réseau.

La base de départ contient **16 fiches, dont aucune n'est validée**.

### Gérer les avocats

- Vérifiez l'inscription au barreau avant de valider une demande.
- Retirer un avocat coupe son accès et remet ses dossiers en cours à disposition.

### Suivre les SOS

- Un administrateur peut remettre un dossier à disposition ou clore un faux SOS, depuis la page du dossier.
- Il n'écoute l'audio que s'il prend lui-même le dossier.
- Il ne peut pas lire les profils des conducteurs.
- Les administrateurs sont prévenus sur Telegram quand aucun avocat n'est joint, quand des dossiers restent sans réponse et à partir de 20 SOS en une heure. Aucun seuil ne bloque un SOS.

---

## 5. Fonctionnement technique

### Vue d'ensemble

```mermaid
flowchart LR
  C[Téléphone du conducteur] -->|SOS, position, audio| W[Worker Cloudflare]
  W --> D[(Base D1)]
  W -->|alerte| T[Bot Telegram]
  T --> A[Avocat]
  A -->|prend le dossier, écoute| W
  W -->|suivi en direct| C
```

| Élément | Technologie |
|---|---|
| Application | React 18, Vite, TypeScript, Tailwind CSS |
| Hors ligne et installation | `vite-plugin-pwa` |
| Recherche | Fuse.js, base d'infractions embarquée |
| Stockage sur le téléphone | IndexedDB (audio), `localStorage` (numéro et ville) |
| Serveur et hébergement | Cloudflare Workers, validation des entrées avec Zod |
| Données et audio | Cloudflare D1 ; R2 facultatif pour l'audio |
| Suivi en direct | Durable Object (WebSocket) ; relecture toutes les 20 secondes s'il est coupé |
| Alertes et connexion | Bot Telegram |
| Carte | Leaflet et OpenStreetMap |

`CLAUDE.md` décrit encore Next.js. Les choix réels sont dans `docs/architecture.md` (ADR-001 et ADR-009).

### Organisation du code

| Dossier | Contenu |
|---|---|
| `src/routes/` | Pages, dont `lawyer/` et `admin/` |
| `src/components/` | Éléments d'interface |
| `src/legal/` | Infractions, compétences des agents, recherche |
| `src/audio/` | Enregistreur, sauvegarde du contrôle, file d'envoi, empreintes |
| `src/sos/` | Session de contrôle, SOS, envoi, états affichés |
| `src/lib/` | Requêtes au serveur, suivi en direct, compte, profil local |
| `worker/src/` | Serveur |
| `worker/migrations/` | Schéma de la base |
| `worker/test/`, `tests/e2e/` | Tests du serveur et parcours complets |

### Pages

| Adresse | Page | Accès |
|---|---|---|
| `/` | Accueil et recherche | Tous |
| `/infraction/:slug` | Fiche d'infraction | Tous |
| `/vigilance` | Contrôle en cours | Tous |
| `/sos/:id` | Suivi d'un SOS | Conducteur du SOS |
| `/historique` | Contrôles et SOS | Tous |
| `/connexion` | Connexion par code Telegram | Tous |
| `/profil` | Profil, demande d'avocat, compte | Tous |
| `/installer` | Aide à l'installation | Tous |
| `/avocat`, `/avocat/dossier/:id` | Tableau et dossier | Avocat, admin |
| `/admin` | Infractions et avocats | Admin |

### Parcours de l'audio

1. L'enregistreur crée des segments de 30 secondes et garde les 10 derniers.
2. Toutes les 5 secondes, le segment en cours est copié dans IndexedDB.
3. Au SOS, les segments passent dans la file d'envoi. Chacun reçoit une empreinte SHA-256 et celle du segment précédent.
4. Le SOS et la position partent séparément de l'audio, qui peut être plus long à envoyer.
5. Un segment est supprimé du téléphone seulement quand le serveur l'a confirmé.
6. Si le stockage du téléphone est plein, la copie de secours est gardée jusqu'à l'envoi ; après une fermeture brutale, elle remet l'audio en file à la même place.

**Ce que prouve l'empreinte** : toute modification de l'audio envoyé, ou de l'ordre des segments, est détectable. Elle ne prouve pas l'heure du téléphone ni la durée déclarée. La valeur juridique de l'enregistrement reste à confirmer par un juriste.

### Serveur

| Adresse | Rôle |
|---|---|
| `/api/sos/…` | Créer et suivre un SOS, envoyer et lire l'audio, prendre, rendre, clore, notes |
| `/api/board` | Tableau des SOS ouverts, sans données personnelles |
| `/api/me`, `/api/profile`, `/api/login`, `/api/logout`, `/api/account` | Compte |
| `/api/lawyer` | Fiche de l'avocat |
| `/api/admin/…` | Avocats, infractions, publication |
| `/api/telegram` | Messages reçus par le bot, protégés par un secret |
| `/api/live` | Suivi en direct : signale seulement « quelque chose a changé » |

Chaque minute, une tâche reprend les alertes interrompues et surveille les dossiers sans réponse et l'afflux de SOS.

Les seuils réglables sont dans `worker/src/limits.ts` : 10 minutes entre deux demandes d'un autre avocat par le conducteur, 10 minutes avant qu'un dossier soit « sans réponse », 3 dossiers et 20 SOS par heure pour prévenir l'équipe. Une alerte contacte au plus 20 avocats, tirés au hasard parmi les disponibles (`worker/src/alerts.ts`), à cause des limites de l'offre gratuite.

---

## 6. Données et sécurité

### Où sont les données

| Emplacement | Contenu |
|---|---|
| Téléphone | Jeton du compte, numéro et ville, historique des contrôles, audio en cours ou en attente d'envoi |
| `users`, `sessions`, `login_codes` | Comptes ; les jetons et les codes n'y sont que sous forme d'empreinte |
| `lawyers` | Fiches des avocats |
| `sos`, `sos_excluded` | SOS, et avocats écartés de chacun |
| `chunks` | Empreinte et description de chaque segment ; modification refusée par la base |
| `audio_blobs`, ou R2 | Audio |
| `notes` | Notes des avocats |
| `infractions`, `kv` | Base légale, version publiée, état interne |
| `audit` | Trace des prises, remises à disposition et retraits |

### Qui voit quoi

| Donnée | Conducteur | Avocat | Admin |
|---|---|---|---|
| Profil conducteur | Le sien | Non | Non |
| SOS ouvert, données personnelles | Le sien | Après la prise | Oui |
| Audio | Le sien | Dossier assigné | S'il prend le dossier |
| Notes de l'avocat | Non | Les siennes | Non |

Le serveur vérifie ces droits à chaque demande, avec le rôle relu dans la base : un avocat retiré perd l'accès aussitôt. Les données personnelles d'un SOS ouvert ne sont jamais envoyées aux avocats.

### Principes

- **Rien ne bloque ni ne retarde un SOS**, même anonyme ou envoyé par une ancienne version.
- Sans SOS, aucun audio ne quitte le téléphone.
- L'audio envoyé ne peut être ni remplacé ni supprimé par une application.
- Les secrets Telegram restent sur le serveur.

### Suppression du compte

Le nom, le numéro, la plaque, la position et le lien avec le compte sont retirés des SOS. Les SOS encore ouverts sont clos ; un dossier déjà suivi reste ouvert et l'avocat est prévenu.

**L'audio, la ville et les notes de l'avocat sont conservés** en attendant l'avis d'un juriste. Aucune durée de conservation n'est encore fixée. Les fichiers déjà téléchargés et les messages Telegram ne peuvent pas être effacés par l'application.

---

## 7. Installation et développement

Voir le `README.md` : démarrage, commandes et essais. Tout ce qui commence par `VITE_` est visible par le public : n'y mettez jamais un secret.

---

## 8. Mise en ligne

La procédure complète est dans `docs/deploiement.md`.

---

## 9. Exploitation et dépannage

| Problème | À vérifier |
|---|---|
| « Serveur non configuré » | `VITE_SERVER` ne doit pas valoir `off` ; reconstruire l'application |
| Micro refusé | Autorisation du navigateur ; site en HTTPS |
| L'enregistrement s'arrête | Écran verrouillé, appel entrant ou autre application utilisant le micro |
| SOS en attente | Connexion ; laisser l'application ouverte |
| Aucun avocat alerté | Avocats validés, et disponibles ; journaux du serveur |
| Un avocat ne reçoit rien | Bot non bloqué, disponibilité activée |
| « Je prends » refusé | Dossier déjà pris, fiche non validée, ou avocat écarté de ce SOS |
| Le conducteur ne peut pas demander un autre avocat | Attendre 10 minutes entre deux demandes |
| Le bot ne répond pas | Relancer `npm run setup:telegram` ; `APP_URL` exact dans `wrangler.jsonc` |
| Nouvelle version non proposée | Contrôle en cours : la mise à jour attend sa fin |

Les journaux du serveur se lisent avec `npx wrangler tail`.

---

## 10. État actuel et limites

### Reste à faire avant un pilote

| Sujet | État au 2026-12-28 |
|---|---|
| Écran « audio récupéré » après une fermeture | Fait, à essayer sur de vrais téléphones |
| Numéro ajouté ou corrigé après un SOS | Fait, à essayer hors ligne sur téléphone |
| Bouton « Demander un autre avocat » pour le conducteur | Fait, essayé dans le simulateur |
| Connexion et alertes par Telegram | Faites, à essayer avec le vrai bot |
| Ancien SOS non terminé qui masque « Nouveau contrôle » | **Défaut critique ouvert**, décision D13 attendue |
| Tests complets sur de vrais téléphones, dont un iPhone | À faire |
| Mise en ligne | À faire (`docs/deploiement.md`) |
| Validation des 16 fiches d'infraction par un juriste | À faire |
| Consentement, légalité de l'enregistrement, durées de conservation | Juriste à désigner |

Le suivi détaillé est dans `docs/avancement.md`.

### Limites connues

- Un téléphone verrouillé peut interrompre l'enregistrement.
- Environ 5 secondes d'audio peuvent être perdues si l'application se ferme brutalement.
- L'audio d'un contrôle est présent sur le téléphone : il peut être consulté si l'appareil est saisi déverrouillé.
- Une alerte envoyée ne garantit pas qu'un avocat réponde.
- L'application est en français uniquement.

---

## 11. Lexique et autres documents

| Terme | Sens |
|---|---|
| PWA | Application web que l'on peut installer sur le téléphone |
| Segment | Morceau d'audio de 30 secondes |
| Empreinte (SHA-256) | Code calculé à partir d'un fichier ; il change si le fichier change |
| Prise en charge | Moment où un avocat accepte un SOS |
| Worker | Programme serveur exécuté par Cloudflare |
| D1, R2 | Base de données et stockage de fichiers de Cloudflare |

| Document | Contenu |
|---|---|
| `README.md` | Démarrage rapide |
| `apps.md` | Spécifications d'origine |
| `docs/brief.md`, `docs/specs-fonctionnelles.md` | Besoin et fonctionnalités |
| `docs/direction-artistique.md` | Apparence et parcours |
| `docs/architecture.md`, `docs/modele-donnees.md` | Conception technique |
| `docs/securite.md` | Règles d'accès, risques, décisions |
| `docs/deploiement.md` | Mise en ligne, surveillance, retour arrière |
| `docs/avancement.md` | Suivi et décisions |
