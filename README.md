# JASAM-ROUTE

PWA pour les conducteurs camerounais : vérifier une infraction **hors ligne**, enregistrer le contrôle (boucle audio de 5 min), déclencher un **SOS** qui envoie l'audio haché et le GPS à un avocat partenaire alerté par **Telegram**.

Documentation complète : [`docs/documentation.md`](docs/documentation.md). Spécifications d'origine : [`apps.md`](apps.md).

## Stack

React 18 + Vite + TypeScript · Tailwind CSS · `vite-plugin-pwa` (Workbox) · Firebase (Auth, Firestore, Cloud Storage, Cloud Functions) · Fuse.js · IndexedDB (`idb-keyval`) · Leaflet/OpenStreetMap · hébergement Cloudflare Pages.

## Démarrage local

```bash
npm install
cp .env.example .env.local     # remplir avec la config Web Firebase
npm run dev                    # http://localhost:5173
```

Sans configuration Firebase, l'app démarre quand même : la recherche, les fiches et l'enregistrement local fonctionnent, les écrans serveur affichent « Serveur non configuré ».

Avec les émulateurs (Java requis) :

```bash
npm --prefix functions install
npm run emulators              # Auth 9099, Firestore 8080, Storage 9199, Functions 5001, UI 4000
# dans .env.local : VITE_USE_EMULATORS=true
```

| Commande | Rôle |
| --- | --- |
| `npm run dev` | serveur de développement |
| `npm run build` | vérification TypeScript + build PWA dans `dist/` |
| `npm test` | tests unitaires (recherche, compétences, chaîne de hash, téléphones) |
| `npm run test:rules` | tests des règles Firestore et Storage, avec émulateurs (Java requis) |
| `npm run icons` | régénère les icônes PNG depuis le logo |

## Mise en production

### 1. Projet Firebase

1. Créer le projet, passer en **plan Blaze** (obligatoire pour Storage et Functions) et créer une **alerte de budget** (ex. 1 $).
2. **Authentication** → activer **Lien e-mail (sans mot de passe)** et **Anonyme**. Ajouter le domaine Cloudflare dans *Domaines autorisés*.
3. **Firestore** : créer la base (mode production). **Storage** : créer le bucket par défaut (région US pour le quota gratuit).
4. Mettre l'ID du projet dans `.firebaserc`.

### 2. Bot Telegram

1. Créer le bot avec [@BotFather](https://t.me/BotFather) et noter le token et le nom d'utilisateur.
2. Secrets et paramètres :

```bash
firebase functions:secrets:set TELEGRAM_BOT_TOKEN
firebase functions:secrets:set TELEGRAM_WEBHOOK_SECRET   # chaîne aléatoire (A-Z, a-z, 0-9, _ -)
```

Au premier `deploy`, la CLI demande `APP_URL` (URL publique de l'app), `ADMIN_EMAILS` (e-mails administrateurs, séparés par des virgules) et `ADMIN_TELEGRAM_CHAT_ID` (facultatif : chat alerté quand aucun avocat n'est disponible). Ces valeurs sont enregistrées dans `functions/.env.<projectId>`.

### 3. Déploiement backend

```bash
npm --prefix functions install
firebase deploy --only firestore,storage,functions
```

Puis brancher le webhook Telegram (URL affichée après le déploiement) :

```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d "url=https://europe-west1-<PROJECT_ID>.cloudfunctions.net/telegramWebhook" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

### 4. Front sur Cloudflare Pages

- Commande de build : `npm run build` · dossier de sortie : `dist`
- Variables d'environnement : toutes les `VITE_*` de `.env.example`
- `public/_redirects` (routes SPA) et `public/_headers` (sécurité, cache, `Permissions-Policy` micro/GPS) sont déjà fournis.
- **Ne pas activer App Check** et laisser `VITE_APPCHECK_SITE_KEY` vide : il pourrait bloquer un SOS (`docs/securite.md`).

### 5. Premier administrateur

1. Se connecter dans l'app avec un e-mail listé dans `ADMIN_EMAILS`.
2. Ouvrir **`/profil#admin`** et cliquer sur « Activer l'accès admin ».
3. Dans **Admin → Infractions** : « Importer la base de départ », faire **valider chaque fiche par un juriste**, puis **Publier**.

## Architecture

```
src/
  legal/        base d'infractions embarquée, moteur de compétences, recherche floue, synchro de la version publiée
  audio/        recorder.ts (boucle 30 s × 10), queue.ts (file IndexedDB), hash.ts (SHA-256 + chaîne)
  sos/          vigilance.ts (session hors composants), uploader.ts (envoi idempotent + reprises)
  lib/          firebase.ts, session.ts (auth), db.ts (Firestore/Storage/Functions), auth.tsx (contexte)
  components/   UI, recherche, fiche 3 blocs, bouton SOS, lecteur de preuve, carte
  routes/       accueil, vigilance, suivi SOS, historique, profil, avocat, admin
functions/src/  sosNotify, telegramWebhook, publishInfractions, verifyLawyer, claimAdmin, deleteMyAccount
firestore.rules · storage.rules · firestore.indexes.json
```

Points clés :

- **Performance** : Firebase (~150 Ko gzip) et Leaflet ne sont chargés qu'à la demande. L'accueil pèse ~95 Ko gzip et fonctionne hors ligne (Service Worker).
- **SOS sans compte** : connexion anonyme silencieuse. Un compte e-mail créé ensuite est rattaché au compte anonyme, ce qui conserve l'historique.
- **SOS hors ligne** : l'identifiant est généré sur le téléphone, et les segments attendent dans IndexedDB. Ils ne sont supprimés qu'après confirmation du fichier **et** du document Firestore. Les reprises sont idempotentes.
- **Preuve** : chaque segment est haché (SHA-256), chaîné au précédent et horodaté par le serveur (`request.time` imposé par les règles). L'espace avocat recalcule les hashes et vérifie la chaîne.
- **Vie privée** : sans SOS, rien ne quitte le téléphone. Le message Telegram ne contient ni nom ni numéro. Seul l'avocat assigné peut lire l'audio, et l'effacement du compte anonymise les SOS.

## Limites connues

- Sur iPhone, l'enregistrement s'arrête si l'écran est verrouillé. L'app garde l'écran allumé (Wake Lock) et le rappelle à l'utilisateur.
- Les montants et références de la base de départ sont **à valider par un juriste** : chaque fiche affiche un avertissement tant que `valide` est faux.
