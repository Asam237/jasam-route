# Modèle de données : JASAM-ROUTE

> **Remplacé le 2026-12-28 par Cloudflare D1 (ADR-009 de `docs/architecture.md`).** Le schéma en vigueur est `worker/migrations/0001_init.sql`, commenté ; le résumé est dans `docs/documentation.md` §6. Restent valables ici : les décisions (§0) et les stockages du téléphone (§2.7 à 2.9). Le reste, propre à Firestore, est gardé pour l'historique.

Statut : brouillon à valider avant l'étape 6 (sécurité). Date : 2026-12-25.

Sources : `docs/architecture.md`, `docs/specs-fonctionnelles.md`, `docs/direction-artistique.md`, `docs/avancement.md` et lecture du code. Rien n'a été exécuté, aucun projet Firebase réel n'a été contacté, aucune règle ni aucun index n'a été modifié. Les règles et index ci-dessous sont des propositions.

**Règle qui prime** : un SOS n'est jamais refusé, bloqué ni retardé à cause d'un nouveau champ ou d'une nouvelle règle.

## 0. Décisions de l'utilisateur intégrées (§13 de l'architecture)

| N° | Décision | Traduction dans le modèle |
|---|---|---|
| 1 | Stack Firebase conservée | Firestore, Storage, Functions ; aucune migration |
| 2 | Ville « Douala » non confirmée : alerte à tout le Cameroun | Le nouveau client écrit `ville: ""` dans le SOS ; le serveur écrit `alertScope: "country"` (§2.2) |
| 3 | C8 : avant la prise en charge, un avocat voit seulement la ville, l'heure et le type d'agent ; à faire avant tout pilote | `sos_board` sans donnée personnelle, lecture de `sos_alerts` restreinte, message Telegram sans mention GPS (§2.6, §4) |
| 4 | Audio récupéré : 24 heures au plus | Expiration par segment dans `jasam-control` (§2.7) ; limite à connaître quand l'application reste fermée |
| 5 | Playwright accepté, en développement seulement | Aucun effet sur le modèle |
| 6 | « Alerte non confirmée » après 60 secondes | Calculé sur le téléphone à partir de `createdAt` et `notifiedAt` ; aucun champ nouveau |

Restent ouverts : V1, V3, V5, V7, V8, V9 (§8 indique ce qui changerait).

---

## 1. Schéma actuel

Abréviations : `rules` = `firestore.rules`, `fn` = `functions/src/index.ts`.

### 1.1 `users/{uid}`

| Champ | Type | Écrit par | Remarque |
|---|---|---|---|
| `nom` | string ≤ 80 | conducteur, `src/lib/db.ts:34-45` | |
| `telephone` | string ≤ 20, chiffres et `+` | idem | |
| `plaque` | string ≤ 16, majuscules | idem | |
| `ville` | string ≤ 40 | idem | « Douala » par défaut (`db.ts:40`, `src/routes/Profile.tsx:34`, `46`) |
| `consentAt` | timestamp | idem, au premier consentement | non exigé par les règles |
| `updatedAt` | timestamp | idem | |
| `role` | `"driver"`, `"lawyer"`, `"admin"` | `setRole`, `fn:36-43` | interdit au client |
| `claimsUpdatedAt` | timestamp | idem | interdit au client |

Lu par : le conducteur lui-même (`src/lib/session.ts`, `watchProfile`). L'admin y est autorisé (`rules:24`) mais aucun écran ne le fait. `setRole` peut créer un document ne contenant que `role` et `claimsUpdatedAt`. Le client peut créer, modifier et supprimer son document (`rules:25-31`).

### 1.2 `lawyers/{uid}`

| Champ | Type | Écrit par |
|---|---|---|
| `nom`, `telephone`, `ville`, `barreau` | string (80, 20, 40, 60) | avocat : `db.ts:79-90` (candidature), `db.ts:92-94` (mise à jour) |
| `verifie` | bool | `verifyLawyer`, `fn:176-181` |
| `disponible` | bool | avocat (`src/routes/lawyer/Dashboard.tsx:133`) ; remis à `false` au retrait (`fn:180`) |
| `createdAt` | timestamp | candidature |
| `verifiedAt` | timestamp | `fn:177` |
| `telegramLinkCode` | string | avocat (`Profile.tsx:162`) ; supprimé par le webhook (`fn:114`) |
| `telegramChatId`, `telegramLinkedAt` | string, timestamp | webhook, `fn:111-115` |

Lu par : l'avocat lui-même (`db.ts:71-77`), l'admin (liste `db.ts:192-198`), `sosNotify` (`fn:57-62`), le webhook (`fn:106`).

### 1.3 `sos_alerts/{sosId}`

`sosId` : 20 caractères créés sur le téléphone.

| Champ | Type | Écrit par |
|---|---|---|
| `driverId` | string (uid) | conducteur à la création, `src/sos/uploader.ts:42-55` |
| `driverNom`, `driverTelephone`, `plaque` | string, `""` si inconnu | création ; vidés par `deleteMyAccount` (`fn:217-222`) |
| `ville` | string ≤ 40, texte libre | création (`src/sos/vigilance.ts:130` : « Douala » par défaut) |
| `authority` | `"POLICE"`, `"GENDARMERIE"`, `"POLICE_MUNI"` ou `null` (non vérifié par les règles) | création |
| `status` | `"open"`, `"taken"`, `"closed"` | création, prise en charge, clôtures |
| `lawyerId` | string ou `null` | prise en charge, `db.ts:112-128` |
| `lawyerNom`, `lawyerTelephone`, `takenAt` | string, string, timestamp | prise en charge |
| `position`, `positionAccuracy` | geopoint ou `null`, nombre ou `null` | création ou mise à jour (`uploader.ts:132-137`) |
| `createdAt` | heure serveur | création |
| `clientCreatedAt` | heure du téléphone | création |
| `notifiedAt`, `notifiedCount` | timestamp, int | `sosNotify`, `fn:81` |
| `openedAt` | timestamp | avocat assigné, `db.ts:130-132` |
| `closedAt` | timestamp | conducteur (`db.ts:66-68`) ou avocat (`db.ts:138-140`) |
| `liveEndedAt` | timestamp | conducteur, `uploader.ts:140-143` |
| `notes` | string ≤ 4000 | avocat assigné, `db.ts:134-136` |

| Lecteur | Requête ou écoute |
|---|---|
| Conducteur | un document (`db.ts:48-54`, `src/routes/SosStatus.tsx:44`), liste (`db.ts:56-59`, `History.tsx:43`) |
| Tout avocat | SOS ouverts d'une ville (`db.ts:96-105`, `Dashboard.tsx:84`), dossier (`Case.tsx:31`) |
| Avocat assigné | ses dossiers (`db.ts:107-110`) |
| Admin | tout, via les mêmes écrans |

### 1.4 `sos_alerts/{sosId}/chunks/{seq sur 5 chiffres}`

| Champ | Type |
|---|---|
| `seq` | int |
| `storagePath` | string `audio/{sosId}/{seq}.{ext}` |
| `sha256`, `prevSha256` | 64 caractères hexadécimaux ; `prevSha256` `null` au premier |
| `recordedAt`, `uploadedAt` | timestamp téléphone, heure serveur |
| `size`, `durationMs` | int |
| `mimeType` | string |

Écrit par le conducteur (`uploader.ts:86-99`), création seule. Lu par le conducteur (`SosStatus.tsx:54`, pour le compte des segments), l'avocat assigné (`Case.tsx:37`) et l'admin.

### 1.5 `infractions/{slug}` et `meta/infractions`

| Collection | Champs | Écrit par | Lu par |
|---|---|---|---|
| `infractions` | `slug`, `keywords[]`, `libelle`, `domaines[]`, `classe`, `baseLegale`, `amendeForfaitaire`, `fourriereAutorisee`, `fourriereType?`, `immobilisationAutorisee`, `actionTerrain`, `conseilLegalTech`, `valide`, `updatedAt` (`src/lib/types.ts:6-21`) | admin, `db.ts:155-178` | lecture publique ; écran admin (`db.ts:147-153`), `publishInfractions` (`fn:136`) |
| `meta/infractions` | `version`, `count`, `publishedAt`, `publishedBy` (uid de l'admin) | `publishInfractions`, `fn:140-146` | lecture publique (`db.ts:183-189`) |

### 1.6 Cloud Storage

| Chemin | Contenu | Écriture | Lecture |
|---|---|---|---|
| `audio/{sosId}/{00000}.{webm\|m4a\|ogg}` | audio ; métadonnées `sha256`, `seq` ; moins de 3 Mo | conducteur du SOS (`uploader.ts:74-77`, `storage.rules:19-22`) | conducteur, avocat assigné, admin (`storage.rules:24-28`) ; `Case.tsx` via `db.ts:142-144` |
| `public/infractions.json` | `version`, `publishedAt`, `infractions[]` | `fn:148-153` | public |

### 1.7 Stockages sur le téléphone

| Emplacement | Clé et champs | Écrit et lu par |
|---|---|---|
| IndexedDB `jasam-queue-sos` / `sos` | `sosId` : `createdAtClient`, `ville`, `authority`, `driverNom?`, `driverTelephone?`, `plaque?`, `position`, `synced`, `positionSynced`, `liveEnded`, `liveEndSynced`, `nextSeq`, `lastHash` | `src/audio/queue.ts:11-26`, `65-123` ; `uploader.ts` |
| IndexedDB `jasam-queue-chunks` / `chunks` | `sosId:00000` : `sosId`, `seq`, `blob`, `sha256`, `prevSha256`, `recordedAt`, `durationMs`, `mimeType`, `uploaded` | `queue.ts:28-38`, `84-109`, `152-158` |
| IndexedDB `jasam-history` / `controls` | `id`, `startedAt`, `endedAt?`, `authority?`, `sosId?` | `src/lib/history.ts`, `vigilance.ts:85`, `History.tsx:36`, `80` |
| IndexedDB `jasam-legal` / `kv` | `published` : base d'infractions | `src/legal/store.ts:23` |
| IndexedDB du SDK Firebase | cache persistant Firestore (`src/lib/firebase.ts`) et session Auth ; sur le téléphone d'un avocat, ce cache contient des données de conducteurs | SDK |
| `localStorage` | `jasam.loginEmail` (`session.ts`), `jasam.installDismissed` (`Home.tsx:18`, `28`) | |
| `sessionStorage` | `jasam.next` (`Login.tsx:22`), `jasam.authority` (`src/legal/useAuthority.ts:5`) | |
| Cache Storage | précache PWA, `infractions`, `osm-tiles` (`vite.config.ts`) | service worker |

---

## 2. Schéma cible

Aucun champ existant n'est renommé, retypé ni supprimé.

### 2.1 Vue des ajouts

| Ajout | Emplacement | Type | Écrit par | Absent signifie |
|---|---|---|---|---|
| `ville: ""` (valeur) | `sos_alerts`, `users`, file locale | string | client | ville non précisée |
| `villeConfirmee` | `users/{uid}` | string ≤ 40 | conducteur | non confirmée |
| `alertScope` | `sos_alerts` | `"city"` ou `"country"` | serveur seul | pas encore calculé |
| `interruptedAfter` | `chunks` | `"reload"` | conducteur, à la création | pas de coupure connue |
| `interruptedBefore` (ajout proposé ici) | `chunks` | `"reload"` | idem | idem |
| `driverTelephone` rempli après coup | `sos_alerts` (champ existant) | string | conducteur | |
| `sos_board/{sosId}` | nouvelle collection | §2.6 | serveur seul | |
| `jasam-control` / `buffer` | IndexedDB | §2.7 | téléphone | |
| `jasam-outbox` | IndexedDB | §2.8 | téléphone | |
| `jasam.driverInfo` | `localStorage` | §2.9 | téléphone | |
| `controlId?`, `lastSrcIdx?`, `positionStatus?` | file `sos` | string, int, enum | téléphone | ancienne entrée |
| `srcIdx?`, `interruptedAfter?`, `interruptedBefore?` | file `chunks` | int, string | téléphone | ancienne entrée |

Les nouveaux champs locaux sont tous facultatifs : une ancienne file reste lisible par le nouveau client.

### 2.2 Ville, confirmation et portée

`users.villeConfirmee` est une copie de la ville confirmée. Tout enregistrement du profil par le nouveau client écrit `ville` et `villeConfirmee`.

Valeur écrite dans le SOS par le nouveau client (fonction `villeForSos()`) :

| Profil ou copie locale | `sos_alerts.ville` | Alerte |
|---|---|---|
| Aucune ville | `""` | tout le Cameroun |
| « Douala », `villeConfirmee` différente ou absente | `""` | tout le Cameroun (décision 2) |
| « Douala » confirmée | `"Douala"` | Douala, puis pays si aucun envoi réussi |
| Autre ville de `CITIES` | cette ville | idem |

Conséquence : pour un « Douala » non confirmé, le SOS ne garde pas trace de « Douala » ; l'avocat voit « Ville non précisée ».

**Anciens clients.** Ils envoient `"Douala"`, choisie ou par défaut (`vigilance.ts:130`), sans marque permettant de distinguer. La décision 2 porte sur les profils à confirmer et ne tranche pas ce cas. Proposition reprise de l'architecture §4.7 : traiter comme Douala, avec élargissement si aucun avocat de Douala n'est joint. Effet à accepter : un conducteur d'une autre ville sur ancienne version alerte Douala seule tant qu'un envoi y réussit. Variante à valider (§8) : le serveur traite « Douala » comme national si `users/{driverId}.villeConfirmee` n'est pas « Douala » ; cela couvre les anciens clients, mais élargit aussi les vrais « Douala » d'anciens clients et les nouveaux profils pas encore synchronisés. Elle ne change que `functions/src/audience.ts`.

`alertScope` est écrit par `sosNotify` seulement. Il n'entre pas dans `sosKeys()` (`rules:69-73`).

| Cas | Écritures de `sosNotify` |
|---|---|
| Ville reconnue, au moins un envoi réussi | une : `alertScope: "city"`, `notifiedAt`, `notifiedCount` |
| Ville vide ou inconnue, ou aucun envoi réussi dans la ville | deux : `alertScope: "country"` avant l'envoi national, puis `notifiedAt`, `notifiedCount` |

**Désaccord avec l'architecture (§4.3)** sur la protection contre la double livraison : `notifiedAt` figure dans `sosKeys()` et un client peut donc l'écrire à la création ; de plus, l'instantané de l'événement ne contient jamais un `notifiedAt` ajouté ensuite. La fonction doit relire le document et s'arrêter seulement si `alertScope` **et** `notifiedAt` sont présents. Un client ne peut pas écrire `alertScope`.

La ville insérée dans Telegram et dans `sos_board` doit être une valeur de `CITIES` ou `""`, jamais le texte reçu.

### 2.3 Coupure sur les segments

**Désaccord avec l'architecture (§3.5)** : après un SOS, chaque segment part dès qu'il est prêt, et un document `chunks` n'est jamais modifiable (`rules:128`). On ne peut donc pas ajouter `interruptedAfter` au dernier segment déjà envoyé quand le rechargement est constaté.

| Situation au rechargement | Marque possible |
|---|---|
| Un segment tronqué est récupéré (fragments de 5 s) | `interruptedAfter` sur ce segment, pas encore envoyé |
| Aucun morceau récupérable, puis reprise | `interruptedBefore` sur le premier segment après la reprise |
| Aucun morceau récupérable et pas de reprise | aucune marque possible sur les segments ; limite à accepter |

Les deux champs sont facultatifs. Le format du hash ne change pas et `verifyChain` reste valable. L'heure, la durée et ces marques sont déclarées par le téléphone et ne sont pas couvertes par le hash.

### 2.4 Numéro ajouté après le SOS

Le champ existe (`driverTelephone`). Seule une nouvelle règle est nécessaire (§4.3). Le client écrit le numéro normalisé par `toIntl()` (`src/lib/phone.ts`).

### 2.5 Autorisation d'accès après C8

| Donnée | Avocat avant la prise | Avocat assigné | Conducteur du SOS | Admin |
|---|---|---|---|---|
| Ville, heure, type d'agent | oui (`sos_board`) | oui | oui | oui |
| Nom, numéro, plaque, position, audio | non | oui | oui | oui |

### 2.6 `sos_board/{sosId}` : mécanisme technique pour C8

La restriction est décidée ; `sos_board` est le choix technique recommandé par l'architecte, à confirmer à l'étape 6. Une règle ne peut pas masquer un champ : un document séparé est nécessaire.

| Champ | Type | Affiché | Rôle |
|---|---|---|---|
| `ville` | valeur de `CITIES` ou `""` | oui | filtre et affichage |
| `createdAt` | timestamp (copie) | oui | tri et affichage |
| `authority` | les trois valeurs connues, sinon `null` | oui | affichage |
| `alertScope` | `"country"` ou absent/`"city"` | **non proposé à l'affichage** | filtre seulement |

`hasPosition` et `hasPhone`, proposés par l'architecte, ne sont pas inclus : ils dépassent ce que l'utilisateur a validé.

**`alertScope` est-il indispensable ?** Oui avec le comportement validé « ville, puis Cameroun » et un tableau filtré : sans lui, un SOS de Yaoundé élargi au pays n'apparaît dans aucun tableau hors Yaoundé. Ce n'est pas une donnée personnelle, mais c'est un quatrième champ lisible avant la prise en charge, à signaler à l'utilisateur. Seule alternative sans ce champ (ou un équivalent) : montrer à tous les avocats tous les SOS ouverts du pays avec ville, heure et type, ce qui change le comportement du tableau. Le badge « Alerte nationale » de l'architecte ajouterait une information affichée : à confirmer.

Contraintes de la fonction qui le tient à jour (`onDocumentWritten` sur `sos_alerts/{sosId}`) :
- lire le SOS et écrire ou supprimer la fiche **dans une même transaction**. **Précision par rapport à l'architecture** : relire sans transaction ne suffit pas, deux exécutions croisées pourraient recréer la fiche d'un SOS déjà pris ;
- créer ou mettre à jour seulement si `status == "open"` et si le contenu change ; sinon supprimer ;
- ne recopier que les quatre champs ci-dessus.

La fiche dépend de la fonction : si elle échoue, le SOS est créé et Telegram part quand même, mais le tableau ne le montre pas. La création du SOS par le conducteur n'est pas touchée.

**Prise en charge.** `takeSos` lit le SOS avant d'écrire (`db.ts:115-119`), ce qui serait refusé. La règle de prise en charge (`rules:99-104`) garantit déjà « le premier gagne ». Il faut écrire sans lire, **dans une transaction** (à tester : une écriture directe serait mise en attente hors ligne et pourrait s'appliquer des heures plus tard). Un refus signifie « déjà pris ou clos ».

**Page du dossier.** Le lien Telegram ouvre `Case.tsx`, qui lit `sos_alerts` (`Case.tsx:31`) et serait refusé avant la prise en charge : elle doit alors afficher la fiche `sos_board`.

**Message Telegram.** Il contient la ville, l'heure et le type d'agent, mais aussi « Position GPS disponible » (`functions/src/telegram.ts:16`, alimenté par `fn:66`) : **cette ligne dépasse la limite validée et doit être retirée.** L'architecture dit qu'elle n'apparaît presque jamais ; elle apparaît en fait quand l'envoi est retardé après l'obtention du GPS (hors ligne, réseau lent), car la position est alors dans le document créé (`uploader.ts:51`). Le message d'alerte à l'admin reprend le même texte (`fn:76`). La formule « aucun avocat joint sur place » ne décrit que l'alerte, pas le conducteur.

**Limite de la protection.** Tout avocat validé peut prendre n'importe quel SOS ouvert et voir alors tout le dossier. La restriction empêche la consultation en masse et laisse une trace (`lawyerId`), elle n'empêche pas une prise abusive.

### 2.7 Tampon audio du contrôle : IndexedDB `jasam-control` / `buffer`

| Clé | Valeur |
|---|---|
| `s:{controlId}` | `controlId`, `startedAt`, `authority`, `status` (`"active"`, `"ending"`), `lastWriteAt` |
| `a:{controlId}:{idx}` | `idx`, `blob`, `startedAt`, `durationMs`, `mimeType`, `complete`, `interruptedAfter?` |

Dix segments au plus par contrôle.

**Règle des 24 heures (décision 4).**
- **Point de départ proposé** : la fin de chaque segment (`startedAt + durationMs`, heure du téléphone). Un départ unique à la dernière écriture permettrait, après une reprise tardive, de garder d'anciens segments au-delà de 24 heures.
- **Effacement** : à l'ouverture de l'application (avant toute proposition de reprise), au retour au premier plan, et par une minuterie si l'application reste ouverte. Un segment de plus de 24 heures n'est jamais proposé ni joint à un SOS. Quand il ne reste aucun segment, la clé `s:` est supprimée.
- Le filtrage se fait sans attendre et ne retarde pas un SOS.
- **Application fermée : l'effacement n'a pas lieu à l'échéance.** Une page web ne peut pas exécuter de code fermée. Les données restent sur le téléphone jusqu'à la prochaine ouverture, ou jusqu'à une éviction par le navigateur. La garantie réelle est donc : jamais utilisé après 24 heures, effacé à la première ouverture suivante. À confirmer avec l'utilisateur.
- **Après un SOS** : les segments mis dans la file d'envoi quittent le tampon. La file n'a pas d'expiration, c'est une preuve en attente d'envoi. Si l'application est rouverte plus de 24 heures après un rechargement survenu après un SOS, il reste à dire si les segments non encore mis en file sont envoyés ou effacés (§8).

### 2.8 Boîte d'envoi du numéro : IndexedDB `jasam-outbox`

Base séparée. Clé `sosId` : `telephone`, `uid`, `createdAt`, `state` (`"pending"`, `"failed"`). Envoyée par la boucle « documents » après confirmation du SOS, puis supprimée. Un refus (SOS clos, numéro déjà présent et différent) passe l'entrée en `failed` sans réessai. Un `uid` différent de l'utilisateur courant : ignorée. Elle ne modifie jamais la création du SOS.

### 2.9 `localStorage` `jasam.driverInfo`

`telephone`, `ville`, `villeConfirmee`, `uid`, `pending`, `updatedAt`. Valeurs coupées aux longueurs des règles. Une panne de stockage ne bloque rien. V1 décide seulement quand ces valeurs sont copiées vers `users/{uid}`.

---

## 3. Requêtes et index

### 3.1 Requêtes après C8

| Réf. | Requête | Lecteur | Règle qui la permet | Index |
|---|---|---|---|---|
| Q1 | `sos_board` : `ville in [maVille, ""]`, `createdAt` desc, limite 30 | avocat, admin | rôle seul | nouveau |
| Q2 | `sos_board` : `alertScope == "country"`, `createdAt` desc, limite 30 | avocat, admin | rôle seul | nouveau |
| Q3 | `sos_alerts` : `lawyerId == moi`, `createdAt` desc, limite 50 | avocat assigné | `lawyerId == uid()` garanti par le filtre | existant |
| Q4 | `sos_alerts` : `driverId == moi`, `createdAt` desc, limite 50 | conducteur | `driverId == uid()` garanti | existant |
| Q5 | `chunks` : `seq` asc | conducteur, assigné | `get` du parent, constant pour la requête | automatique |
| Q6 | `lawyers` : `createdAt` desc, limite 200 | admin | rôle | automatique |
| Q7 | `lawyers` : `ville`, `verifie`, `disponible` en égalité ; pays : sans `ville` | fonction (hors règles) | | aucun composite (égalités seules) |
| Q8 | `infractions` : `libelle` asc | admin | public | automatique |
| Q9 | `lawyers` : `telegramLinkCode ==` ; `sos_alerts` : `driverId ==` | fonctions | hors règles | automatique |

Les deux listes Q1 et Q2 sont fusionnées sans doublon par identifiant.

**Compatibilité règles et requêtes.** Firestore refuse une requête dont les règles ne garantissent pas tous les résultats.
- Q1, Q2 : la règle de `sos_board` ne dépend d'aucun champ : acceptées.
- Q3, Q4 : le filtre reprend exactement la condition de la règle. Q3 suppose le rôle `lawyer` ou `admin`.
- L'actuelle `watchOpenSos` (`status == "open"` et `ville ==`) est acceptée aujourd'hui grâce à `status == 'open'` (`rules:79`). **Après la restriction, elle est refusée en entier** (pas seulement filtrée) : les anciens clients avocats affichent une erreur.
- Si `sos_alerts` restait lisible et que les alertes nationales étaient activées avant `sos_board`, la double écoute de l'architecture §4.5 serait compatible avec les règles actuelles (`status == "open"` dans les deux). Comme C8 doit précéder tout pilote, **je propose d'aller directement à `sos_board`** et de ne pas créer l'index intermédiaire `sos_alerts(status, alertScope, createdAt)`.

### 3.2 `firestore.indexes.json` : ajouts proposés

À ajouter au tableau `indexes`, sans retirer les index existants.

```json
{
  "collectionGroup": "sos_board",
  "queryScope": "COLLECTION",
  "fields": [
    { "fieldPath": "ville", "order": "ASCENDING" },
    { "fieldPath": "createdAt", "order": "DESCENDING" }
  ]
},
{
  "collectionGroup": "sos_board",
  "queryScope": "COLLECTION",
  "fields": [
    { "fieldPath": "alertScope", "order": "ASCENDING" },
    { "fieldPath": "createdAt", "order": "DESCENDING" }
  ]
}
```

Seulement si les alertes nationales sont activées avant `sos_board` :

```json
{
  "collectionGroup": "sos_alerts",
  "queryScope": "COLLECTION",
  "fields": [
    { "fieldPath": "status", "order": "ASCENDING" },
    { "fieldPath": "alertScope", "order": "ASCENDING" },
    { "fieldPath": "createdAt", "order": "DESCENDING" }
  ]
}
```

L'émulateur n'exige pas les index composites : à vérifier sur un projet réel avant le pilote. L'index existant `sos_alerts(status, ville, createdAt)` sert encore aux anciens clients pendant la transition. L'index existant `lawyers(verifie, createdAt)` ne correspond à aucune requête trouvée dans le code ; je ne propose pas de le retirer.

---

## 4. Règles proposées (différences avec l'existant)

Elles sont à déployer en **deux temps** : A (ajouts, rien n'est retiré), puis B (restriction C8) en dernier. `storage.rules` ne change pas. La création d'un SOS (`rules:82-91`) et `sosKeys()` ne changent pas.

### 4.1 A : profil

```diff
- return d.keys().hasOnly(['nom', 'telephone', 'plaque', 'ville', 'consentAt', 'updatedAt', 'role', 'claimsUpdatedAt'])
-   && optStr(d, 'nom', 80) && optStr(d, 'telephone', 20) && optStr(d, 'plaque', 16) && optStr(d, 'ville', 40);
+ return d.keys().hasOnly(['nom', 'telephone', 'plaque', 'ville', 'villeConfirmee', 'consentAt', 'updatedAt', 'role', 'claimsUpdatedAt'])
+   && optStr(d, 'nom', 80) && optStr(d, 'telephone', 20) && optStr(d, 'plaque', 16) && optStr(d, 'ville', 40)
+   && optStr(d, 'villeConfirmee', 40);
```

La règle porte sur le document entier après fusion : dès qu'un profil contient `villeConfirmee`, retirer la clé de la liste bloquerait **toute** mise à jour de ce profil, y compris par un ancien client.

### 4.2 A : segments

```diff
  && request.resource.data.keys().hasOnly(['seq', 'storagePath', 'sha256', 'prevSha256', 'recordedAt',
-                                          'uploadedAt', 'size', 'mimeType', 'durationMs'])
+                                          'uploadedAt', 'size', 'mimeType', 'durationMs',
+                                          'interruptedAfter', 'interruptedBefore'])
+ && request.resource.data.get('interruptedAfter', 'reload') == 'reload'
+ && request.resource.data.get('interruptedBefore', 'reload') == 'reload'
```

Le client omet le champ quand il ne s'applique pas (jamais `null`). Un segment refusé n'empêche pas le SOS, mais bloque aujourd'hui la file (défaut X3) : la correction de l'envoi doit précéder.

### 4.3 A : numéro après le SOS

Nouvelle règle, sans toucher `rules:94-96`.

```
allow update: if signedIn() && resource.data.driverId == uid()
  && resource.data.status != 'closed'
  && changedKeys().hasOnly(['driverTelephone'])
  && resource.data.get('driverTelephone', '') == ''
  && request.resource.data.driverTelephone is string
  && request.resource.data.driverTelephone.matches('[+]?[0-9]{8,15}');
```

Un second envoi identique ne change aucune clé : il est déjà accepté par la règle existante `rules:94-96` (ensemble vide). À confirmer par un test.

### 4.4 A : tableau public

```
match /sos_board/{sosId} {
  allow read: if isAdmin() || isLawyer();
  allow write: if false; // Cloud Functions seulement
}
```

### 4.5 B : restriction C8, en dernier

```diff
  allow read: if signedIn() && (
    resource.data.driverId == uid()
    || isAdmin()
-   || (isLawyer() && (resource.data.lawyerId == uid() || resource.data.status == 'open'))
+   || (isLawyer() && resource.data.lawyerId == uid())
  );
```

### 4.6 Matrice de cas à tester sur émulateur

A = autorisé, R = refusé.

| Cas | Attendu |
|---|---|
| Création d'un SOS au format ancien client (`ville: "Douala"`), règles A puis B | A |
| Création avec `ville: ""`, `driverTelephone: ""`, `authority: null`, `position: null` | A |
| Création contenant `alertScope` | R |
| Création sans authentification | R |
| Profil : ancien client modifie `ville` d'un document contenant `villeConfirmee` | A |
| Profil : `villeConfirmee` de 41 caractères, ou d'un autre type | R |
| Profil : écrit par un autre utilisateur | R |
| Segment sans champ de coupure (ancien client) | A |
| Segment avec `interruptedAfter` ou `interruptedBefore` = `"reload"` | A |
| Segment avec une autre valeur ou `null` | R |
| Modification d'un segment existant pour ajouter la marque | R |
| Numéro : conducteur, SOS `open` puis `taken`, champ vide | A |
| Numéro : même valeur renvoyée (avant et après clôture) | A |
| Numéro : SOS clos et champ vide ; numéro différent déjà présent | R |
| Numéro : format invalide ; autre champ modifié en même temps | R |
| Numéro : anonyme non connecté, autre conducteur, avocat (assigné ou non) | R |
| Client qui écrit `alertScope` par mise à jour (conducteur, avocat) | R |
| `sos_board` : Q1 et Q2 par avocat ou admin | A |
| `sos_board` : lecture par conducteur, anonyme ; écriture par quiconque y compris admin client | R |
| Après B : `get` d'un SOS ouvert par un avocat non assigné ; ancienne requête `status == "open"` | R |
| Après B : Q3 par l'assigné, Q4 par le conducteur, `get` par l'admin | A |
| Après B : prise en charge par écriture seule, SOS ouvert | A |
| Après B : seconde prise du même SOS ; prise d'un SOS clos | R |
| Segments et audio : avocat non assigné, autre conducteur | R |

Tests côté fonction, hors règles : contenu exact de `sos_board` (quatre champs), suppression à la prise et à la clôture, exécutions croisées, ville libre remplacée par `""`, message Telegram sans mention GPS.

### 4.7 Constats sur les règles existantes, pour l'étape 6

Non corrigés ici ; aucun n'est à traiter en durcissant la création d'un SOS.
- **Les notes « privées » de l'avocat sont lisibles par le conducteur** : elles sont dans le document du SOS (`Case.tsx:218`, `rules:76-80`).
- L'avocat assigné peut repasser un SOS `closed` à `taken` (`rules:107-110`).
- Un avocat dont la validation est retirée garde la lecture des segments et de l'audio de ses SOS (`rules:119`, `storage.rules:24-28` ne vérifient pas le rôle).
- À la création, un client peut écrire `notifiedAt`, `notifiedCount`, `lawyerNom`, `takenAt`, `notes` (`rules:69-73`).

---

## 5. Migration, déploiement, retour arrière

### 5.1 Documents existants

| Données | Traitement |
|---|---|
| Profils à « Douala » | Aucune migration : `villeConfirmee` absent déclenche la demande, et le SOS part avec `ville: ""` |
| SOS sans `alertScope` | Aucune migration |
| Segments sans marque de coupure | Aucune migration |
| File locale ancienne | Lue telle quelle |
| SOS encore ouverts au moment de la bascule C8 | **Seule reprise nécessaire** : créer leur fiche `sos_board` (copie, aucune donnée existante modifiée). Sans elle, ils disparaissent des tableaux. Inutile s'il n'y en a aucun |

Aucune suppression de données ni de champ.

### 5.2 Ordre

1. Index seuls (`--only firestore:indexes`), attendre qu'ils soient actifs.
2. Règles A.
3. Fonctions : audience, `alertScope`, `sos_board`, message Telegram sans GPS.
4. Reprise des SOS ouverts vers `sos_board`.
5. Client : envoi fiabilisé et tableau avocat sur `sos_board`, écriture seule pour « Je prends », dossier avant prise. Les avocats partenaires doivent accepter la mise à jour (invite PWA, non forcée).
6. Client conducteur : absence de ville, confirmation, numéro, tampon audio.
7. Règles B, une fois les avocats à jour, **avant tout pilote**.

Le script `deploy:rules` de `package.json` déploie Firestore et Storage ensemble, index compris : ne pas l'utiliser pour l'étape 1. Les règles A et B sont deux versions successives du même fichier : B ne doit pas partir avec A.

### 5.3 Anciens clients

| Client | Effet |
|---|---|
| Conducteur ancien | Le SOS est créé comme aujourd'hui à toutes les étapes |
| Conducteur nouveau, anciennes fonctions | Dangereux : `ville: ""` n'alerte aucun avocat. Les fonctions passent avant |
| Conducteur nouveau, anciennes règles | Segments marqués, numéro et `villeConfirmee` refusés. Les règles passent avant |
| Avocat ancien, après l'étape 3 | Ne voit pas les SOS sans ville ni élargis (Telegram arrive, mais la prise se fait depuis le tableau) |
| Avocat ancien, après l'étape 7 | Tableau et prise en erreur ; ses dossiers assignés restent lisibles |

Le cache persistant d'un avocat peut garder d'anciennes données de SOS ouverts après la restriction.

### 5.4 Retour arrière

- **Ne jamais retirer une clé d'une liste `hasOnly`** une fois des données écrites.
- Règles B : réversibles en remettant la condition, au prix de la protection C8.
- Fonctions : revenir à l'ancienne `sosNotify` alors que des clients envoient `ville: ""` supprimerait toute alerte pour eux. Corriger en avant.
- `sos_board` peut rester en place sans effet sur les anciens comportements.
- Client : toute version de repli doit conserver la purge de `jasam-control`.

---

## 6. Conservation et suppression

### 6.1 `deleteMyAccount` aujourd'hui (`fn:212-229`)

| Effacé | Laissé |
|---|---|
| `users/{uid}`, `lawyers/{uid}`, compte Auth | Documents `sos_alerts` du conducteur, avec `driverId` |
| Dans ses SOS : `driverNom`, `driverTelephone`, `plaque` | `position`, `positionAccuracy`, `ville`, dates, `notes` (qui peuvent nommer le conducteur) |
| | Segments `chunks` et fichiers audio (la voix identifie) |
| | `status` : un SOS `open` reste ouvert, visible des avocats, et plus personne côté conducteur ne peut le clore |
| | Pour un avocat : `lawyerId`, `lawyerNom`, `lawyerTelephone` dans les SOS pris, qui restent `taken` |
| | `meta/infractions.publishedBy` pour un admin |
| | Sur le téléphone : toutes les bases IndexedDB, cache Firestore, `localStorage`, caches (le client se déconnecte seulement, `Profile.tsx:303-304`) |

Le texte affiché (« détachés de votre identité », `Profile.tsx:413-416`) est plus fort que ce que fait le code : l'identifiant, la position et la voix subsistent. Les segments restés en file après suppression ne peuvent plus partir (nouveau compte anonyme) et peuvent bloquer les envois suivants (X3).

La déconnexion et « Effacer l'historique » (`History.tsx:80`) ne touchent ni la file ni les données serveur.

### 6.2 Cohérence avec les ajouts

| Ajout | À prévoir |
|---|---|
| `villeConfirmee` | effacé avec `users/{uid}` |
| `jasam.driverInfo`, `jasam-outbox`, `jasam-control` | à purger par le client à la suppression du compte |
| File d'envoi | sort à décider : la purger détruit une preuve pas encore envoyée (§8) |
| `driverTelephone` ajouté après coup | déjà vidé par la fonction |
| `sos_board` | aucune donnée personnelle ; disparaît quand le SOS n'est plus ouvert |

Aucune suppression nouvelle de données serveur n'est proposée sans validation explicite.

### 6.3 Durées

Seule durée décidée : 24 heures pour l'audio récupéré sur le téléphone. Aucune durée légale n'est inventée ici. Il n'existe aujourd'hui aucune expiration côté serveur ; les durées à fixer sont listées au §8.

---

## 7. Volumes et coûts

### 7.1 Hypothèses

- Un SOS : 10 segments au déclenchement et 20 en direct (10 minutes), soit 30.
- Alerte nationale ; `L` avocats vérifiés et disponibles dans le pays, `D` tableaux ouverts ; 5 avocats dans la ville ; un conducteur qui suit, un avocat assigné qui écoute tout.
- Après `sos_board`. Valeurs approximatives, sans reconnexions ni réessais.

### 7.2 Par SOS

| Lectures Firestore | Nombre |
|---|---|
| Règles des segments (`get` du parent) | 30 |
| Règles Storage à l'envoi (`firestore.get`) | 30 |
| Fonction `sos_board` (environ 10 déclenchements, 2 lectures) | 20 |
| `sosNotify` | environ 7, plus `L` |
| Suivi du conducteur (document, segments) | environ 40 |
| Avocat assigné (document, segments, écoute de l'audio) | environ 66 |
| Tableaux ouverts | au plus 3 `D` |
| **Total** | **environ 195 + L + 3 D** |

| Cas | Lectures | Écritures |
|---|---|---|
| L = D = 20 | environ 275 | environ 43, et 1 suppression |
| L = D = 100 | environ 600 | environ 43, et 1 suppression |

Messages Telegram : `L` par alerte nationale.

### 7.3 Quotas gratuits Firestore

Vérifiés le 2026-12-25 sur https://firebase.google.com/docs/firestore/pricing : 50 000 lectures, 20 000 écritures et 20 000 suppressions par jour, 1 Gio stocké, 10 Gio de sortie par mois, pour une seule base par projet. La même page confirme la facturation des `get` de règles, des documents ajoutés ou modifiés dans une écoute (et retirés parce qu'ils ont changé, pas supprimés), et d'une requête entière après plus de 30 minutes de déconnexion.

Ordre de grandeur avec ces seuls SOS : environ 80 à 180 SOS par jour avant de dépasser les lectures ; environ 450 pour les écritures.

**Le risque principal n'est pas le SOS mais les tableaux.** Chaque ouverture lit jusqu'à 60 fiches et 50 dossiers. Un SOS ouvert n'expire jamais. Avec 60 fiches anciennes, 100 avocats ouvrant 5 fois par jour consomment environ 30 000 lectures sans aucun nouveau SOS.

### 7.4 Storage et Functions

- Environ 90 Ko par segment (24 kbit/s, 30 s ; taille réelle à mesurer, surtout en mp4), soit environ 2,7 Mo par SOS et 2,7 Go pour 1 000 SOS, sans expiration. Une écoute complète télécharge environ 2,7 Mo.
- Storage exige le plan Blaze. Les quotas sans frais dépendent du type et de la région du compartiment (https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024) ; ceux applicables à ce projet sont **à vérifier**.
- Quotas gratuits de Cloud Functions : **à vérifier**. La facturation des `firestore.get` depuis les règles Storage : **à vérifier**.
- L'objectif « 0 F CFA » reste conditionné au volume : prévoir une alerte de budget (étape 10).

---

## 8. À valider

### Décisions de l'utilisateur (2026-12-25)
Points 1 à 4 ci-dessous validés : (1) `alertScope` visible avant la prise en charge ; (2) anciens clients « Douala » traités comme Douala, puis tout le Cameroun si aucun avocat n'y est disponible ; (3) effacement à la réouverture accepté, audio jamais réutilisé après 24 heures ; (4) segments d'un SOS déjà déclenché envoyés même après 24 heures. Les points 5 à 7 restent ouverts.

### Par l'utilisateur
1. `alertScope` lisible dans `sos_board` avant la prise (indispensable au filtre), et badge « Alerte nationale » affiché ou non.
2. Anciens clients envoyant « Douala » : traiter comme Douala (proposé) ou comme national (§2.2).
3. Règle des 24 heures : départ à la fin de chaque segment ; effacement seulement à la réouverture si l'application reste fermée.
4. Segments d'un SOS déjà déclenché, retrouvés après plus de 24 heures : envoyer ou effacer.
5. `sos_board` comme mécanisme de C8 (confirmation à l'étape 6).
6. Suppression du compte : sort de `position`, `notes`, audio, `driverId`, des SOS encore ouverts, et des segments en file sur le téléphone.
7. Durées de conservation, à fixer avec un juriste : SOS clos, SOS jamais pris, audio, position, profils, comptes avocats refusés ou retirés, comptes anonymes inactifs, journaux des fonctions.

### Points ouverts et ce qui changerait

| Point | Effet sur le modèle |
|---|---|
| V1, consentement | Change `canSyncProfile()`, éventuellement un champ daté et sa version dans `users` (liste `hasOnly` à étendre, déployée avant le client). Jamais exigé par la règle de création d'un SOS |
| V3, démarrage automatique | Aucun |
| V5, GPS à la préparation | Aucun : aucune coordonnée conservée |
| V7, légalité de l'enregistrement | Peut changer les durées, l'accès ou la conservation de l'audio |
| V8, fiches non validées | Aucun sur le schéma (`valide` existe) ; filtrage à la publication possible |
| V9, performances | Aucun sur le schéma |

## 9. Suggestions (non demandées, non incluses)

- `hasPosition` et `hasPhone` dans `sos_board`, s'ils sont jugés utiles à l'avocat avant la prise : dépasse la décision 3.
- Expiration ou clôture des SOS ouverts anciens, pour le coût des tableaux et la lisibilité.
- Notes de l'avocat dans une sous-collection lisible par lui seul (correction du constat §4.7, avec reprise des notes existantes à valider).
- Marque de coupure sur le document du SOS, pour le cas sans reprise ni morceau récupérable.
- Refuser la prise en charge à un avocat hors de la ville tant que l'alerte n'est pas nationale.

## 10. Non vérifié

- Aucune exécution : ni application, ni tests, ni émulateurs ; syntaxe des règles proposées non compilée.
- Transaction en écriture seule pour « Je prends ».
- Index sur un projet réel ; volume réel des données existantes, dont les SOS ouverts.
- Région du compartiment Storage, quotas Storage et Functions applicables.
