# JASAM-ROUTE — Spécifications & Stack (version Web / PWA)

> **Éditeur** : JASAMTECH · **Contexte** : Cameroun (Douala d'abord) · Code CEMAC · Police · Gendarmerie · CUD
> **Format** : **une seule application web**, installable sur le téléphone (PWA), pas d'app store.
> **Budget** : 0 F CFA · **Équipe visée** : 1 à 2 développeurs · **MVP** : ~6 semaines

---

## Sommaire

1. [Pourquoi une PWA](#1-pourquoi-une-pwa)
2. [Le produit en bref](#2-le-produit-en-bref)
3. [Scénario utilisateur](#3-scénario-utilisateur)
4. [Fonctionnalités du MVP](#4-fonctionnalités-du-mvp)
5. [Écrans](#5-écrans)
6. [Moteur de règles légal](#6-moteur-de-règles-légal)
7. [Architecture](#7-architecture)
8. [Enregistrement audio sur le web](#8-enregistrement-audio-sur-le-web)
9. [Stack 100 % gratuite](#9-stack-100--gratuite)
10. [Base de données](#10-base-de-données)
11. [Sécurité & conformité](#11-sécurité--conformité)
12. [Limites du web & contournements](#12-limites-du-web--contournements)
13. [Roadmap](#13-roadmap)
14. [À valider](#14-à-valider)

---

## 1. Pourquoi une PWA

| | App mobile native (Expo) | **PWA (choix retenu)** |
| --- | --- | --- |
| Code à écrire | 2 apps (mobile + web) | **1 seule app** |
| Publication | Play Store / App Store, revues, compte payant | **Un lien à partager** (WhatsApp, QR code) |
| Mises à jour | Nouvelle version à publier | **Instantanées** |
| Hors ligne | Oui | Oui (Service Worker) |
| Micro | Oui, même écran verrouillé | Oui, **écran allumé uniquement** (voir §12) |
| Coût | Compte Apple 99 $/an | **0 F** |

**Conclusion** : la PWA divise le travail par deux et supprime les stores. La seule concession est que l'écran doit rester allumé pendant le contrôle. Le contrôle dure quelques minutes, donc c'est acceptable. L'app native pourra venir en V2 si le pilote marche.

---

## 2. Le produit en bref

**Problème** : escroquerie routière, abus de pouvoir et amendes opaques, qui viennent de trois causes :

1. Les textes légaux sont **inaccessibles** au conducteur.
2. Il n'y a **aucune preuve** de ce qui s'est dit pendant le contrôle.
3. Le **paiement en espèces** rend la corruption directe facile.

**Réponse** :

| Brique | Ce qu'elle fait |
| --- | --- |
| **Vérification** | Retrouver l'infraction, l'amende officielle et ce que l'agent a le droit de faire, **hors ligne** |
| **Mode Vigilance** | Enregistre l'audio et garde toujours les **5 dernières minutes** |
| **SOS** | Un appui long de 3 s fige l'audio, envoie GPS + heure et alerte un avocat |
| **Dossier de preuve** | Audio horodaté, haché (SHA-256) et archivé |

**Utilisateurs** (la même app, avec un menu différent selon le rôle) :

| Rôle | Besoin |
| --- | --- |
| Conducteur | Vérifier, enregistrer, appeler à l'aide |
| Avocat partenaire | Recevoir les SOS, écouter l'audio, appeler le conducteur |
| Admin JASAMTECH | Gérer les infractions et valider les avocats |

---

## 3. Scénario utilisateur

Christian, chauffeur de taxi, a installé JASAM-ROUTE sur l'écran d'accueil de son téléphone. Il est contrôlé au carrefour Ndokoti, à Douala.

| Heure | Étape | Ce qui se passe |
| --- | --- | --- |
| 10h15 | **Arrêt** | Christian ouvre l'app et appuie sur **« Début de contrôle »**. L'écran passe en noir et reste allumé. L'audio tourne en boucle de 5 min. |
| 10h16 | **Accusation** | L'agent : « Extincteur périmé. Fourrière et 25 000 F. Mais si tu laisses 10 000 F pour la bière… » |
| 10h17 | **Vérification** | Christian tape « extincteur », sans réseau : 3ème classe, **3 600 F max**, PV écrit, **fourrière NON autorisée**. |
| 10h19 | **Face-à-face** | « Chef, la loi prévoit 3 600 F sans fourrière. Écrivez-moi le PV. » L'agent refuse. Christian appuie **3 s sur SOS**. |
| 10h20 | **Alerte** | Les 5 dernières minutes d'audio sont figées et envoyées avec le GPS. L'avocate reçoit un message **Telegram** avec le lien du dossier. |
| 10h25 | **Avocate** | Maître Vanessa ouvre le lien, écoute l'audio et appelle Christian, qui met le haut-parleur. |
| 11h15 | **Retournement** | L'enregistrement est présenté au commissaire. Christian paie seulement les 3 600 F officiels. |

---

## 4. Fonctionnalités du MVP

| # | Fonctionnalité | Détail |
| --- | --- | --- |
| F1 | Installation | Bouton « Installer l'app » (PWA) et tutoriel en 3 images pour iPhone |
| F2 | Connexion | Lien magique par e-mail (gratuit). Le compte n'est **pas obligatoire** pour la recherche. |
| F3 | Recherche d'infraction | Par mot-clé, hors ligne, tolérante aux fautes (« extinct », « garé ») |
| F4 | Fiche infraction | 3 blocs : **Ce que dit la loi** · **Ce que l'agent peut faire** · **Quoi dire** |
| F5 | Alerte de compétence | Prévient si l'agent (Police / Gendarmerie / Police Municipale) n'est pas compétent pour ce motif |
| F6 | Mode Vigilance | Boucle audio de 5 min, écran noir, l'écran reste allumé |
| F7 | SOS | Appui long de 3 s qui envoie l'audio, le GPS et l'heure, et alerte l'avocat |
| F8 | Envoi en direct | Après le SOS, un segment de 30 s est envoyé dès qu'il est prêt |
| F9 | Espace avocat | Liste des SOS en temps réel, lecteur audio, carte, bouton d'appel |
| F10 | Admin | Ajout et modification des infractions, validation des avocats |

**Reporté en V2** : paiement Mobile Money, OTP par SMS, OCR des badges, transcription, version anglaise, app native.

---

## 5. Écrans

Une seule application, avec des routes différentes selon le rôle :

| Route | Écran | Rôle |
| --- | --- | --- |
| `/` | Accueil : gros bouton « Début de contrôle » + recherche | Tous |
| `/infraction/:slug` | Fiche 3 blocs (Loi · Droits de l'agent · Phrase à dire) | Tous |
| `/vigilance` | Écran noir, minuteur discret, recherche, bouton SOS | Conducteur |
| `/sos/:id` | Statut : « Envoyé · Avocat notifié · Avocat a ouvert » | Conducteur |
| `/historique` | Mes contrôles et dossiers | Conducteur |
| `/avocat` | Tableau des SOS en temps réel | Avocat |
| `/avocat/dossier/:id` | Lecteur audio, carte, chronologie, bouton « Appeler » | Avocat |
| `/admin` | Infractions, avocats | Admin |

**Règles UX** : texte gros et contrasté (lisible au soleil), utilisable d'une main, vibration à l'appui du SOS, pages légères (réseau 3G).

---

## 6. Moteur de règles légal

Un simple dossier `src/legal/` dans l'app. Les infractions sont dans un fichier JSON **mis en cache par le Service Worker**, ce qui permet la recherche hors ligne.

### Format d'une infraction

```json
{
  "slug": "extincteur-perime",
  "keywords": ["extincteur", "extinct", "feu"],
  "libelle": "Défaut ou non-conformité de l'extincteur",
  "domaines": ["CODE_CEMAC"],
  "classe": 3,
  "baseLegale": "Code CEMAC, art. 118",
  "amendeForfaitaire": 3600,
  "fourriereAutorisee": false,
  "immobilisationAutorisee": false,
  "actionTerrain": "Chef, je reconnais l'infraction. Rédigez le PV de 3 600 F CFA, je vais payer à la recette.",
  "conseilLegalTech": "Cet agent n'a PAS le droit de mettre votre véhicule en fourrière pour ce motif."
}
```

```json
{
  "slug": "stationnement-interdit-cud",
  "keywords": ["stationnement", "garé", "sabot"],
  "libelle": "Stationnement interdit (zone CUD)",
  "domaines": ["ARRETE_MUNICIPAL", "STATIONNEMENT"],
  "classe": 2,
  "baseLegale": "Arrêté CUD n°XXX/2023",
  "amendeForfaitaire": 5000,
  "fourriereAutorisee": true,
  "fourriereType": "MUNICIPALE",
  "actionTerrain": "Demandez le reçu officiel CUD. Le sabot ne peut être posé que par la Police Municipale.",
  "conseilLegalTech": "La Police Nationale ne peut pas verbaliser sur un arrêté municipal CUD."
}
```

### Autorités et résolution

```ts
// src/legal/authorities.ts
export const AUTHORITIES = {
  POLICE:      { label: "Police Nationale",  competence: ["CODE_CEMAC"] },
  GENDARMERIE: { label: "Gendarmerie",       competence: ["CODE_CEMAC"] },
  POLICE_MUNI: { label: "Police Municipale", competence: ["ARRETE_MUNICIPAL", "STATIONNEMENT"] },
} as const;
export type AuthorityKey = keyof typeof AUTHORITIES;
```

```ts
// src/legal/resolve.ts
import Fuse from "fuse.js";
import infractions from "./infractions.json";
import { AUTHORITIES, type AuthorityKey } from "./authorities";

const fuse = new Fuse(infractions, {
  keys: ["keywords", "libelle"],
  threshold: 0.4,
  ignoreLocation: true,
});

export function resolveInfraction(keyword: string, authority?: AuthorityKey) {
  return fuse.search(keyword).map(({ item: inf }) => {
    const competents = (Object.keys(AUTHORITIES) as AuthorityKey[])
      .filter((k) => AUTHORITIES[k].competence.some((c) => inf.domaines.includes(c)));

    const alerte =
      authority && !competents.includes(authority)
        ? `⚠️ ${AUTHORITIES[authority].label} n'est pas compétent pour cette infraction. ` +
          `Compétents : ${competents.map((k) => AUTHORITIES[k].label).join(", ")}.`
        : null;

    return { ...inf, competents, alerte };
  });
}
```

**Mise à jour des infractions** : l'admin les modifie dans Firestore (collection `infractions`). Un bouton « Publier » appelle une Cloud Function qui régénère `infractions.json` dans Cloud Storage. L'app télécharge le nouveau fichier quand elle a du réseau.

---

## 7. Architecture

Il n'y a **pas de serveur à maintenir** : un site statique, plus Firebase.

```
┌──────────────────────────────────────────┐
│  PWA (React + Vite) — Cloudflare Pages   │
│  conducteur · avocat · admin             │
│  Service Worker : hors ligne + cache     │
│  IndexedDB : segments audio en attente   │
└───────────────────┬──────────────────────┘
                    ▼
┌──────────────────────────────────────────┐
│  FIREBASE                                │
│  Auth (lien e-mail sans mot de passe)    │
│  Firestore + Security Rules              │
│  Cloud Storage (audio, privé)            │
│  Écouteurs onSnapshot (tableau avocat)   │
│  Cloud Function « sosNotify »            │
└───────────────────┬──────────────────────┘
                    ▼
         Bot Telegram → message à l'avocat
```

### Structure du projet (un seul dépôt, une seule app)

```
jasam-route/
├── public/
│   └── manifest.webmanifest   # icônes, nom, couleur
├── src/
│   ├── routes/                # pages (accueil, vigilance, avocat, admin…)
│   ├── legal/                 # infractions.json, authorities.ts, resolve.ts
│   ├── audio/                 # recorder.ts (boucle), queue.ts (IndexedDB)
│   ├── lib/firebase.ts        # initialisation Firebase (Auth, Firestore, Storage)
│   └── components/            # boutons, fiche infraction, lecteur…
├── functions/
│   └── src/index.ts           # sosNotify (Telegram), publishInfractions
├── firestore.rules            # règles d'accès Firestore
├── firestore.indexes.json     # index composites
├── storage.rules              # règles d'accès Cloud Storage
├── firebase.json              # config Firebase CLI + émulateurs
├── vite.config.ts             # + vite-plugin-pwa
└── package.json
```

---

## 8. Enregistrement audio sur le web

C'est **le** point technique du projet. Voici comment le faire marcher avec les API standard du navigateur.

### Principe

1. **Début de contrôle** :
   - demander le micro : `navigator.mediaDevices.getUserMedia({ audio: true })` ;
   - empêcher la mise en veille : `navigator.wakeLock.request("screen")` ;
   - afficher un écran noir, pour économiser la batterie et rester discret.
2. **Boucle de 5 min** : un `MediaRecorder` est **arrêté puis relancé toutes les 30 s**. Chaque segment est ainsi un fichier audio complet et lisible seul. On en garde **10 en mémoire** et le plus ancien est supprimé.
3. **SOS** (appui long de 3 s) :
   - les 10 segments sont copiés dans **IndexedDB** ;
   - chacun est haché en SHA-256 (`crypto.subtle.digest`) ;
   - ils sont envoyés dans Cloud Storage for Firebase et un document `sos_alerts` est créé dans Firestore avec le GPS (`navigator.geolocation`).
4. **Après le SOS** : chaque nouveau segment est mis dans IndexedDB puis envoyé. Il n'est supprimé localement qu'**après** confirmation de l'envoi.
5. **Sans réseau** : les segments attendent dans IndexedDB et sont renvoyés automatiquement au retour du réseau (événement `online`).

### Squelette

```ts
// src/audio/recorder.ts
const SEGMENT_MS = 30_000;
const MAX_SEGMENTS = 10; // 10 × 30 s = 5 min

export async function startVigilance(onSegment: (blob: Blob) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const wakeLock = await navigator.wakeLock?.request("screen").catch(() => null);
  const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
    ? "audio/webm;codecs=opus"
    : "audio/mp4"; // iPhone (Safari)

  let running = true;

  const recordOne = () => {
    if (!running) return;
    const rec = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 24_000 });
    rec.ondataavailable = (e) => e.data.size && onSegment(e.data);
    rec.onstop = recordOne; // relance immédiatement le segment suivant
    rec.start();
    setTimeout(() => rec.state === "recording" && rec.stop(), SEGMENT_MS);
  };
  recordOne();

  return () => {
    running = false;
    stream.getTracks().forEach((t) => t.stop());
    wakeLock?.release();
  };
}
```

Avec 24 kbps en mono, 5 min d'audio pèsent **environ 1 Mo**. C'est envoyable même en 3G.

### Compatibilité

| Navigateur | Micro | Wake Lock | Installation PWA |
| --- | --- | --- | --- |
| Chrome Android (majorité au Cameroun) | ✅ webm/opus | ✅ | ✅ bouton « Installer » |
| Safari iPhone (iOS 16.4+) | ✅ mp4/aac | ✅ | ✅ via « Partager → Sur l'écran d'accueil » |

---

## 9. Stack 100 % gratuite

| Couche | Choix | Pourquoi |
| --- | --- | --- |
| **Langage** | TypeScript | Un seul langage partout |
| **Framework** | **React + Vite** | Plus simple que Next.js pour un site statique hors ligne |
| **PWA** | `vite-plugin-pwa` (Workbox) | Manifest + Service Worker générés automatiquement |
| **Routage** | React Router | — |
| **Style** | Tailwind CSS + shadcn/ui | Rapide, léger |
| **Données côté client** | TanStack Query + SDK `firebase` (modulaire) | Cache et relance automatiques |
| **Stockage local** | IndexedDB via `idb-keyval` | Segments audio en attente |
| **Recherche** | Fuse.js | Recherche floue hors ligne |
| **Backend** | Firebase : Auth, Firestore, Cloud Storage, Cloud Functions (plan Blaze, dans les quotas gratuits, voir §12) | Base, auth, stockage, temps réel, sans serveur |
| **Tests locaux** | Firebase Emulator Suite | Tester les règles et les fonctions sans toucher la production |
| **Notification avocat** | **Bot Telegram** (API gratuite) | Fiable, instantané, sans coût ni validation |
| **Appel** | Lien `tel:` / WhatsApp `wa.me` | Gratuit |
| **Carte** | Leaflet + OpenStreetMap | Gratuit |
| **Hébergement** | Cloudflare Pages | Gratuit, usage commercial autorisé, HTTPS (obligatoire pour le micro) |
| **Erreurs** | Sentry (offre gratuite) | — |

**Retiré par rapport à la version précédente** :

- Expo / React Native et le monorepo Turborepo : une seule app suffit.
- Next.js : remplacé par Vite.
- Expo Push : remplacé par Telegram.
- Drizzle / ORM SQL : inutile avec Firestore (base NoSQL). Les types sont des interfaces TypeScript partagées, appliquées avec des `FirestoreDataConverter`.

---

## 10. Base de données

Firestore (NoSQL, documents et collections) :

| Collection | Champs principaux |
| --- | --- |
| `users/{uid}` | role (`driver`/`lawyer`/`admin`), nom, téléphone, plaque |
| `lawyers/{uid}` | ville, telegramChatId, disponible, vérifié |
| `infractions/{slug}` | libelle, keywords[], domaines[], classe, baseLegale, amende, fourriereAutorisee, immobilisationAutorisee, actionTerrain, conseil |
| `sos_alerts/{id}` | driverId, lawyerId, status (`open`/`taken`/`closed`), position (GeoPoint), authority, createdAt (heure serveur) |
| `sos_alerts/{id}/chunks/{seq}` | seq, storagePath, sha256, prevSha256, recordedAt, uploadedAt (heure serveur) |

4 collections et une sous-collection suffisent. Il n'y a pas de collection `controls` : un contrôle sans SOS reste **sur le téléphone** et n'est jamais envoyé.

**Rôles** : le rôle est stocké en **custom claim** Firebase Auth (`role`), posé par une Cloud Function réservée à l'admin. Les règles le lisent via `request.auth.token.role`, et l'utilisateur ne peut pas le modifier lui-même.

**Règles d'accès (Security Rules)** :

- Un conducteur ne voit que **ses** SOS (`resource.data.driverId == request.auth.uid`).
- Un avocat ne voit que les SOS **qui lui sont assignés**.
- `chunks` : création seulement (`allow update, delete: if false`).
- `infractions` : lecture publique, écriture réservée à l'admin.
- Cloud Storage : les fichiers `audio/{sosId}/…` ne sont lisibles que par le conducteur et l'avocat du SOS (vérification croisée avec Firestore via `firestore.get()` dans `storage.rules`).

**Assignation de l'avocat (MVP)** : le premier avocat vérifié et `disponible` de la ville. Tous les avocats disponibles reçoivent le message Telegram, et le premier qui clique sur « Je prends » est assigné (**transaction Firestore** qui n'écrit `lawyerId` que s'il est encore vide).

---

## 11. Sécurité & conformité

- **Intégrité de la preuve** : chaque segment est haché en SHA-256 et contient le hash du précédent. Toute modification devient détectable.
- **Horodatage** : heure du serveur à la réception, enregistrée à côté de l'heure du téléphone.
- **Confidentialité** : bucket audio **privé** (Storage Rules). Le message Telegram contient le lien vers le dossier dans l'app, pas vers l'audio : l'avocat doit être connecté pour l'écouter.
- **Vie privée** : sans SOS, aucun audio ne quitte le téléphone. La boucle est effacée à la fin du contrôle.
- **Données personnelles** : respecter la loi camerounaise n° 2024/017 sur la protection des données personnelles (consentement à l'inscription, suppression du compte possible).
- **Secrets** : seule la config Firebase publique (`apiKey`, `projectId`…) est dans le front, la protection repose sur les Security Rules, complétées par **App Check** (reCAPTCHA Enterprise) contre les abus. Le token du bot Telegram reste dans la Cloud Function (Secret Manager, `defineSecret`).

---

## 12. Limites du web & contournements

| Limite | Contournement |
| --- | --- |
| **Écran verrouillé = l'enregistrement s'arrête** (surtout sur iPhone) | Wake Lock pour garder l'écran allumé, écran noir pour la batterie. Message clair : « Ne verrouillez pas votre téléphone pendant le contrôle ». |
| L'utilisateur change d'app (appel entrant…) | Événement `visibilitychange` : on relance l'enregistrement au retour et on envoie aussitôt ce qui a été capturé. |
| Le navigateur demande l'autorisation du micro | Demande **une première fois à l'installation** (« Tester le micro »), pour ne pas la découvrir devant l'agent |
| Micro et GPS exigent HTTPS | Cloudflare Pages fournit HTTPS d'office |
| iPhone : pas de bouton « Installer » automatique | Tutoriel illustré en 3 étapes |
| Pas de notification push fiable sur iPhone non installé | Les avocats sont alertés par **Telegram** et non par push web |
| Réseau faible | Recherche hors ligne, audio léger (24 kbps), file d'attente IndexedDB |
| Cloud Storage et Cloud Functions exigent le **plan Blaze** (carte bancaire), même si l'usage reste dans les quotas gratuits | Rester dans les quotas gratuits (bucket en région US pour le quota Storage gratuit), **alertes de budget** à 1 $ dans Google Cloud. Une alerte prévient mais ne bloque pas la dépense. |
| Les SMS OTP sont payants | Lien magique par e-mail au MVP |

---

## 13. Roadmap

| Semaine | Livrable |
| --- | --- |
| **1** | Projet Vite + PWA en ligne sur Cloudflare Pages, projet Firebase (Blaze + alerte budget), collections + Security Rules testées dans l'émulateur |
| **2** | Recherche hors ligne + fiche infraction + 30 infractions **validées par un juriste** |
| **3** | Mode Vigilance : boucle audio, Wake Lock, tests sur 3 Android d'entrée de gamme + 1 iPhone |
| **4** | SOS : envoi, file IndexedDB, hachage, GPS, Cloud Function `sosNotify` (déclenchée à la création d'un `sos_alerts`) + bot Telegram |
| **5** | Espace avocat (temps réel, lecteur, carte) + admin des infractions |
| **6** | Corrections, tutoriel d'installation, **pilote** : 20–50 taxis à Douala, 2–3 avocats |
| **V2** | Mobile Money, OTP SMS, OCR des badges, transcription, anglais, app native si nécessaire |

**Prototype à faire dès le jour 1** : une page HTML qui enregistre en boucle avec l'écran allumé, testée sur les téléphones réels des chauffeurs. Si ça marche, tout le reste est du développement web classique.

---

## 14. À valider

- [ ] **Légalité de l'enregistrement** d'un agent public pendant un contrôle au Cameroun, et valeur de l'audio comme preuve. Avis d'avocat **avant** le pilote.
- [ ] **Références légales exactes** : vérifier « Code CEMAC, art. 118 », le montant de 3 600 F et le numéro de l'arrêté CUD (aujourd'hui `XXX/2023`).
- [ ] **Compétences par autorité** (Police, Gendarmerie, Police Municipale) : tableau à faire valider.
- [ ] **Modèle économique** : prix de l'abonnement conducteur et rémunération des avocats.
- [ ] **Quotas gratuits** (Firestore, Cloud Storage, Cloud Functions, Cloudflare) : à revérifier au moment du lancement, ainsi que les conditions du plan Blaze.
