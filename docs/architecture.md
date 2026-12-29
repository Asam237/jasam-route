# Architecture : évolution de JASAM-ROUTE

> **Mise à jour du 2026-12-28 : Firebase est remplacé par Cloudflare (ADR-009, §11).** Ce qui décrit Firestore, Storage, les Cloud Functions, les règles et l'ordre de déploiement est conservé pour l'historique. Le fonctionnement sur le téléphone (audio, file d'envoi, SOS) reste valable. État actuel du serveur : `docs/documentation.md` §5 et 6.

Statut : brouillon à valider. Date : 2026-12-25. Sources : `docs/brief.md`, `docs/specs-fonctionnelles.md`, `docs/direction-artistique.md`, `docs/avancement.md`, `apps.md`, lecture du code. Rien n'a été exécuté.

Il s'agit de faire évoluer l'application existante, pas de la réécrire.

**Règles absolues**
1. Un SOS n'est jamais bloqué ni retardé par une étape ajoutée.
2. La chaîne de hash reste vérifiable.
3. La fin d'un contrôle sans SOS efface tout l'audio.

**Décisions de l'utilisateur intégrées (2026-12-25)**

| Réf. | Décision |
|---|---|
| D1 | Ville renseignée : avocats disponibles de la ville, puis tout le Cameroun si aucun n'y est disponible. Sans ville : tout le Cameroun directement. |
| D2 | Profils déjà à « Douala » (valeur préremplie) : demander une confirmation, hors contrôle, sans bloquer le SOS. |
| D3 | Barre SOS fixe et accueil sans les tuiles : acceptés. |
| D4 | Après rechargement : reprise par un appui sur « Reprendre », jamais automatique. Durée de conservation : ouverte. |

D1 remplace, dans les autres documents, « l'alerte reste limitée à la ville ».

---

## 1. État actuel

### 1.1 Modules

| Module | Rôle |
|---|---|
| `src/routes/` | Écrans. Aucun n'importe `firebase/*` directement ; ils passent par `src/lib/db.ts` |
| `src/audio/recorder.ts` | Boucle de 10 segments de 30 s, en mémoire vive |
| `src/audio/queue.ts` | File d'envoi IndexedDB (SOS et segments), hachage et chaînage |
| `src/audio/hash.ts` | SHA-256 et vérification de la chaîne |
| `src/sos/vigilance.ts` | Session de contrôle, hors des composants React |
| `src/sos/uploader.ts` | Envoi idempotent et reprises |
| `src/lib/` | Client Firebase, session, profil, accès aux données |
| `functions/src/` | `sosNotify`, webhook Telegram, publication, rôles, suppression de compte |

### 1.2 Flux actuel

```mermaid
sequenceDiagram
  participant C as Conducteur
  participant V as vigilance.ts
  participant R as recorder.ts (RAM)
  participant Q as queue.ts (IndexedDB)
  participant U as uploader.ts
  participant F as Firestore / Storage
  participant N as sosNotify
  participant A as Avocat
  C->>V: Début de contrôle
  V->>R: start(), 10 x 30 s
  C->>V: Appui de 3 s
  V->>R: cut() puis snapshot()
  V->>Q: createPendingSos, enqueueSegments (hash + chaîne)
  V->>U: kickUploads()
  U->>F: sos_alerts/{id}, puis fichiers et chunks
  F->>N: onDocumentCreated
  N->>A: Telegram (avocats de la ville)
  A->>F: « Je prends » (transaction)
```

### 1.3 Défauts existants qui touchent directement ce chantier

| Réf. | Défaut | Preuve | Effet |
|---|---|---|---|
| X1 | Avant un SOS, l'audio n'existe qu'en mémoire vive | `recorder.ts:44`, `160-164` | Tout est perdu au rechargement (C7) |
| X2 | Pendant un envoi, un nouvel appel à `processQueue` renvoie l'exécution en cours et n'en prévoit pas d'autre. Celle-ci a déjà lu la liste des SOS et des segments | `uploader.ts:116-125`, `152-153` | Un SOS ou un segment ajouté pendant un envoi attend le déclencheur suivant (segment suivant, retour du réseau, retour à l'écran, réouverture) |
| X3 | Une erreur sur un SOS interrompt la boucle entière | `uploader.ts:122-149` | Un ancien SOS refusé (par exemple après un changement de compte) peut bloquer le nouveau |
| X4 | Position et fin du direct partent après tous les segments ; un envoi Storage peut être réessayé jusqu'à 10 min | `uploader.ts:125-138` ; `DEFAULT_MAX_UPLOAD_RETRY_TIME` du SDK installé (11.10.0) | L'avocat reçoit le GPS tard en 3G |
| X5 | `update()` d'idb-keyval écrit la valeur renvoyée, même `undefined`. Une position reçue après la suppression du SOS crée une entrée vide | `queue.ts:113`, `120`, `160` ; `uploader.ts:123` | `listed.synced` échoue sur `undefined` : **tous les envois suivants sont bloqués** |
| X6 | Le SOS n'est créé qu'après `cut()` (jusqu'à 3 s), et une erreur audio l'annule | `vigilance.ts:125-141`, `recorder.ts:171-174` | Retard ou échec du SOS causé par l'audio |
| X7 | L'état de la chaîne n'est écrit qu'après toute la série de segments | `queue.ts:89-106` | Un arrêt au milieu peut réutiliser un numéro de segment |
| X8 | Le suivi écoute le document une seule fois. Si le SOS n'existe pas encore, les règles refusent et l'écoute n'est pas relancée | `SosStatus.tsx:42-50` ; `firestore.rules:76-80` | « SOS enregistré sur le téléphone » peut rester affiché après l'envoi |
| X9 | Un SOS inconnu de la file est considéré comme synchronisé | `queue.ts:145` | État faux possible |
| X10 | Aucune limite de longueur avant l'envoi ; les règles refusent au-delà | `uploader.ts:44-47`, `firestore.rules:88-91` | Un champ trop long ferait refuser le SOS |
| X11 | La ville, texte libre venu du téléphone, est insérée dans un message Telegram en Markdown | `functions/src/index.ts:55`, `telegram.ts:14`, `30` | Un compte anonyme peut y glisser un texte ou un lien |
| X12 | `beforeunload` n'est installé que sur l'écran de contrôle | `Vigilance.tsx:121-129` | Voir C7 |

X2, X3, X5 et X6 contredisent la règle absolue n° 1. Ils sont à corriger en premier.

---

## 2. Cible

```mermaid
flowchart TB
  subgraph Telephone
    UI[routes + components] --> V[sos/vigilance]
    V --> R[audio/recorder]
    R -- fragment toutes les 5 s --> B[(audio/controlBuffer<br/>IndexedDB jasam-control)]
    B -- récupération au démarrage --> V
    V --> Q[(audio/queue<br/>IndexedDB)]
    I[(lib/driverInfo<br/>localStorage)] --> V
    O[(sos/phoneOutbox)] --> UD
    Q --> UD[Boucle documents<br/>SOS, position, numéro]
    Q --> UA[Boucle audio<br/>fichiers, chunks, fin du direct]
  end
  UD --> FS[(Firestore)]
  UA --> FS
  UA --> ST[(Storage)]
  FS --> N[sosNotify]
  N -- 1. ville --> T[Telegram]
  N -- 2. pays si aucun envoi réussi --> T
  FS --> A[Tableau avocat]
```

---

## 3. US-10 : conserver et récupérer l'audio

### 3.1 Ce que fait `recorder.ts`

- `rec.start()` est appelé sans intervalle (`recorder.ts:153`) : les données n'arrivent qu'à l'arrêt du segment, au bout de 30 s (`155-157`).
- Le hachage n'est pas fait ici. Il est fait à la mise en file, donc au SOS (`queue.ts:90-104`).
- Perte actuelle au rechargement : **tout** l'audio avant SOS ; après SOS, jusqu'à 30 s (segment en cours).

### 3.2 Choix du mécanisme

| Option | Perte maximale | Conséquence |
|---|---|---|
| A. Écrire chaque segment terminé | Environ 30 s | Le plus simple ; perd souvent le moment important |
| **B. `start(5000)` et réécriture du segment en cours à chaque fragment (recommandé)** | Environ 5 s, plus le temps d'écriture | Quelques dizaines de Ko par écriture ; lisibilité d'un segment tronqué à tester sur iPhone |

B contient A : si le test iPhone échoue, on n'écrit que les segments terminés sur cette plateforme.

La spécification garantit la lecture de l'ensemble des morceaux d'un enregistrement **terminé**, pas celle d'un enregistrement coupé (https://www.w3.org/TR/mediastream-recording/). La lecture d'un segment tronqué est donc **à tester** (webm sur Android, mp4 sur iPhone).

En complément, `requestData()` est appelé quand la page passe en arrière-plan : c'est le dernier moment fiable pour sauvegarder (https://developer.chrome.com/docs/web-platform/page-lifecycle-api).

La boucle de 10 segments de 30 s ne change pas.

### 3.3 Stockage : `src/audio/controlBuffer.ts` (nouveau)

Une base `jasam-control`, un magasin `buffer`, avec `idb-keyval`, déjà présent. Il faut une base neuve : `createStore` ne crée son magasin qu'à la création de la base.

| Clé | Valeur |
|---|---|
| `s:{controlId}` | `{ controlId, startedAt, authority, status: "active" \| "ending", lastWriteAt }` |
| `a:{controlId}:{idx}` | `{ idx, blob, startedAt, durationMs, mimeType, complete, interruptedAfter? }` |

- `idx` est le numéro du segment dans le contrôle, distinct de `seq`, numéro dans le SOS.
- À l'ajout d'un segment, ceux qui sortent des 10 derniers sont supprimés. Taille : environ 1 Mo.
- Écriture en arrière-plan, jamais attendue par le démarrage ni par le SOS.

### 3.4 Récupération

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> recording: Début de contrôle
  recording --> live: SOS
  recording --> idle: Terminer (tout effacer)
  idle --> recovered: ouverture, contrôle orphelin trouvé
  recovered --> recording: Reprendre (sans SOS)
  recovered --> live: SOS avec l'audio récupéré
  recovered --> idle: Terminer (tout effacer)
  live --> liveInterrupted: rechargement après SOS
  liveInterrupted --> live: Reprendre
  live --> idle: Terminer
  liveInterrupted --> idle: Terminer
```

1. `main.tsx` lance `recoverControlOnBoot()` tout de suite, sans attendre Firebase ni l'inactivité du navigateur.
2. Statut `ending` : effacer sans rien proposer.
3. Statut `active` et contrôle non tenu par un autre onglet (3.7) : état `recovered`, avec durée et heure du dernier son.
4. **Reprendre** : un appui, jamais automatique (D4). Un nouvel enregistreur démarre avec les segments récupérés et continue leur numérotation.
5. **SOS sans reprendre : oui.** La file n'a besoin que de segments (`queue.ts:84`) ; seul `vigilance.ts:110` exige un enregistreur actif. Dans l'état `recovered`, `triggerSos` crée le SOS, puis charge et met en file l'audio récupéré, sans micro. Si l'audio est illisible, le SOS part quand même.
6. **Rechargement après un SOS** : le `PendingSos` portant le même `controlId` fait foi. Les segments restants rejoignent automatiquement la file, puisque le SOS est déjà décidé. Le micro ne reprend que sur appui.
7. Démarrer un nouveau contrôle n'efface jamais un contrôle orphelin ; il est proposé de nouveau ensuite.

### 3.5 Chaîne de hash et interruption visible

- La chaîne commence toujours au SOS, `seq` 0. `verifyChain` ne change pas.
- Après rechargement, `nextSeq` et `lastHash` sont relus dans `PendingSos` : la chaîne continue.
- Anti-doublon : chaque segment en file porte `srcIdx`, et `PendingSos` garde `lastSrcIdx`. Au retour, seuls les `idx` supérieurs sont ajoutés.
- L'état de la chaîne est enregistré après **chaque** segment (corrige X7). Au démarrage, il est réaligné sur le plus grand `seq` présent dans la file.

**Rendre la coupure visible**

| Option | Conséquence |
|---|---|
| Déduire la coupure des heures seulement | Aucun changement serveur ; la cause reste inconnue |
| **Champ facultatif `interruptedAfter: "reload"` sur le dernier segment avant la coupure, plus écart calculé (recommandé)** | Une clé de plus dans les règles ; visible même si l'enregistrement ne reprend pas |
| Segment spécial sans audio | Refusé : casse le lecteur et le type `audio/*` exigé (`storage.rules:22`) |

Une fonction pure `findGaps()` dans `hash.ts` compare `recordedAt + durationMs` au segment suivant. Le conducteur et l'avocat voient « Interrompu de 14:07 à 14:09 (rechargement) ».

Limite à ne pas cacher : le hash couvre l'audio et le lien au segment précédent, **pas** l'heure du téléphone, la durée ni cette mention. Les règles empêchent leur modification après envoi, mais ils restent déclarés par le téléphone.

### 3.6 Effacement

Fin sans SOS, dans cet ordre :
1. statut `ending` écrit ; toute écriture ultérieure pour ce `controlId` est ignorée ;
2. enregistreur arrêté ;
3. toutes les clés du contrôle supprimées dans une seule transaction (`delMany`) ;
4. message « effacé » affiché seulement après succès.

Si l'application est tuée entre-temps, l'effacement se termine à l'ouverture suivante. Si l'effacement échoue, le message le dit et l'opération est retentée.

Après un SOS, un segment quitte `controlBuffer` dès qu'il est écrit dans la file.

« Effacer l'historique » utilise une autre base (`history.ts:13`) et ne touche pas à l'audio. En revanche, `patchControl` y a le même défaut que X5 (`history.ts:20`), à corriger.

**Conséquence vie privée** : l'audio d'un contrôle en cours est désormais écrit sur le téléphone. Il reste lisible si le conducteur ne revient jamais ou si le téléphone est saisi. La durée de conservation est une question ouverte (§13). Une suppression IndexedDB ne garantit pas l'effacement physique de la mémoire.

### 3.7 Plusieurs onglets

| Sujet | Conception |
|---|---|
| Ne pas « récupérer » un contrôle encore actif ailleurs | L'onglet qui enregistre tient un verrou Web Locks `jasam-control:{controlId}`, demandé sans attendre. Verrou pris : contrôle actif ailleurs |
| Libération | À la fermeture du document (https://www.w3.org/TR/web-locks/). Le cas d'un plantage n'est pas décrit : **à tester** |
| Navigateur sans Web Locks | Contrôle supposé actif si `lastWriteAt` date de moins de 20 s |
| Verrou encore tenu juste après un rechargement | Nouvel essai après 1 s |
| Démarrer dans un second onglet | Autorisé, comme aujourd'hui |
| Envoi de la file | **Aucun verrou** : un onglet figé pourrait bloquer un SOS. Les doubles envois sont déjà sans effet (`uploader.ts:58-63`, `102-106`) |
| Mise à jour lancée depuis un autre onglet | Le module PWA recharge les onglets où l'invite a été reçue (`vite-plugin-pwa`, `register.js:52-54`). Ne pas proposer la mise à jour si un verrou de contrôle existe : **à tester** |

### 3.8 Quota plein ou IndexedDB absent

- Pendant le contrôle : l'enregistrement continue en mémoire ; l'état `protection: "off"` est exposé pour l'interface.
- Au SOS : si l'écriture échoue, libérer `controlBuffer` (la copie en mémoire suffit) et réessayer. Si l'échec persiste, `queue.ts` garde le SOS en mémoire et l'envoie. L'écran précise de ne pas fermer l'application.
- Safari peut effacer les données d'un site sans interaction pendant 7 jours d'utilisation ; `persist()` affiche une demande dans Firefox (https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria). `persist()` n'est donc pas appelé pendant un contrôle.

### 3.9 Avertissement de fermeture

`beforeunload` passe de `Vigilance.tsx` à `vigilance.ts`, actif sur toutes les pages tant qu'un enregistrement tourne. Sur mobile, cet événement peut ne pas être émis à la fermeture de l'onglet ou du navigateur (source Chrome ci-dessus). C'est une aide, pas la protection : la protection est `controlBuffer`.

---

## 4. Alerte : ville, puis Cameroun

### 4.1 Représentation de l'absence de ville

| Option | Conséquence |
|---|---|
| **`ville: ""` (recommandé)** | Déjà accepté par les règles (`firestore.rules:14`, `88`) ; aucun changement de type |
| `ville: null` ou champ absent | Refusé par les règles actuelles : un client en avance **perdrait le SOS** |

| Lieu | Changement |
|---|---|
| File locale | `ville: string`, vide si inconnue ; `vigilance.ts:130` perd `\|\| "Douala"` |
| Firestore | `ville` = ville demandée, jamais modifiée. Nouveau champ `alertScope`, écrit par le serveur seulement |
| Règles | Création inchangée. `alertScope` ne doit **pas** entrer dans `sosKeys()` : un client ne peut pas le déclarer |
| `sosNotify` | Repli `"Douala"` retiré (`index.ts:55`) ; ville comparée à la liste officielle. Vide, absente ou inconnue : tout le pays, et le texte reçu n'est jamais recopié dans Telegram (corrige X11) |
| Profil | `Profile.tsx:34`, `46` et `db.ts:40` ne préremplissent plus « Douala » |

### 4.2 « Aucun avocat disponible » : définition

| Critère possible | Limite |
|---|---|
| Aucun candidat (`verifie` et `disponible`) dans la ville | Un avocat sans Telegram relié empêcherait l'élargissement alors que personne n'est prévenu |
| Aucun candidat avec Telegram relié | Un compte Telegram bloqué empêcherait l'élargissement |
| **Aucun envoi Telegram réussi dans la ville (retenu)** | Couvre les trois cas |

**Règle : on élargit au pays si le nombre d'envois réussis dans la ville est zéro**, quelle qu'en soit la cause, y compris une erreur de lecture des avocats.

- Un avocat de la ville sans Telegram ne compte pas comme alerté, mais voit toujours le SOS dans son tableau.
- Un envoi expiré a pu arriver : on élargit quand même, en faveur du conducteur.
- Un envoi réussi n'est pas une lecture. L'interface dit « alerté », jamais « a vu ».
- Pas d'élargissement après un délai sans réponse (non demandé, §13).

### 4.3 Déroulement de `sosNotify`

```mermaid
flowchart TD
  S[SOS créé] --> D{notifiedAt déjà présent ?}
  D -- oui --> X[Fin]
  D -- non --> V{Ville reconnue ?}
  V -- non --> P[alertScope = country]
  V -- oui --> C[Envoi aux avocats de la ville]
  C --> K{Au moins un envoi réussi ?}
  K -- oui --> Y[alertScope = city]
  K -- non --> O{SOS encore ouvert ?}
  O -- oui --> P
  O -- non --> E
  P --> W[Écrire alertScope, puis envoyer au reste du pays]
  Y --> E[Écrire notifiedAt et notifiedCount]
  W --> Z{Zéro envoi réussi ?}
  Z -- oui --> G[Alerte du chat admin, si configuré]
  Z -- non --> E
  G --> E
```

- Envoi simultané dans chaque vague ; expiration de 10 s par envoi (`telegram.ts:34`). L'élargissement ajoute donc environ 10 s au pire.
- Les avocats de la ville déjà essayés sont exclus de la seconde vague, pour éviter un doublon.
- `alertScope: "country"` est écrit **avant** le second envoi : le SOS apparaît déjà dans les tableaux.
- Un événement peut être livré plusieurs fois (https://firebase.google.com/docs/functions/firestore-events), d'où le contrôle de `notifiedAt`. Deux exécutions simultanées pourraient encore doubler un message, sans conséquence sur le SOS.
- Telegram conseille environ 30 messages par seconde (https://core.telegram.org/bots/faq) : suffisant pour un pilote.
- La règle vit dans une fonction pure, `functions/src/audience.ts`. La changer ne touche ni le client ni les règles.

### 4.4 Portée enregistrée et affichée

| `ville` | `alertScope` | `notifiedCount` | Affichage |
|---|---|---|---|
| Yaoundé | absent | absent | Recherche d'un avocat à Yaoundé… |
| Yaoundé | `city` | 2 | 2 avocats alertés à Yaoundé |
| Yaoundé | `country` | 3 | Aucun avocat joint à Yaoundé : 3 alertés dans tout le Cameroun |
| vide | `country` | 3 | 3 avocats alertés dans tout le Cameroun |
| toutes | `country` | 0 | Aucun avocat n'a été alerté |

Le message « Aucun avocat disponible à {ville} » de la direction artistique (§4.5) n'a plus lieu d'être : zéro signifie désormais zéro dans tout le pays.

**Telegram** : « Nouveau SOS à {ville} » ; « Nouveau SOS, ville non précisée (alerte nationale) » ; « Nouveau SOS à {ville}, aucun avocat joint sur place (alerte nationale) ». Les textes « SOS de votre ville » sont à ajuster (`index.ts:119`, `Dashboard.tsx:158`, `Profile.tsx:128`, `173`, `232`).

### 4.5 Tableau avocat

`watchOpenSos(ville)` (`db.ts:96-105`) combine deux écoutes, sans doublon par identifiant :

1. `status == "open"` et `ville in [ma ville, ""]`, triées par date. L'index existant suffit : `in` et `==` utilisent le même index (https://firebase.google.com/docs/firestore/query-data/index-overview).
2. `status == "open"` et `alertScope == "country"`. **Nouvel index** : `status`, `alertScope`, `createdAt` décroissant.

Deux écoutes plutôt qu'une requête `or` : la première fonctionne même si `sosNotify` ou le nouvel index est en défaut. L'émulateur n'exige pas les index composites : l'index doit être vérifié sur un vrai projet (https://firebase.google.com/docs/emulator-suite/connect_firestore).

Badge de carte : « Alerte nationale », avec la ville si elle est connue. L'admin voit aussi les alertes nationales.

### 4.6 Ville confirmée ou héritée (D2)

« Douala » a pu être enregistré sans choix (`Profile.tsx:34`, `46`). Les autres villes ont forcément été choisies.

| Marqueur | Conséquence |
|---|---|
| Date `villeConfirmedAt` | Un ancien client peut changer la ville sans toucher la date : fausse confirmation |
| **`villeConfirmee`, copie de la ville confirmée (recommandé)** | Confirmée si égale à `ville` ; une modification ultérieure par un ancien client redemande la confirmation |

Règle : la ville est à confirmer si `ville == "Douala"` et `villeConfirmee != "Douala"`. Tout enregistrement par le nouveau client écrit les deux champs. `villeConfirmee` est ajouté à `validUser()` (`firestore.rules:18-21`).

La demande (« Votre ville est Douala ? Confirmer / Changer ») est une ligne de `PrepCard`, sur l'accueil. Elle n'apparaît ni pendant un contrôle, ni pendant un SOS, ni devant un audio récupéré. Elle peut être ignorée et fonctionne hors ligne.

**Portée tant que ce n'est pas confirmé**

| Option | Conséquence |
|---|---|
| Traiter comme Douala | Cible bien les vrais conducteurs de Douala. Ailleurs, un avocat de Douala disponible suffit à empêcher l'élargissement |
| **Traiter comme « sans ville » : tout le Cameroun (recommandé)** | Les avocats de Douala sont alertés aussi, donc aucun conducteur n'y perd. Davantage d'alertes, et données visibles par davantage d'avocats (§7) |

Choix isolé dans une fonction, `villeForSos()`. **À valider par l'utilisateur.**

### 4.7 Anciens clients

Un client non mis à jour envoie « Douala », choisi ou par défaut (`vigilance.ts:130`), sans moyen de distinguer. Recommandation : le traiter comme Douala, avec élargissement si personne n'y est joint. Le considérer comme national alerterait tout le pays pour les vrais SOS de Douala. L'écart disparaît avec les mises à jour.

---

## 5. US-02 : états réels du SOS

### 5.1 Envoi : deux boucles indépendantes

| Boucle | Contenu | Pourquoi |
|---|---|---|
| Documents | Création du SOS, position, numéro | Légère et urgente, n'attend jamais l'audio (corrige X4) |
| Audio | Fichiers, documents `chunks`, fin du direct | Peut être longue |

Chaque boucle :
- traite chaque SOS dans son propre bloc d'erreur, le plus récent d'abord (corrige X3) ;
- mémorise une demande reçue pendant son exécution et repart aussitôt (corrige X2) ;
- ignore et supprime les entrées vides (corrige X5) ;
- borne la durée des écritures Firestore, comme `withTimeout` aujourd'hui.

Avant l'envoi, les champs sont coupés aux longueurs des règles (corrige X10).

### 5.2 Nouvel ordre de `triggerSos`

1. Créer le `PendingSos`.
2. Passer en `live`, lancer la boucle documents et la demande de position.
3. Couper le segment en cours, copier les 10 segments, les mettre en file.
4. S'abonner aux segments suivants juste après la copie, avant d'attendre la mise en file. La file est sérialisée (`queue.ts:58-63`), donc l'ordre est conservé.

Le SOS part ainsi jusqu'à 3 s plus tôt et une erreur audio ne l'annule plus (corrige X6).

### 5.3 Dérivation des états

Une fonction pure et testée, `src/sos/sosState.ts` : `deriveSosState({ local, remote, online, now })`.

| État | Condition |
|---|---|
| `local` | `PendingSos` présent, `synced` faux, hors ligne |
| `sending` | Idem, en ligne |
| `confirmed` | `synced` vrai (écriture acquittée), ou `createdAt` présent sans écriture locale en attente |
| `notified` | `notifiedAt` présent et `notifiedCount > 0` |
| `none` | `notifiedAt` présent, `notifiedCount == 0`, pas d'avocat |
| `unconfirmed-alert` | Confirmé depuis plus de 60 s sans `notifiedAt` (fonction en échec ; délai et texte à valider) |
| `taken`, `opened`, `closed` | Champs existants |

- « Envoyé » repose sur l'acquittement du serveur, jamais sur la mise en file.
- `watchChunks` ne compte que les documents sans écriture en attente (`metadata.hasPendingWrites`).
- L'écoute du suivi est relancée quand `synced` devient vrai (corrige X8). L'état local s'affiche sans attendre le réseau.
- `queueStatus` ne renvoie plus « synchronisé » pour un SOS inconnu (corrige X9).

### 5.4 Position

`PendingSos` reçoit un champ local facultatif : `positionStatus: "pending" | "attached" | "denied" | "unavailable"`. « Position jointe » n'est affichée qu'une fois `positionSynced` vrai. Si la page est rechargée pendant la recherche, l'état devient `unavailable`. Rien ne retarde le SOS.

### 5.5 Reprise sans doublon

Les mécanismes actuels sont conservés : identifiant créé sur le téléphone, chemin fixe, création seule, comparaison du hash en cas de refus. S'y ajoutent `srcIdx` et la relance de boucle.

Cas restant : si le conducteur se connecte à un **autre** compte existant (`session.ts:103`), les segments en attente ne peuvent plus partir, car le SOS appartient à l'ancien identifiant. L'isolation des erreurs protège les nouveaux SOS, pas ces segments. À couvrir par un test et un message.

---

## 6. US-03 et US-05 : numéro et ville

### 6.1 Conservation locale : `src/lib/driverInfo.ts` (nouveau)

| Option | Conséquence |
|---|---|
| **`localStorage` (recommandé)** | Lecture immédiate au SOS ; déjà utilisé (`Home.tsx:18`, `session.ts:67`) |
| IndexedDB | Cohérent avec la file, mais lecture asynchrone au moment du SOS |

Contenu : `{ telephone, ville, villeConfirmee, uid, pending, updatedAt }`. Les accès sont protégés par `try/catch` ; une panne de stockage ne bloque rien.

- **Au SOS** : la saisie locale non synchronisée passe avant le profil serveur ; sinon profil serveur ; sinon copie locale. Cela couvre aussi un profil pas encore chargé.
- **Nettoyage** avant stockage : même normalisation que `db.ts:38`, longueurs des règles.
- **Synchronisation** vers `users/{uid}` : décidée par une seule fonction, `canSyncProfile()`. Jusqu'à la décision V1, elle garde la règle actuelle : seulement si le consentement est enregistré. Sans lui, la valeur reste sur le téléphone et sert au prochain SOS.
- **Suppression du compte** : efface `driverInfo` et les numéros en attente. **Déconnexion** : efface la copie issue du compte.
- **Autre compte connecté** : une valeur portant un autre `uid` est ignorée.

### 6.2 Numéro ajouté après le SOS

| Option | Conséquence |
|---|---|
| Écriture Firestore directe | Ne convient pas hors ligne sans suivi visible |
| Compter sur la file interne de Firestore | Peu de contrôle ; un refus serait silencieux |
| Compléter `PendingSos` | Impossible une fois le SOS envoyé et retiré de la file (`uploader.ts:145-146`) |
| **Petite boîte d'envoi séparée `src/sos/phoneOutbox.ts` (recommandé)** | Un seul chemin, que le SOS soit envoyé ou non |

Une entrée par `sosId`, dans une base `jasam-outbox`. La boucle documents l'envoie après la confirmation du SOS, puis la supprime. En cas de refus définitif (SOS clos), l'entrée est marquée en échec et l'écran le dit, sans boucle infinie. Le compte anonyme suffit.

**Règle proposée** (à finaliser à l'étape 6), séparée de la règle actuelle du conducteur (`firestore.rules:94-96`) :
- conducteur du SOS uniquement, statut différent de `closed` ;
- seul `driverTelephone` change, et il était vide ;
- format et longueur du numéro vérifiés.

Un second envoi identique ne modifie rien et doit être accepté : à couvrir par un test de règles. L'avocat voit le numéro sans rechargement, `Case.tsx` écoutant déjà le document.

---

## 7. C8 : données personnelles des SOS ouverts

Aujourd'hui, tout avocat lit nom, téléphone, plaque et position des SOS ouverts de tout le pays (`firestore.rules:79`) ; le filtre par ville n'est que dans l'interface. Les alertes nationales rendent cet accès courant. Une règle ne peut pas masquer un champ : la lecture porte sur le document entier (https://firebase.google.com/docs/firestore/security/rules-fields).

| Option | Protection | Effet sur le SOS | Coût |
|---|---|---|---|
| O1. Statu quo, champs masqués à l'écran | Aucune réelle | Aucun | Très faible |
| O2. Limiter la lecture à la ville ou à `alertScope == "country"` | Partielle ; nulle pour les alertes nationales | Aucun | Faible |
| O3. Données privées dans `sos_alerts/{id}/private/contact` | Forte | **Modifie l'envoi du conducteur** ; les anciens clients écrivent toujours au même endroit | Élevé |
| **O4. Tableau public `sos_board/{id}` écrit par une fonction (recommandé)** | Forte ; `sos_alerts` lisible par le conducteur, l'avocat assigné et l'admin | **Aucun**, même avec d'anciens clients | Moyen |

**O4 en détail**
- `sos_board/{id}` contient : `ville`, `alertScope`, `authority`, `createdAt`, `hasPosition`, `hasPhone`. Ni nom, ni numéro, ni plaque, ni coordonnées.
- Une fonction `onDocumentWritten` relit le SOS et recopie son état ; elle supprime la fiche dès que le SOS n'est plus ouvert. L'ordre des événements n'étant pas garanti, elle ne se fie jamais au contenu de l'événement.
- « Je prends » : `takeSos` lit aujourd'hui le SOS avant d'écrire (`db.ts:113-127`), ce qui serait refusé. Une simple écriture suffit : la règle vérifie déjà que le SOS est ouvert et libre (`firestore.rules:99-104`).
- `Case.tsx` affiche la fiche publique avant la prise en charge.
- Inconvénients : le tableau dépend de la fonction ; les anciens clients avocats ne fonctionnent plus dès que la lecture est restreinte. Il faut donc les mettre à jour avant.

Avant l'étape 6, le tableau utilise le §4.5. Si O4 est retenu, seul l'intérieur de `watchOpenSos` change. **À soumettre : traiter C8 avant ou après l'activation des alertes nationales.** Recommandation : avant tout pilote réel.

---

## 8. Organisation du code

| `CLAUDE.md` | Existant | Proposition |
|---|---|---|
| `src/app/` | `src/routes/` | Garder |
| `src/features/<nom>/` | `src/sos/`, `src/audio/`, `src/legal/` | Garder : ce sont déjà des modules métier |
| `src/lib/` | `src/lib/` | Garder |
| `src/components/ui/` | `src/components/ui.tsx` | Garder |
| `src/server/` | `functions/src/`, règles Firestore et Storage | Garder |

Aucun déplacement de fichier : il n'apporterait rien et rendrait la revue plus difficile. Règles pour le nouveau code :
- un écran ne touche ni à IndexedDB ni à Firebase ; il passe par `sos/`, `audio/` ou `lib/` ;
- les décisions sont des fonctions pures (`sosState`, `audience`, `villeForSos`, `findGaps`) ;
- `lib/config.ts`, `driverInfo.ts` et `controlBuffer.ts` n'importent jamais Firebase, pour garder l'accueil léger.

**Nouveaux fichiers**

| Fichier | Rôle |
|---|---|
| `src/audio/controlBuffer.ts` | Audio du contrôle en cours |
| `src/sos/sosState.ts`, `src/sos/useSosProgress.ts` | États du SOS et leur hook |
| `src/sos/phoneOutbox.ts` | Numéro ajouté après SOS |
| `src/lib/driverInfo.ts` | Numéro et ville locaux |
| `functions/src/audience.ts` | Choix des destinataires |
| `src/components/SosState.tsx`, `SosDock.tsx`, `ControlBar.tsx`, `PrepCard.tsx` | Voir direction artistique §3.2 |

**Emplacement de chaque story**

| Story | Emplacement principal |
|---|---|
| US-01 | `Home.tsx`, `Vigilance.tsx`, `vigilance.ts` |
| US-02 | `uploader.ts`, `sosState.ts`, `SosState.tsx`, `SosStatus.tsx` |
| US-03 | `driverInfo.ts`, `PrepCard.tsx`, `Profile.tsx` |
| US-04 | Tests à côté du code, `tests/rules/`, `tests/e2e/` |
| US-05 | `phoneOutbox.ts`, `SosStatus.tsx`, `firestore.rules` |
| US-06 | `MicTest.tsx`, `PrepCard.tsx`, `InstallGuide.tsx` |
| US-07 | `SosDock.tsx`, `Vigilance.tsx` |
| US-08, US-09 | `ui.tsx` et écrans ; `Profile.tsx` |
| US-10 | `recorder.ts`, `controlBuffer.ts`, `vigilance.ts`, `ControlBar.tsx` |

---

## 9. Tests (US-04)

Présent : Vitest en environnement Node, tests `src/**/*.test.ts` (`vite.config.ts:70-73`). `firebase-tools` n'est pas dans le projet ; le `README.md` le fait installer globalement.

| Niveau | Ce qui est testé | Outil |
|---|---|---|
| Unitaire | Audience, états du SOS, ville à confirmer, coupures, chaîne, appui de 3 s (logique extraite de `SosButton`) | Vitest, présent |
| Intégration locale | Enregistreur (faux `MediaRecorder` écrit à la main), file, envoi avec réseau simulé, récupération, effacement, quota plein | Vitest + `fake-indexeddb` |
| Règles | Numéro après SOS, `villeConfirmee`, `interruptedAfter`, `alertScope` refusé au client, lectures avocat | `@firebase/rules-unit-testing` + émulateurs |
| Navigateur réel | Rechargement pendant un contrôle, SOS hors ligne puis en ligne, deux onglets | Playwright, Chromium avec micro simulé |
| Manuel | Android d'entrée de gamme en 3G, iPhone, TalkBack, VoiceOver | Protocole dans `docs/rapport-qa.md` |

**Ajouts, tous en développement seulement, gratuits, sans effet sur le poids de l'application**

| Paquet | Justification |
|---|---|
| `fake-indexeddb` | Node n'a pas d'IndexedDB. Sans lui, ni la récupération ni la file ne sont testables automatiquement |
| `@firebase/rules-unit-testing` | Outil officiel, nécessaire au critère 4 de US-04 (https://firebase.google.com/docs/rules/unit-tests) |
| `@playwright/test` | Seul moyen automatisé de vérifier un vrai rechargement. **Peut être différé** au profit d'un essai manuel ; télécharge un navigateur |

Zod n'est pas ajouté : il n'y a pas de Server Action. La validation est faite par les règles Firestore et dans les fonctions. Cet écart avec `CLAUDE.md` est inclus dans l'ADR-001.

**Windows** : scripts npm sans syntaxe POSIX.
- `npm test` : unitaire et intégration, sans Java ;
- `npm run test:rules` : `firebase emulators:exec --only firestore,storage "vitest run --config vitest.rules.config.ts"` ;
- la documentation actuelle demande Node 22 et un JDK 25 ou plus pour les émulateurs (https://firebase.google.com/docs/emulator-suite/install_and_configure). La version installée ici n'a pas été vérifiée.

**Scénarios obligatoires** : ceux de US-04, plus un test par défaut X2 à X10, arrêt à chaque étape de `triggerSos`, fin sans SOS avec écriture en cours, SOS depuis l'audio récupéré, ancienne file lue par le nouveau client, élargissement dans les trois cas du §4.2.

---

## 10. Compatibilité et ordre de déploiement

| Combinaison | Résultat |
|---|---|
| Ancien client conducteur, nouveau serveur | Fonctionne. Envoie « Douala » (§4.7) |
| Nouveau client conducteur, ancienne fonction | **Dangereux** : `ville: ""` ne correspond à aucun avocat |
| Nouveau client conducteur, anciennes règles | **Dangereux** : segment portant `interruptedAfter`, numéro tardif et `villeConfirmee` refusés |
| Ancien client avocat, SOS national | Telegram arrive, mais le SOS n'apparaît pas dans le tableau et ne peut pas être pris |
| Ancienne file locale, nouveau client | Fonctionne si tous les nouveaux champs locaux sont facultatifs |

**Ordre**

1. **Index**, puis attendre qu'il soit actif.
2. **Règles additives** (rien n'est retiré). Attendre 10 min : délai annoncé pour une propagation complète (https://firebase.google.com/docs/firestore/security/get-started).
3. **Fonctions** : nouvelle audience.
4. **Client, version 1** : tableau avocat élargi et envoi fiabilisé. Vérifier que les avocats partenaires ont mis à jour, l'application attendant leur accord (`vite.config.ts:14`).
5. **Client, version 2** : absence de ville, récupération audio, numéro, écrans.
6. **C8, si O4** : fonction et `sos_board`, reprise des SOS ouverts, client avocat, puis **en dernier** la restriction de lecture.

Règles de prudence :
- le client Cloudflare Pages ne doit être publié qu'après le serveur. Si la publication suit chaque envoi sur `main`, garder le client sur une branche jusque-là ;
- un essai SOS complet à chaque étape, en ligne et hors ligne ;
- jamais de règle qui refuse un SOS parce qu'il vient d'un ancien client ;
- **retour arrière** : une version qui ignore `jasam-control` n'effacerait plus l'audio restant. Tout retour arrière du client doit garder la purge.

---

## 11. Décisions d'architecture (ADR)

### ADR-001 : conserver React + Vite + Firebase + Cloudflare Pages. Statut : **accepté (2026-12-25)** ; partie Firebase **remplacée par ADR-009**
- **Contexte** : `CLAUDE.md` prévoit Next.js. L'application existe, son cœur est un site statique hors ligne, le budget est de 0 F CFA pour 1 à 2 développeurs. `apps.md` §9 écarte Next.js.

| Option | Conséquence |
|---|---|
| **Conserver (recommandé)** | Aucun coût de migration. Écarts à noter dans `CLAUDE.md` : pas de Server Components, de Server Actions, de shadcn/ui ni de Zod |
| Migrer vers Next.js | Conforme à `CLAUDE.md`. Réécriture du routage, du service worker et du chargement hors ligne, risque sur le SOS, sans gain identifié pour le conducteur |

- **Firebase plutôt que Supabase** : déjà en place, écoute en temps réel, compte anonyme et cache hors ligne utilisés par le SOS. Contreparties : dépendance au fournisseur, plan Blaze avec carte bancaire, relations peu pratiques, sans gravité pour quatre collections.

### ADR-002 : audio du contrôle dans IndexedDB, par fragments de 5 s. Statut : proposé
Perte réduite de tout à environ 5 s. Contrepartie : audio présent sur le téléphone pendant le contrôle (§3).

### ADR-003 : coupure signalée par `interruptedAfter` et par le calcul des écarts. Statut : proposé
Format de hash inchangé, anciens dossiers toujours vérifiables (§3.5).

### ADR-004 : `ville: ""` et portée réelle écrite par le serveur. Statut : règle métier validée (D1), technique proposée
Critère d'élargissement : zéro envoi réussi dans la ville (§4).

### ADR-005 : deux boucles d'envoi, SOS créé avant l'audio. Statut : proposé
Le document ne dépend plus jamais de l'audio (§5).

### ADR-006 : boîte d'envoi séparée pour le numéro tardif. Statut : proposé
Un seul chemin en ligne et hors ligne (§6.2).

### ADR-007 : numéro et ville en `localStorage`, confirmation par `villeConfirmee`. Statut : proposé
Portée d'une ville non confirmée à valider (§4.6).

### ADR-008 : tableau public `sos_board`. Statut : proposé, à décider à l'étape 6
Seule protection forte qui ne modifie pas l'envoi du conducteur (§7).

---

### ADR-009 : Cloudflare à la place de Firebase. Statut : **accepté (2026-12-28, demandé par l'utilisateur)**
- **Contexte** : Firebase Storage et Functions exigent une carte bancaire ; aucun projet utilisable n'était disponible. L'utilisateur a demandé une solution gratuite, ni Firebase ni Supabase.
- **Décision** : un Worker sert le site et `/api/*` à la même adresse ; D1 pour les données ; Durable Object `Hub` pour le suivi en direct ; tâche planifiée chaque minute ; audio dans D1, R2 facultatif.
- **Comptes** : le conducteur reste anonyme. Le téléphone crée son jeton et l'identifiant s'en déduit par calcul : le SOS part en une requête, sans inscription préalable, et deux onglets ont le même compte (corrige A2/I3). Avocats et administrateurs se connectent par un code du bot Telegram, sans service d'e-mail.
- **Droits** : vérifiés par le serveur à chaque demande, rôle relu en base. Remplace les règles A et B, `sos_board` et les rôles portés par le jeton ; corrige C8 et D9.
- **Dépendances ajoutées** : `zod` (validation des entrées, serveur seulement) ; pour le développement, `wrangler` (outil officiel de mise en ligne), `miniflare` et `esbuild` (tests du serveur dans le simulateur officiel), `@cloudflare/workers-types`. Retirées : `firebase`, `firebase-tools`, `@firebase/rules-unit-testing`.
- **Contreparties** : dépendance à Telegram pour les avocats ; base de 500 Mo dans l'offre gratuite ; 20 avocats contactés au plus par alerte ; pas de reprise des données Firebase (aucune n'existait).

## 12. Tâches

Chaque tâche se termine avec `npm run typecheck` et `npm test` au vert.

| N° | Tâche et vérification | Agent | Dépend de | Fichiers |
|---|---|---|---|---|
| T1 | Socle de tests : faux enregistreur, IndexedDB simulé, tests du comportement actuel | qa-testing | | `package.json`, `vite.config.ts`, `src/test/`, `src/audio/*.test.ts` |
| T2 | File fiabilisée : entrées vides, avancement par segment, `srcIdx`, `controlId`, repli en mémoire. Tests X5, X7, X9 | backend-developer | T1 | `src/audio/queue.ts`, `src/lib/history.ts` |
| T3 | Deux boucles d'envoi, isolation, relance, longueurs. Tests X2, X3, X4, X10 | backend-developer | T2 | `src/sos/uploader.ts` |
| T4 | Enregistreur : fragments de 5 s, `idx`, démarrage avec segments existants. La boucle de 10 est inchangée | backend-developer | T1 | `src/audio/recorder.ts` |
| T5 | `controlBuffer` : écriture, purge, effacement, quota | backend-developer | T1 | `src/audio/controlBuffer.ts` |
| T6 | `findGaps` et tests | backend-developer | T1 | `src/audio/hash.ts` |
| T7 | Session : nouvel ordre du SOS, récupération, SOS sans reprise, verrou, `beforeunload` global. Test d'arrêt à chaque étape | backend-developer | T2, T3, T4, T5, T9 | `src/sos/vigilance.ts`, `src/main.tsx` |
| T8 | Règles additives et index, avec tests autorisé et refusé | database-engineer | T1 | `firestore.rules`, `firestore.indexes.json`, `tests/rules/`, `vitest.rules.config.ts`, `package.json` |
| T9 | `driverInfo`, `villeForSos`, `canSyncProfile`, profil sans « Douala » par défaut | backend-developer | T1 | `src/lib/driverInfo.ts`, `src/lib/db.ts`, `src/lib/auth.tsx`, `src/lib/types.ts` |
| T10 | Audience ville puis pays, `alertScope`, liste de villes, messages. Test des trois cas | backend-developer | T1 | `functions/src/index.ts`, `audience.ts`, `telegram.ts`, `functions/tsconfig.json`, `vite.config.ts` |
| T11 | Accès aux données : double écoute, `alertScope`, écritures en attente | backend-developer | T8, T9 | `src/lib/db.ts`, `src/lib/types.ts` |
| T12 | Tableau et dossier avocat : alertes nationales, coupures audio | frontend-developer | T6, T11 | `lawyer/Dashboard.tsx`, `lawyer/Case.tsx`, `AudioEvidence.tsx` |
| T13 | `sosState`, hook et composant ; suivi du SOS. Test de chaque état | frontend-developer | T3, T7, T11 | `sosState.ts`, `useSosProgress.ts`, `SosState.tsx`, `SosStatus.tsx`, `Timeline.tsx` |
| T14 | `phoneOutbox` et branchement à l'envoi | backend-developer | T3, T8 | `src/sos/phoneOutbox.ts`, `src/sos/uploader.ts` |
| T15 | Saisie du numéro après SOS | frontend-developer | T13, T14 | `SosStatus.tsx` |
| T16 | `ControlBar`, écran « audio récupéré », mise à jour et erreur générale protégées | frontend-developer | T7 | `Layout.tsx`, `ControlBar.tsx`, `Vigilance.tsx`, `UpdatePrompt.tsx`, `ErrorBoundary.tsx`, `History.tsx` |
| T17 | `SosDock`, fiche sans surimpression, états dans l'écran de contrôle | frontend-developer | T13, T16 | `SosDock.tsx`, `SosButton.tsx`, `Vigilance.tsx`, `InfractionDetail.tsx`, `index.html`, `errors.ts` |
| T18 | Accueil sans tuiles, `PrepCard`, confirmation de la ville, micro | frontend-developer | T9, T16 | `Home.tsx`, `PrepCard.tsx`, `MicTest.tsx`, `InstallGuide.tsx` |
| T19 | Profil : ville facultative, ordre, effacement local | frontend-developer | T9 | `Profile.tsx` |
| T20 | Contrastes et cibles | frontend-developer | T12, T17, T18, T19 | `ui.tsx`, `Layout.tsx`, `Search.tsx`, `Logo.tsx`, autres écrans |
| T21 | Politique C8 et relecture des règles de T8 | auth-security | T8 | `docs/securite.md` |
| T22 | C8 selon la décision (O4 : fonction, règles, client avocat) | backend-developer, auth-security | T10, T12, T21 | `functions/src/`, `firestore.rules`, `src/lib/db.ts`, `Dashboard.tsx`, `Case.tsx` |
| T23 | Essais navigateur et appareils réels | qa-testing | T15, T17, T18, T19 | `tests/e2e/`, `package.json`, `docs/rapport-qa.md` |

**Conflits de fichiers : ne pas mener en parallèle**

| Fichier | Tâches, dans l'ordre |
|---|---|
| `src/sos/uploader.ts` | T3, T14 |
| `src/lib/db.ts`, `src/lib/types.ts` | T9, T11, T22 |
| `src/routes/Vigilance.tsx` | T16, T17 |
| `src/routes/SosStatus.tsx` | T13, T15 |
| `src/components/Layout.tsx` | T16, T20 |
| `firestore.rules` | T8, T22 |
| `functions/src/index.ts` | T10, T22 |
| `package.json` | T1, T8, T23 |
| `vite.config.ts` | T1, T10 |

**En parallèle sans conflit, après T1** : T2 puis T3 ; T4 ; T5 ; T6 ; T8 ; T9 ; T10.

---

## 13. Risques, points à valider, suggestions

### Risques

| Risque | Réponse |
|---|---|
| Segment tronqué illisible sur iPhone | Test réel avant généralisation ; repli sur l'option A |
| Régression du SOS pendant la refonte de `vigilance.ts` | T1 d'abord, puis arrêt simulé à chaque étape |
| Audio laissé sur un téléphone saisi ou abandonné | Durée de conservation à décider ; à joindre à la question V7 |
| Alertes nationales et données personnelles | Traiter C8 avant un pilote réel |
| Avocats sur une ancienne version | Version 1 du client avant la version 2 |
| Avocats trop sollicités par les alertes nationales | Mesurer pendant le pilote |
| Batterie et mémoire sur entrée de gamme | Mesurer avant et après |
| Coupure ou silence du micro sans événement, surtout sur iPhone | À tester ; non corrigé ici |

### Décisions de l'utilisateur (2026-12-25)
Points 1 à 6 ci-dessous validés : (1) stack conservée ; (2) « Douala » non confirmé = tout le Cameroun ; (3) C8 : ville, heure et type d'agent seuls visibles avant la prise en charge, à faire avant tout pilote ; (4) audio récupéré conservé 24 heures au plus ; (5) Playwright ajouté en développement ; (6) « alerte non confirmée » après 60 secondes. Le point 7 reste ouvert.

### À valider par l'utilisateur
1. ADR-001 : conserver la stack actuelle.
2. Portée d'une ville « Douala » non confirmée : tout le Cameroun (recommandé) ou Douala d'abord.
3. C8 : option, et traitement avant ou après l'activation des alertes nationales.
4. Durée de conservation de l'audio récupéré si le conducteur ne tranche pas.
5. Ajout de Playwright, ou essais manuels seulement.
6. Délai et texte de l'état « alerte non confirmée ».
7. Toujours ouverts et non tranchés ici : V1, V3, V5, V7, V8, V9.

### Suggestions (non demandées)
- Élargir au pays après un délai sans réponse d'un avocat de la ville.
- Bouton « Je prends » directement sur le dossier ouvert depuis Telegram.
- Inclure l'heure et la durée dans le hash (nouvelle version de la chaîne).
- Signaler aussi les coupures de micro dans le dossier.
- La mention GPS du message Telegram n'apparaît presque jamais : la position arrive après la création du SOS (`vigilance.ts:135`, `index.ts:66`).
- Demander un stockage persistant pendant la préparation.

### Non vérifié
- Aucune exécution de l'application, des tests, des émulateurs ni sur téléphone.
- Version de Java et de `firebase-tools` sur ce poste ; mode de publication de Cloudflare Pages.
- Lecture d'un segment tronqué ; libération des verrous après un plantage ; rechargement entre onglets lors d'une mise à jour.
- `fake-indexeddb` avec des objets `Blob` sous Node.
