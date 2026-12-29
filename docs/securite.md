# Sécurité : JASAM-ROUTE

> **Mise à jour du 2026-12-28 : Firebase est remplacé par Cloudflare (ADR-009 de `docs/architecture.md`).** Les décisions Q1 à Q8 et les risques restent valables ; les règles Firestore et Storage (§4) et le déploiement (§7) sont gardés pour l'historique.
>
> | Constat | État avec Cloudflare |
> |---|---|
> | C1 (données des SOS ouverts) | Corrigé : le tableau envoyé aux avocats ne contient ni nom, ni numéro, ni plaque, ni position |
> | C2 (App Check) | Sans objet |
> | H1 (avocat retiré) | Corrigé : rôle et fiche relus à chaque demande |
> | H2, H3, M1, M2 | Corrigés côté serveur : notes séparées, nom et numéro pris dans la fiche, clôture définitive, champs réservés refusés |
> | H6 (SOS en masse) | Équipe prévenue dès 20 par heure ; aucun blocage, par choix |
> | M4, M6 | Sans objet : compte créé par le téléphone, un compte Telegram par avocat, code à usage unique de 10 minutes |
>
> Nouveaux points à surveiller : qui contrôle le compte Telegram d'un avocat ou d'un administrateur contrôle son accès (activer la validation en deux étapes) ; le jeton du compte est gardé dans le navigateur, donc lisible sur un téléphone saisi déverrouillé ; le jeton du bot ne doit jamais quitter Cloudflare.

Statut : **validé par l'utilisateur le 2026-12-27** (recommandations Q1 à Q7 du §8 ; Q8 : juriste à désigner). Rédigé le 2026-12-25.

Sources : code du dépôt, `docs/avancement.md`, `docs/architecture.md`, `docs/modele-donnees.md`, `docs/specs-fonctionnelles.md` (§5). Le développement avançait pendant l'analyse : les lignes citées ont été relevées le 2026-12-25 vers 19 h 40 et peuvent bouger. `firestore.rules`, `storage.rules`, `src/lib/session.ts`, `src/lib/firebase.ts`, `src/routes/lawyer/` et `src/routes/admin/` n'avaient pas changé depuis le commit initial.

Abréviations : `rules` = `firestore.rules`, `srules` = `storage.rules`, `fn` = `functions/src/index.ts`.

**Règle absolue** : aucune mesure ne bloque, ne refuse ou ne retarde un SOS, y compris anonyme ou venant d'un ancien client. Une protection qui la contredit est écartée, même si elle est recommandée ailleurs (App Check, §2.2 C2).

**Décisions déjà acquises et appliquées ici**
- Stack Firebase conservée.
- Avant la prise en charge, un avocat voit la ville, l'heure, le type d'agent et `alertScope` (alerte de ville ou nationale). Nom, numéro, plaque et position après. À faire avant tout pilote.
- Ancien client envoyant « Douala » : Douala d'abord, puis tout le Cameroun si aucun avocat n'y est disponible.
- Numéro ajoutable après le SOS tant que le dossier n'est pas clos.
- Audio d'un contrôle sans SOS : jamais réutilisé après 24 heures ; application fermée, effacement à la réouverture suivante. Segments d'un SOS déjà déclenché : envoyés même après 24 heures.

---

## 1. Rôles et permissions

### 1.1 Acteurs

| Acteur | Définition technique |
|---|---|
| Conducteur anonyme | Compte Firebase anonyme, créé sans action de sa part (`src/lib/session.ts:52-58`) |
| Conducteur connecté | Compte e-mail par lien magique ; mêmes droits, retrouve ses SOS ailleurs |
| Avocat candidat | Document `lawyers/{uid}`, `verifie: false`, pas de rôle |
| Avocat validé | `verifie: true` et rôle `lawyer` dans le jeton |
| Avocat assigné | Avocat validé dont l'uid est dans `lawyerId` du SOS |
| Avocat retiré | `verifie: false`, mais jeton `lawyer` parfois encore valide |
| Admin | Rôle `admin` dans le jeton |

Le masquage d'écran (`src/components/RequireRole.tsx`) n'est pas une protection. Seules comptent les règles et les fonctions.

### 1.2 Matrice : aujourd'hui, puis cible

L = lire, C = créer, M = modifier, S = supprimer, - = rien. « idem » : cible identique à l'actuel.

| Ressource | Conducteur (anonyme ou connecté) | Candidat | Validé, non assigné | Assigné | Retiré | Admin |
|---|---|---|---|---|---|---|
| `users/{soi}` | L C M S, sauf rôle. Cible : idem | idem conducteur | idem | idem | idem | L de tous. **Cible : -** (Q5) |
| `lawyers/{soi}` | C, même anonyme. **Cible : C avec compte e-mail** | L, M y compris nom et barreau. **Cible : ni nom ni barreau** | comme candidat, plus `disponible` | idem | L, M | L M S directs. **Cible : L ; validation par la fonction seule** |
| `sos_board` (nouveau) | - | - | **L** | **L** | **-** | **L** |
| `sos_alerts` ouvert | C ; L et M limités sur le sien | - | L de tout, prise. **Cible : prise seule** | | L et prise tant que le jeton est valide. **Cible : -** | L, M de tout. **Cible : L, prise sous son nom** |
| `sos_alerts` pris ou clos | L et M limités sur le sien. **Cible : ajout du numéro en plus** | - | - | L, suivi, notes, **réouverture**. **Cible : L, suivi, clôture définitive** | L. **Cible : -** | L, M de tout. **Cible : L ; M sur ses dossiers** |
| Notes de l'avocat | **L par la base**. **Cible : -** | - | - | L M | L M. **Cible : -** | L. **Cible : -** |
| `chunks` et audio | C et L des siens. Cible : idem | - | - | L | L. **Cible : -** | L. **Cible : L de ses dossiers pris** (Q3) |
| `infractions`, `meta` | L. Cible : idem | L | L | L | L | L, écriture des fiches ; publication par fonction |

Suppression d'un SOS ou d'un segment par un client : refusée à tous, aujourd'hui et en cible.

---

## 2. Constats

« **Prouvé** » : reproduit sur l'émulateur Firestore local avec les règles actuelles (§4.5). « Lu » : établi par lecture du code.

### 2.1 Vue d'ensemble

| Réf. | Gravité | Constat | Avant pilote |
|---|---|---|---|
| C1 | Critique | Tout avocat lit nom, numéro, plaque et position de tous les SOS ouverts | Oui |
| C2 | Critique | App Check, tel que recommandé par le `README.md`, peut empêcher ou retarder un SOS | Oui |
| H1 | Haute | Un avocat retiré garde l'accès, parfois sans limite de durée | Oui |
| H2 | Haute | Les notes « privées » de l'avocat sont lisibles par le conducteur | Oui |
| H3 | Haute | Un avocat peut se présenter au conducteur sous n'importe quel nom | Oui |
| H4 | Haute | Un seul avocat peut prendre tous les SOS et laisser les conducteurs sans aide | Oui |
| H5 | Haute | La suppression de compte promet plus qu'elle ne fait | Oui |
| H6 | Haute | SOS anonymes en masse : avocats submergés, vrais SOS noyés | En partie |
| H7 | Haute | Après déconnexion, les données restent sur le téléphone, surtout celui de l'avocat | Oui |
| M1 | Moyenne | Un SOS clos peut être rouvert par l'avocat | Oui |
| M2 | Moyenne | Des champs réservés au serveur sont acceptés à la création | Oui |
| M3 | Moyenne | Pouvoirs de l'admin trop larges, rôle impossible à retirer dans l'application | Oui |
| M4 | Moyenne | Limite de création de comptes anonymes par adresse IP | Vérifier |
| M5 | Moyenne | Changement de compte : segments perdus, ou données rattachées au mauvais compte | Oui (avertissement) |
| M6 | Moyenne | Liaison Telegram : code sans expiration, groupe accepté, pas de déliaison | En partie |
| M7 | Moyenne | Affirmations de confidentialité inexactes à l'écran | Oui |
| M8 | Moyenne | Aucune politique de contenu (CSP) | Mode observation |
| B1 à B6 | Basse | Journaux, position envoyée à des tiers, types non vérifiés, `next`, comparaison du secret, stockage non borné | Peut attendre, sauf B3 |

### 2.2 Critiques

**C1. Données personnelles des SOS ouverts** (prouvé). `rules:76-80`, requête `src/lib/db.ts:197`, `src/routes/lawyer/Dashboard.tsx:37-41`.
- *Scénario* : un avocat validé interroge la base et relève le nom, le numéro et la position de tous les conducteurs en détresse, sans prendre aucun dossier. Rien ne garde trace de cette lecture.
- *Correction* : `sos_board` et règles B (§3, §4).

**C2. App Check contre la règle absolue** (lu). `src/lib/firebase.ts:47-52`, `README.md` (« Front sur Cloudflare Pages »).
- *Scénario 1, sans même activer le blocage* : dès que `VITE_APPCHECK_SITE_KEY` est renseignée, le SDK installé (`@firebase/app-check` 0.10.1) charge un script Google et attend sa fin. Le code ne prévoit que `onload`, pas d'erreur ni de délai. Firestore attend ce jeton avant d'ouvrir ses flux, et Storage avant chaque envoi. Si le script n'arrive pas (réseau faible, domaine filtré), l'attente peut ne jamais finir : le SOS reste sur le téléphone.
- *Scénario 2, blocage activé* : un client sans attestation valide est refusé, donc un ancien client ou un téléphone mal noté par reCAPTCHA **perd son SOS**. Les requêtes sans attestation valide sont rejetées quand le blocage est actif (https://firebase.google.com/docs/app-check).
- *Correction* : laisser `VITE_APPCHECK_SITE_KEY` **vide** pour le pilote ; ne **jamais** activer le blocage sur Firestore, Storage ou Authentication ; corriger le `README.md`. App Check peut être exigé plus tard sur les seules fonctions d'administration (`enforceAppCheck`, fonction par fonction : https://firebase.google.com/docs/app-check/cloud-functions), à condition d'utiliser une instance Firebase séparée, pour que le SOS n'attende jamais le jeton.
- *À tester* : comportement réel, script bloqué, sur un téléphone.

### 2.3 Hautes

**H1. Avocat retiré qui garde l'accès** (prouvé). `rules:12`, `107`, `119` ; `srules:24-28` ; `fn:164-188`.
- *Le rôle vient seulement du jeton.* Un jeton dure une heure (https://firebase.google.com/docs/auth/admin/manage-sessions) et un nouveau rôle n'arrive qu'au jeton suivant (https://firebase.google.com/docs/auth/admin/custom-claims). Pendant ce temps, un avocat retiré peut encore lire et **prendre** des SOS.
- *Sans limite de durée* : la lecture des segments et de l'audio de ses anciens dossiers ne vérifie pas le rôle (`rules:119`, `srules:26`).
- *Rôle orphelin* : `verifyLawyer` écrit `verifie: false` (`fn:181`) avant de retirer le rôle (`fn:182`). Si la seconde étape échoue, la fiche passe dans « Demandes en attente ». L'admin clique « Refuser » : la fiche est supprimée (`fn:184`) **sans toucher au rôle**. L'ex-avocat reste `lawyer` indéfiniment et n'apparaît plus nulle part.
- *Correction* : règles fondées sur le jeton **et** sur `lawyers/{uid}.verifie` (`isActiveLawyer`), effet immédiat ; `srules` de même. Dans la fonction, toute décision négative retire d'abord le rôle, puis révoque les sessions (`revokeRefreshTokens`), puis modifie la fiche ; elle est rejouable.
- *Limites* : une écoute déjà ouverte peut continuer un moment (à vérifier) ; ce qui a déjà été téléchargé ne peut pas être repris.

**H2. Notes lisibles par le conducteur** (lu pour l'emplacement, prouvé pour la lecture du document). `rules:77`, `src/lib/db.ts:235`, `src/routes/lawyer/Case.tsx:218`.
- *Scénario* : l'avocat écrit une appréciation franche sous « Notes privées ». Le conducteur la lit avec les outils du navigateur ; elle est aussi copiée dans le cache de son téléphone, qu'un tiers peut saisir.
- *Correction* : sous-collection `lawyer_notes/{uid de l'avocat}`, lisible par son seul auteur. Déplacer les notes existantes, puis effacer le champ. D'ici là, ne pas utiliser ce champ.

**H3. Identité d'avocat falsifiable** (prouvé). `rules:52` et `rules:104`.
- *Scénario A* : un avocat validé remplace ensuite son nom et son numéro de barreau. *Scénario B* : à la prise en charge, il écrit un `lawyerNom` et un `lawyerTelephone` quelconques. Le conducteur, en plein contrôle, voit le nom d'un avocat connu et appelle un autre numéro.
- *Correction* : nom et barreau non modifiables par l'intéressé (aucun écran ne le fait aujourd'hui) ; à la prise, nom et numéro égaux à ceux de sa fiche. Un changement réel passe par l'admin.
- *Effet client* : « Je prends » attend le chargement de la fiche de l'avocat (`Dashboard.tsx:120` se rabat aujourd'hui sur l'e-mail, ce qui serait refusé).

**H4. Prise abusive ou avocat absent** (lu). `rules:99-104`.
- *Scénario* : un avocat, malveillant ou simplement parti déjeuner, prend dix SOS. Ils disparaissent des autres tableaux ; `lawyerId` ne peut plus être libéré par personne d'autre que l'admin. Les conducteurs attendent sans recours.
- *Correction* : §3.3. C'est le risque résiduel le plus sérieux de C8.

**H5. Suppression de compte incomplète** (lu). `fn:213-230`, `src/routes/Profile.tsx:379-392` et `488`.
- Restent sur le serveur : `driverId`, position, notes, audio (la voix), SOS **ouverts**. L'écran annonce « vos données personnelles ont été supprimées » et « détachés de votre identité ».
- *Scénario* : un conducteur supprime son compte pendant un SOS ouvert. Un avocat prend ensuite un dossier sans numéro, et personne ne peut le clore côté conducteur.
- Un ancien jeton reste utilisable jusqu'à une heure et peut recréer `users/{uid}`.
- Sur le téléphone : seule la saisie `jasam.driverInfo` est effacée (`src/lib/db.ts:311-313`) ; file d'envoi, tampon audio, historique et cache Firestore restent.
- *Correction* : §6.

**H6. SOS anonymes en masse** (lu). `rules:82-91`, `fn:51-81`, `Dashboard.tsx`, `src/lib/db.ts:197` (30 résultats au plus).
- *Scénario* : un script crée 500 faux SOS. Chacun alerte des avocats sur Telegram, jusqu'à tout le pays. Les avocats coupent les notifications. Dans le tableau, trié du plus récent au plus ancien et limité à 30, un vrai SOS disparaît sous 30 faux. Les coûts montent, sans plafond automatique.
- Aucun filtre à la création n'est acceptable. *Correction* : §3.4.

**H7. Données laissées après déconnexion** (lu). `src/lib/session.ts:120-122`, `src/lib/firebase.ts:57-61`, `vite.config.ts:53-58`.
- Le cache Firestore est conservé entre les sessions et la documentation demande de vérifier que l'appareil est de confiance (https://firebase.google.com/docs/firestore/manage-data/enable-offline).
- *Scénario* : un avocat se déconnecte d'un ordinateur partagé. Les dossiers de ses clients restent dans IndexedDB. Les tuiles de carte, gardées 30 jours, révèlent les lieux des contrôles.
- *Correction* : à la déconnexion et à la suppression, fermer Firestore puis effacer son cache local et le cache `osm-tiles`. Ne pas effacer la file d'un SOS non envoyé (§5). Pour un avocat, envisager un cache en mémoire seulement (Suggestions).

### 2.4 Moyennes

**M1. Réouverture** (prouvé). `rules:107-110` accepte `closed` vers `taken`, y compris quand le conducteur a lui-même clos. *Scénario* : le conducteur clôt ; l'avocat rouvre et l'historique affiche de nouveau un dossier en cours. *Correction* : transitions autorisées `taken` vers `closed` seulement ; `openedAt` reste accepté sur un dossier clos (`Case.tsx:43-46` l'écrit à l'ouverture).

**M2. Champs réservés acceptés à la création** (prouvé). `rules:69-73`, `83`. Un client peut créer un SOS avec `notifiedCount`, `takenAt`, `lawyerNom`, `openedAt` ou `notes`. *Scénario* : un faux dossier contient déjà des « notes » que l'avocat prend pour les siennes. L'alerte n'est pas trompée : `functions/src/audience.ts` exige aussi `alertScope`, que le client ne peut pas écrire.
- **Ne pas durcir la règle** : un ancien client inconnu qui enverrait ces champs perdrait son SOS.
- *Correction côté serveur*, **après** l'alerte et dans la fonction de `sos_board`, jamais avant : dans une transaction, supprimer un champ réservé si l'événement de création le contenait **et** s'il a encore la même valeur. Si le SOS est déjà pris, ne pas toucher `lawyerNom`, `lawyerTelephone` ni `takenAt`. Un échec n'a aucun effet sur le SOS. Le client n'affiche `notifiedAt` que si `alertScope` est présent.

**M3. Pouvoirs de l'admin** (prouvé pour l'écriture). `rules:54`, `112` ; `fn:194-207`.
- Un compte admin peut modifier n'importe quel champ d'un SOS (heure, conducteur, position), sans trace. La valeur de preuve en souffre. Il peut aussi changer `verifie` sans passer par la fonction.
- `claimAdmin` exige bien un e-mail vérifié et déclaré : je n'ai pas trouvé de contournement. Mais elle reste ouverte en permanence, et retirer une adresse d'`ADMIN_EMAILS` **ne retire pas** le rôle. Aucune fonction ne le permet. L'accès admin vaut donc l'accès à la boîte e-mail.
- *Correction* : règles B ; fonction `revokeAdmin` ou procédure écrite avec le SDK d'administration ; vider `ADMIN_EMAILS` après la mise en place ; deux admins au plus, boîtes protégées par double authentification.

**M4. Limite par adresse IP** (documentation). Firebase limite la création de comptes à 100 par heure et par adresse IP (https://firebase.google.com/docs/auth/limits) et précise que les comptes anonymes sont concernés (https://firebase.google.com/docs/auth/web/anonymous-auth). Les opérateurs mobiles font souvent sortir de nombreux abonnés par la même adresse : à vérifier au Cameroun. *Scénario* : un abus ou une forte affluence épuise la limite ; le SOS d'un nouvel utilisateur attend. *Correction* : créer le compte anonyme bien avant le SOS (fait au début du contrôle, `src/sos/vigilance.ts:89-97` ; à faire aussi à la préparation), surveiller l'erreur, savoir relever temporairement la limite dans la console. Ne jamais activer le nettoyage automatique des comptes anonymes de plus de 30 jours : le conducteur perdrait l'accès à ses dossiers.

**M5. Lien magique et changement de compte** (lu). `src/lib/session.ts:85-104`, `120-122` ; `src/sos/uploader.ts:198-199`.
- Points sains : l'e-mail n'est pas dans l'URL et il est redemandé sur un autre appareil, comme le demande la documentation (https://firebase.google.com/docs/auth/web/email-link-auth). Les messages d'erreur ne disent pas si une adresse existe.
- *Scénario A* : un conducteur anonyme se connecte à un compte **existant**, ou se déconnecte, alors que des segments attendent. Le SOS appartient à l'ancien identifiant : ces segments sont refusés à chaque essai et ne partiront jamais.
- *Scénario B* : téléphone partagé. Un SOS non encore créé sur le serveur part sous le compte de la personne suivante, qui voit alors le nom, le numéro et l'audio de la première.
- *Correction* : garder l'uid d'origine dans la file ; avant déconnexion ou changement de compte, tenter l'envoi puis avertir (« 4 segments ne sont pas envoyés »). **Le SOS part dans tous les cas**, même sous un autre compte : l'envoi prime.
- À tester : réutilisation du même lien après l'échec du rattachement (`session.ts:93` puis `103`).

**M6. Telegram** (lu). `fn:87-129`, `Profile.tsx:237-240`, `rules:52`.
- Le webhook vérifie l'en-tête secret prévu par Telegram (https://core.telegram.org/bots/api#setwebhook). Le code est aléatoire (24 caractères), à usage unique.
- Il n'expire pas et il est réutilisé tant qu'il n'a pas servi. *Scénario* : un lien partagé par erreur permet à un tiers de recevoir les alertes à la place de l'avocat, qui n'est plus prévenu.
- Une conversation de **groupe** est acceptée. Rien ne permet de délier ou de changer de Telegram.
- *Correction* : n'accepter que `chat.type == "private"` et une fiche `verifie: true` ; code valable 15 minutes, créé par une fonction ; bouton « Changer de Telegram » ; effacer la liaison au retrait.
- **Limite validée** : l'ancien message mentionnait la position GPS et recopiait des textes venus du téléphone. **C'est corrigé dans le code en cours** (`functions/src/telegram.ts:14-26`) : ville de la liste officielle, portée, heure, type connu. Conforme aux quatre éléments validés. À déployer. Le lien contient l'identifiant du SOS, sans donnée personnelle ; les anciens messages restent chez Telegram.

**M7. Textes inexacts** (lu). « Seuls vous et l'avocat assigné pouvez écouter » (`SosStatus.tsx:214`, repris dans le `README.md`) : l'admin le peut aussi (`rules:119`, `srules:27`). « Votre compte et vos données personnelles ont été supprimés » : voir H5. *Correction* : aligner le texte ou l'accès (§8, Q3).

**M8. En-têtes HTTP** (lu). `public/_headers` : anti-encadrement, HSTS, `nosniff`, permissions et référent corrects. **Aucune CSP** : une faille d'injection pourrait envoyer dossiers et session ailleurs. React échappe les textes et aucun `dangerouslySetInnerHTML` n'a été trouvé, ce qui limite le risque.
- **Prudence** : une CSP erronée couperait Firebase, donc le SOS. De plus, `index.html` est mis en cache par le service worker avec ses en-têtes ; une erreur persisterait jusqu'à la mise à jour, que l'utilisateur doit accepter.
- *Correction* : `Content-Security-Policy-Report-Only` d'abord, essai complet Android et iPhone (Firebase Auth peut charger des scripts et un cadre Google sur mobile), puis application. Point de départ :

```
default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self';
script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:;
img-src 'self' data: blob: https://*.tile.openstreetmap.org;
connect-src 'self' https://*.googleapis.com https://*.cloudfunctions.net https://*.tile.openstreetmap.org
```

### 2.5 Basses

| Réf. | Constat | Correction |
|---|---|---|
| B1 | Journaux : uid du compte supprimé (`fn:228`), des avocats et admins (`fn:186`, `205`), identifiant et ville du SOS (`fn:79`), texte d'erreur Telegram (`fn:76`). Ni nom, ni numéro, ni position, ni jeton Telegram trouvés. Conservation par défaut : 30 jours (https://docs.cloud.google.com/logging/quotas) | Ne pas journaliser l'uid à la suppression ; garder ceux des décisions admin |
| B2 | La carte transmet à OpenStreetMap la zone du contrôle ; Google Maps et WhatsApp reçoivent la position ou le numéro si l'avocat appuie (`src/components/MapView.tsx:12`, `Case.tsx:153`, `188`) | À mentionner dans l'information aux personnes ; carte affichée sur appui (Suggestions) |
| B3 | Types non vérifiés dans les règles : `position`, `authority`, dates (`rules:82-96`). Une valeur aberrante peut faire planter le dossier chez l'avocat (`Case.tsx:150`) | Ne **pas** durcir les règles ; affichage tolérant côté client |
| B4 | `next` non vérifié (`Login.tsx:13`, `FinishLogin.tsx:27`). Avec le routeur installé, une adresse externe provoque une erreur, pas une redirection | Accepter seulement un chemin commençant par un seul `/` |
| B5 | Comparaison du secret du webhook par `!==` (`fn:88`) | Comparaison à temps constant ; risque faible |
| B6 | Aucun plafond sur le nombre de segments par SOS, 3 Mo chacun (`srules:19-22`) | Alerte de budget et suivi ; pas de plafond dans les règles, il couperait un long contrôle |

**Secrets** : aucune valeur trouvée dans les fichiers du dépôt ni dans l'unique commit (recherche par motifs : clés Google, jetons Telegram, clés privées) ; `dist/` ne contient pas de clé Firebase. `.gitignore` couvre `.env`, `.env.*` et `functions/.secret.local`. Le jeton Telegram et le secret du webhook passent par `defineSecret` (`fn:19-20`). Deux précautions : la commande `curl` du `README.md` laisse le jeton dans l'historique du terminal ; `ADMIN_EMAILS` est un paramètre ordinaire, contenant des adresses personnelles.

---

## 3. Politique cible pour C8

### 3.1 Avis sur `sos_board` : **oui**

| Option | Verdict |
|---|---|
| Masquer les champs à l'écran | Refusé : aucune protection réelle |
| Déplacer les données privées dans un sous-document | Refusé : change l'envoi du conducteur ; les anciens clients écriraient toujours au même endroit |
| **`sos_board`, écrit par le serveur** | **Retenu** : seule protection forte qui ne touche pas à la création du SOS |

Conditions :
1. Quatre champs, pas plus : `ville` (liste officielle ou vide), `createdAt`, `authority` (trois valeurs ou `null`), `alertScope`. Pas de `hasPosition`, `hasPhone` ni `driverId`.
2. Lecture réservée aux avocats **actuellement** validés et aux admins.
3. Transaction (relire le SOS, écrire ou supprimer la fiche), reprise automatique en cas d'échec : l'opération est sans danger à répéter.
4. **Une panne du tableau ne doit pas empêcher d'aider.** Le lien Telegram peut arriver avant la fiche, ou la fiche manquer. `Case.tsx` affiche alors quand même « Je prends » : la prise n'a pas besoin de la lire.
5. La prise se fait par écriture sans lecture, dans une transaction (vérifié, §4.5).

### 3.2 `alertScope` avant la prise

Décidé par l'utilisateur : visible. Avis : acceptable et utile. Il ne dit rien du conducteur ; il indique seulement que l'alerte est nationale, donc que la ville est inconnue ou sans avocat joint. Sans lui, un SOS élargi n'apparaîtrait dans aucun tableau hors de sa ville.

Limite commune : tout avocat validé voit le flux des SOS du pays (lieu, heure, corps de contrôle). C'est une donnée d'activité, pas une donnée nominative.

### 3.3 Garde-fous contre la prise abusive

| Garde-fou | Gêne pour l'urgence | Avis |
|---|---|---|
| Validation sérieuse à l'entrée : barreau vérifié, rappel téléphonique | Aucune | **Avant pilote** (organisation) |
| Prise sous l'identité vérifiée, avocat encore validé, `lawyerId` et `takenAt` non modifiables ensuite | Aucune | **Avant pilote** (règles) |
| Trace serveur de chaque prise, invisible des clients | Aucune | **Avant pilote** (T22) |
| Alerte à l'admin quand un avocat a plusieurs dossiers pris et non ouverts, **sans bloquer** | Aucune | **Avant pilote** ; seuil à choisir (Q2) |
| Rendre un SOS à nouveau disponible | Aucune ; répare une prise sans suite | **Avant pilote** (Q2) |
| Engagement écrit de l'avocat : usage limité à la défense du conducteur | Aucune | À faire rédiger (juriste) |
| Nombre maximal de prises, délai d'attente | **Forte** si peu d'avocats | Refusé |
| Interdire la prise à un avocat d'une autre ville | **Forte** | Refusé, contrairement à la suggestion du modèle de données (§9) |
| Exiger « disponible » pour prendre | Réelle : un avocat indisponible qui veut aider serait refusé | Refusé |

**Remise à disposition (proposition)** : une fonction serveur remet le dossier à `open`, vide l'avocat, trace l'opération et relance l'alerte sans l'avocat précédent. Déclenchée par le conducteur (« Mon avocat ne répond pas »), par l'avocat (« Je ne peux pas le suivre ») ou par l'admin. L'avocat précédent perd l'accès. `sosNotify` ne réagit qu'à la création : l'alerte est relancée explicitement.

### 3.4 Abus par SOS en masse, sans jamais refuser

| Mesure | Quand |
|---|---|
| Tableau : bouton « Voir plus », pour qu'aucun SOS ne soit masqué par la limite de 30 | Avant pilote |
| Alerte à l'équipe si le nombre de SOS par heure dépasse un seuil | Avant pilote |
| Alerte de budget (elle prévient, elle ne coupe rien) | Avant pilote (étape 10) |
| Clôture par l'admin d'un SOS manifestement faux, après vérification humaine, avec trace | Avant pilote |
| Nouvel essai quand Telegram demande de ralentir (réponse 429) | Peut attendre |

Écarté : captcha, délai, quota par compte ou par IP, blocage automatique, suppression d'alerte pour un compte « suspect ». Chacun toucherait un jour un vrai conducteur. **Risque résiduel accepté** : une attaque déterminée peut saturer les avocats.

---

## 4. Règles cibles

Deux versions successives, comme dans le modèle de données (§4). **A** se déploie sans gêner un client existant. **B** en dernier, quand les avocats ont la nouvelle version.

### 4.1 Relecture des règles du modèle de données

| Règle du §4 | Avis |
|---|---|
| 4.1 profil, 4.2 segments, 4.5 restriction | Corrects ; repris |
| 4.3 numéro après SOS | Correcte. Deux conséquences : le client doit appliquer **le même format**, car `toIntl()` (`src/lib/phone.ts:2-10`) accepte des numéros que la règle refuse (7 chiffres après `+`, plus de 15 chiffres, `+` au milieu) ; un numéro erroné ne peut pas être corrigé (Q6) |
| 4.4 `sos_board` | **À corriger** : le rôle du jeton seul laisserait un avocat retiré lire jusqu'à une heure |
| « `storage.rules` ne change pas » | **Désaccord** : à modifier, sinon l'avocat retiré garde l'audio (H1) |
| « La création d'un SOS ne change pas » | Confirmé, y compris pour M2 |
| Prise en charge inchangée | **À compléter** : avocat encore validé, identité de la fiche (H1, H3) |
| Notes dans une sous-collection (en suggestion) | **Passe en correction nécessaire** (H2) |

### 4.2 Firestore, version A

**Appliquée dans `firestore.rules` (S1, 2026-12-27), non déployée.** Depuis la validation de Q1 à Q7, trois points d'abord prévus « si validé » ou pour B sont entrés dans A, sans effet sur la création d'un SOS ni sur un écran des clients actuels et anciens :
- Q5 : l'admin ne lit plus `users/{uid}` ;
- Q3 : l'admin ne lit les segments et l'audio que des dossiers qu'il a pris (le dossier avocat ne les demandait déjà qu'à la personne assignée) ;
- Q4 : un avocat retiré ne lit plus aucun SOS, anciens dossiers compris.

Q6 : la condition « champ vide » est retirée, le conducteur corrige son numéro tant que le SOS n'est pas clos.

```diff
@@ -10,14 +10,18 @@
     function claimRole() { return signedIn() ? request.auth.token.get('role', 'driver') : ''; }
     function isAdmin() { return claimRole() == 'admin'; }
     function isLawyer() { return claimRole() == 'lawyer'; }
+    function lawyerDoc() { return get(/databases/$(database)/documents/lawyers/$(uid())).data; }
+    // Rôle du jeton ET validation actuelle : un retrait prend effet sans attendre l'expiration du jeton.
+    function isActiveLawyer() { return isLawyer() && lawyerDoc().verifie == true; }
     function changedKeys() { return request.resource.data.diff(resource.data).affectedKeys(); }
     function str(v, max) { return v is string && v.size() <= max; }
     function optStr(data, key, max) { return !(key in data) || str(data[key], max); }
 
     // ---------- Profils ----------
     function validUser(d) {
-      return d.keys().hasOnly(['nom', 'telephone', 'plaque', 'ville', 'consentAt', 'updatedAt', 'role', 'claimsUpdatedAt'])
-        && optStr(d, 'nom', 80) && optStr(d, 'telephone', 20) && optStr(d, 'plaque', 16) && optStr(d, 'ville', 40);
+      return d.keys().hasOnly(['nom', 'telephone', 'plaque', 'ville', 'villeConfirmee', 'consentAt', 'updatedAt', 'role', 'claimsUpdatedAt'])
+        && optStr(d, 'nom', 80) && optStr(d, 'telephone', 20) && optStr(d, 'plaque', 16) && optStr(d, 'ville', 40)
+        && optStr(d, 'villeConfirmee', 40);
     }
 
     match /users/{userId} {
-      allow read: if signedIn() && (uid() == userId || isAdmin());
+      allow read: if signedIn() && uid() == userId;
@@ -46,10 +50,12 @@
         && request.resource.data.verifie == false
         && request.resource.data.disponible == false
         && request.resource.data.createdAt == request.time
-        && !('telegramChatId' in request.resource.data);
+        && request.resource.data.keys().hasOnly(['nom', 'telephone', 'ville', 'barreau', 'verifie', 'disponible', 'createdAt'])
+        && request.auth.token.firebase.sign_in_provider != 'anonymous';
       allow update: if signedIn() && uid() == lawyerId
         && validLawyer(request.resource.data)
-        && changedKeys().hasOnly(['nom', 'telephone', 'ville', 'barreau', 'disponible', 'telegramLinkCode'])
+        && changedKeys().hasOnly(['telephone', 'ville', 'disponible', 'telegramLinkCode'])
+        && request.resource.data.get('telegramLinkCode', 'AAAAAAAAAAAAAAAA').matches('[A-Za-z0-9]{16,64}')
         && (request.resource.data.disponible == false || resource.data.verifie == true);
       allow update, delete: if isAdmin();
     }
@@ -72,7 +78,22 @@
               'notifiedAt', 'notifiedCount', 'takenAt', 'openedAt', 'closedAt', 'liveEndedAt', 'notes'];
     }
 
+    match /sos_board/{sosId} {
+      allow read: if isAdmin() || isActiveLawyer();
+      allow write: if false; // Cloud Functions seulement
+    }
+
     match /sos_alerts/{sosId} {
+      // Notes : lisibles et modifiables par leur seul auteur.
+      match /lawyer_notes/{lawyerId} {
+        function sos() { return get(/databases/$(database)/documents/sos_alerts/$(sosId)).data; }
+        allow read: if isActiveLawyer() && uid() == lawyerId && sos().lawyerId == uid();
+        allow create, update: if isActiveLawyer() && uid() == lawyerId && sos().lawyerId == uid()
+          && request.resource.data.keys().hasOnly(['text', 'updatedAt'])
+          && str(request.resource.data.text, 4000)
+          && request.resource.data.updatedAt == request.time;
+      }
+
       allow read: if signedIn() && (
         resource.data.driverId == uid()
         || isAdmin()
-        || (isLawyer() && (resource.data.lawyerId == uid() || resource.data.status == 'open'))
+        || (isActiveLawyer() && (resource.data.lawyerId == uid() || resource.data.status == 'open'))
       );
@@ -95,18 +116,30 @@
         && changedKeys().hasOnly(['position', 'positionAccuracy', 'liveEndedAt', 'status', 'closedAt'])
         && (request.resource.data.status == resource.data.status || request.resource.data.status == 'closed');
 
+      // Le conducteur ajoute ou corrige son numéro tant que le dossier n'est pas clos.
+      allow update: if signedIn() && resource.data.driverId == uid()
+        && resource.data.status != 'closed'
+        && changedKeys().hasOnly(['driverTelephone'])
+        && request.resource.data.driverTelephone is string
+        && request.resource.data.driverTelephone.matches('[+]?[0-9]{8,15}');
+
       // Un avocat prend un SOS libre (le premier qui écrit gagne : transaction côté client).
-      allow update: if isLawyer()
+      allow update: if isActiveLawyer()
         && resource.data.status == 'open' && resource.data.lawyerId == null
         && request.resource.data.status == 'taken'
         && request.resource.data.lawyerId == uid()
         && request.resource.data.takenAt == request.time
-        && changedKeys().hasOnly(['status', 'lawyerId', 'lawyerNom', 'lawyerTelephone', 'takenAt']);
+        && changedKeys().hasOnly(['status', 'lawyerId', 'lawyerNom', 'lawyerTelephone', 'takenAt'])
+        && request.resource.data.lawyerNom == lawyerDoc().nom
+        && request.resource.data.lawyerTelephone == lawyerDoc().telephone;
 
       // L'avocat assigné suit le dossier.
-      allow update: if isLawyer() && resource.data.lawyerId == uid()
+      // Clore est définitif : `closed` ne redevient jamais `taken`.
+      allow update: if isActiveLawyer() && resource.data.lawyerId == uid()
         && changedKeys().hasOnly(['openedAt', 'status', 'closedAt', 'notes'])
-        && request.resource.data.status in ['taken', 'closed']
+        && (request.resource.data.status == resource.data.status
+            || (resource.data.status == 'taken' && request.resource.data.status == 'closed'))
         && optStr(request.resource.data, 'notes', 4000);
 
       allow update: if isAdmin();
@@ -116,10 +149,14 @@
       match /chunks/{chunkId} {
         function parent() { return get(/databases/$(database)/documents/sos_alerts/$(sosId)).data; }
 
-        allow read: if signedIn() && (parent().driverId == uid() || parent().lawyerId == uid() || isAdmin());
+        allow read: if signedIn() && (parent().driverId == uid()
+          || (parent().lawyerId == uid() && (isAdmin() || isActiveLawyer())));
         allow create: if signedIn() && parent().driverId == uid()
           && request.resource.data.keys().hasOnly(['seq', 'storagePath', 'sha256', 'prevSha256', 'recordedAt',
-                                                   'uploadedAt', 'size', 'mimeType', 'durationMs'])
+                                                   'uploadedAt', 'size', 'mimeType', 'durationMs',
+                                                   'interruptedAfter', 'interruptedBefore'])
+          && request.resource.data.get('interruptedAfter', 'reload') == 'reload'
+          && request.resource.data.get('interruptedBefore', 'reload') == 'reload'
           && request.resource.data.seq is int
           && request.resource.data.storagePath.matches('audio/' + sosId + '/[0-9]+\\.[a-z0-9]+')
           && request.resource.data.sha256.matches('[0-9a-f]{64}')
```

### 4.3 Firestore, version B (après A, en dernier)

```diff
@@ -57,7 +57,7 @@
         && changedKeys().hasOnly(['telephone', 'ville', 'disponible', 'telegramLinkCode'])
         && request.resource.data.get('telegramLinkCode', 'AAAAAAAAAAAAAAAA').matches('[A-Za-z0-9]{16,64}')
         && (request.resource.data.disponible == false || resource.data.verifie == true);
-      allow update, delete: if isAdmin();
+      allow update, delete: if false; // fonction verifyLawyer seulement
     }
 
     // ---------- Infractions (lecture publique) ----------
@@ -97,7 +97,7 @@
       allow read: if signedIn() && (
         resource.data.driverId == uid()
         || isAdmin()
-        || (isActiveLawyer() && (resource.data.lawyerId == uid() || resource.data.status == 'open'))
+        || (resource.data.lawyerId == uid() && isActiveLawyer())
       );
 
       allow create: if signedIn()
@@ -137,12 +137,22 @@
       // L'avocat assigné suit le dossier.
       // Clore est définitif : `closed` ne redevient jamais `taken`.
       allow update: if isActiveLawyer() && resource.data.lawyerId == uid()
-        && changedKeys().hasOnly(['openedAt', 'status', 'closedAt', 'notes'])
+        && changedKeys().hasOnly(['openedAt', 'status', 'closedAt'])
         && (request.resource.data.status == resource.data.status
-            || (resource.data.status == 'taken' && request.resource.data.status == 'closed'))
-        && optStr(request.resource.data, 'notes', 4000);
+            || (resource.data.status == 'taken' && request.resource.data.status == 'closed'));
 
-      allow update: if isAdmin();
+      // Un admin prend un SOS sans avocat, sous son nom (trace), et le clôt ; rien d'autre.
+      allow update: if isAdmin()
+        && resource.data.status == 'open' && resource.data.lawyerId == null
+        && request.resource.data.status == 'taken'
+        && request.resource.data.lawyerId == uid()
+        && request.resource.data.takenAt == request.time
+        && changedKeys().hasOnly(['status', 'lawyerId', 'lawyerNom', 'lawyerTelephone', 'takenAt'])
+        && str(request.resource.data.lawyerNom, 80) && str(request.resource.data.lawyerTelephone, 20);
+      allow update: if isAdmin() && resource.data.lawyerId == uid()
+        && changedKeys().hasOnly(['openedAt', 'status', 'closedAt'])
+        && (request.resource.data.status == resource.data.status
+            || (resource.data.status == 'taken' && request.resource.data.status == 'closed'));
       allow delete: if false;
 
       // Segments audio : ajout seulement, jamais modifiés ni supprimés.
```

La règle générale `allow update: if isAdmin()` disparaît : la clôture d'un faux SOS et la remise à disposition passent par une fonction, avec trace. La limite de Q3 (segments et audio) est déjà dans A.

La trace des prises (§3.3) va dans une collection écrite par le serveur. Sans règle pour elle, aucun client ne peut la lire : l'équipe la consulte dans la console Firebase.

### 4.4 Storage (avec A)

```diff
@@ -23,8 +23,11 @@
 
       allow get: if request.auth != null && (
         sos().driverId == request.auth.uid
-        || sos().lawyerId == request.auth.uid
-        || request.auth.token.get('role', '') == 'admin'
+        || (sos().lawyerId == request.auth.uid && (
+          request.auth.token.get('role', '') == 'admin'
+          || (request.auth.token.get('role', '') == 'lawyer'
+              && firestore.get(/databases/(default)/documents/lawyers/$(request.auth.uid)).data.verifie == true)
+        ))
       );
```

Une évaluation de règle Storage peut consulter deux documents Firestore au plus (https://firebase.google.com/docs/storage/security/rules-conditions) : cette règle en utilise exactement deux. **Ne pas en ajouter un troisième**, l'audio serait refusé. Chaque lecture d'audio par l'avocat coûte une lecture Firestore de plus.

**Durcissements volontairement écartés**
- Refuser position ou `liveEndedAt` sur un SOS clos : un ancien client dont l'envoi arrive après la clôture serait refusé en boucle, et sa file bloquerait **les SOS suivants** (défaut X3 de l'ancienne version).
- Refuser les segments d'un SOS clos : preuve perdue.
- Restreindre les clés ou les types à la création du SOS.

### 4.5 Cas de test

Tests du dépôt : `tests/rules/`, lancés par `npm run test:rules` (demande `firebase-tools` et Java). Le 2026-12-27, sur ce poste (sans `firebase-tools`), les tests Firestore ont été exécutés contre l'émulateur 1.19.8 lancé directement avec Java 17, projets fictifs `demo-...` : **56 réussis**. Les **4 tests Storage sont ignorés, donc `storage.rules` n'a jamais été exécuté**. La version B n'est pas testée dans le dépôt (S11) ; sa colonne vient des essais hors dépôt du 2026-12-25.

A = accepté, R = refusé.

| Cas | Actuel | A | B |
|---|---|---|---|
| Création : ancien client « Douala » ; ville vide ; avec GPS | A | A | A |
| Création avec `notes`, `notifiedAt`, `lawyerNom`, `takenAt` (**jamais refusée**) | A | A | A |
| Création avec `alertScope` ; non connecté ; au nom d'un autre | R | R | R |
| Position ou fin du direct envoyée après clôture | A | A | A |
| Numéro ajouté, SOS ouvert ou pris | R | A | A |
| Même numéro renvoyé | | A | A |
| Numéro corrigé, SOS ouvert ou pris (Q6) | R | A | A |
| Autre numéro sur SOS clos ; effacement ; format invalide ; autre champ en même temps ; par l'avocat | R | R | R |
| Lecture d'un SOS ouvert par un avocat non assigné ; ancienne requête du tableau | A | A | R |
| Dossiers de l'assigné ; SOS du conducteur | A | A | A |
| `sos_board` : avocat validé, admin | | A | A |
| `sos_board` : conducteur, avocat retiré ; écriture par l'admin | | R | R |
| Prise sans lecture préalable | A | A | A |
| Seconde prise ; SOS clos ; SOS introuvable ; au nom d'un autre | R | R | R |
| Prise par un avocat retiré ; sous un faux nom | **A** | R | R |
| Avocat retiré lit son ancien dossier ou un SOS ouvert | **A** | R | R |
| Admin lit le profil d'un conducteur | A | R | R |
| Admin lit les segments d'un dossier qu'il n'a pas pris | A | R | R |
| Avocat retiré lit les segments | **A** | R | R |
| Rouvrir un dossier clos | **A** | R | R |
| `openedAt` sur un dossier clos | A | A | A |
| Notes dans le SOS (ancien client avocat) | A | A | R |
| `lawyer_notes` : auteur | | A | A |
| `lawyer_notes` : conducteur, admin, autre avocat | | R | R |
| Avocat validé change son nom ; candidature anonyme ou avec `verifiedAt` | **A** | R | R |
| Candidature normale ; `disponible` ; code Telegram | A | A | A |
| Admin modifie librement un SOS ou une fiche avocat | **A** | A | R |
| Admin prend un SOS sous son uid | A | A | A |
| Segment ancien client ; segment sur SOS clos | A | A | A |
| Segment marqué `reload` | R | A | A |
| Segment avec marque `null` ; modification d'un segment | R | R | R |

**Reste à tester** : exécuter les tests Storage ; prise hors ligne, qui doit échouer et non être mise en attente ; nettoyage des champs réservés croisé avec une prise ; `verifyLawyer` interrompue puis rejouée ; index sur un projet réel.

---

## 5. Audio et numéro sur le téléphone

### 5.1 Ce qui s'y trouve

| Donnée | Emplacement | Durée |
|---|---|---|
| Audio d'un contrôle (5 minutes au plus) | IndexedDB `jasam-control` | Effacé à « Terminer » ; sinon inutilisable après 24 heures et effacé à la réouverture suivante |
| Audio et SOS en attente | `jasam-queue-*` | Jusqu'à l'envoi confirmé, sans limite |
| Numéro et ville | `localStorage` `jasam.driverInfo` | Jusqu'à déconnexion ou suppression du compte |
| Historique des contrôles | `jasam-history` | Jusqu'à « Effacer » |
| Dossiers consultés, session | Cache Firestore, Firebase Auth | Persistants |

### 5.2 Risques et mesures

| Situation | Risque | Mesure réaliste |
|---|---|---|
| Téléphone **saisi déverrouillé** pendant un contrôle | L'agent ouvre l'application, voit ou efface l'historique, lit le numéro | Le SOS envoie l'audio au fur et à mesure : ce qui est parti ne peut plus être effacé du téléphone. Verrouillage de l'écran recommandé |
| Téléphone **saisi verrouillé** | Dépend du chiffrement et du code du téléphone | Rien à faire dans l'application |
| Contrôle interrompu, application jamais rouverte | L'audio reste au-delà de 24 heures | **Limite acceptée** : une page web fermée ne peut rien effacer. À écrire clairement : « effacé à la prochaine ouverture » |
| Téléphone **partagé** | Numéro d'une autre personne joint au SOS ; historique visible | La copie locale est liée à un compte ; tant que le compte n'est pas connu, elle est utilisée (`src/lib/driverInfo.ts:65`), ce qui favorise le SOS. À la déconnexion : tout effacer, y compris une saisie jamais envoyée (Q7) |
| Vol, revente | Accès au compte et aux dossiers | Suppression du compte depuis un autre appareil si un e-mail est lié |

**Chiffrer l'audio dans l'application ?** Non recommandé : sans code à saisir, la clé serait sur le même téléphone. Avec un code, il faudrait le taper en plein contrôle. Gain faible, risque réel pour le SOS.

**À ne pas promettre** : un effacement « définitif » ou « sécurisé ». Effacer dans IndexedDB ne garantit pas l'effacement physique de la mémoire.

**Règle de purge** : ne jamais effacer la file d'un SOS non envoyé sans un choix explicite du conducteur.

---

## 6. Suppression du compte et conservation

### 6.1 Options

| Option | Conséquences |
|---|---|
| A. Garder le code, corriger le texte | Honnête, immédiat. La demande de la personne reste mal servie |
| **B. Dissocier réellement (recommandé, provisoire)** | `driverId`, nom, numéro, plaque et position effacés ; SOS ouverts clos ; audio et empreintes conservés. **La voix reste identifiante** : écrire « dissocié », jamais « anonyme ». La preuve reste vérifiable, sauf le lieu |
| C. Tout supprimer | Respect maximal de la demande. Preuve détruite définitivement, y compris pour l'avocat en charge |
| D. Selon le dossier : supprimer ceux jamais pris, dissocier ceux pris | Équilibre raisonnable, plus long à tester |

B n'empêche pas C ou D ensuite, alors qu'une suppression est irréversible. Le choix final dépend du juriste.

### 6.2 Contenu de B

1. *Téléphone* : si des segments attendent, proposer « Envoyer d'abord » ou « Supprimer sans envoyer ». Si un SOS est ouvert, prévenir que la suppression le clôt. Avertir, ne pas empêcher.
2. *Fonction* : clore les SOS ouverts, dissocier par lots, supprimer `users` et `lawyers`, révoquer les sessions, supprimer le compte **en dernier** pour que l'opération soit rejouable.
3. *Dossier pris* : prévenir l'avocat que le conducteur a supprimé son compte.
4. *Avocat qui supprime son compte* : ses dossiers en cours sont remis à disposition (§3.3), ses notes traitées selon la réponse du juriste.
5. *Téléphone, après succès* : effacer `jasam-control`, `jasam-queue-*`, `jasam-outbox`, `jasam-history`, `jasam.driverInfo`, `jasam.loginEmail`, le cache Firestore et `osm-tiles`.
6. *Journal* : un compteur, sans uid.

Hors de portée, à dire à l'utilisateur : fichiers téléchargés par l'avocat, messages Telegram, sauvegardes éventuelles.

### 6.3 Durées de conservation

Aucune durée n'existe côté serveur, et aucune n'est inventée ici. À décider : SOS jamais pris, SOS clos, audio, position, notes, profils inactifs, candidatures refusées, avocats retirés, journaux. Une fois fixées, l'expiration automatique de Firestore est possible, avec trois réserves : effacement en général sous 24 heures, sous-collections **non** supprimées (https://firebase.google.com/docs/firestore/ttl), fichiers audio à traiter séparément.

### 6.4 Ce qui relève d'un juriste

| Sujet | Questions |
|---|---|
| **V1, consentement** | Suffisance du texte actuel (`Profile.tsx:165`), qui ne cite ni l'audio ni la position ; base applicable à un SOS anonyme ; information de l'agent enregistré ; mineurs ; hébergement hors du Cameroun (fonctions en `europe-west1`, compartiment conseillé aux États-Unis par le `README.md`) ; formalités éventuelles |
| **V7, enregistrement** | Légalité et recevabilité ; risques pour le conducteur ; durée de conservation |
| Suppression | Droit à l'effacement contre conservation d'une preuve ; dossier en cours |
| Avocats | Secret professionnel : notes, accès de JASAMTECH à l'audio, engagement écrit |

La mention « conformément à la loi n° 2024/017 » est une affirmation juridique : à faire confirmer. **Relèvent de la technique, sans attendre** : §2, règles, exactitude des textes affichés.

---

## 7. Ordre et tâches

### 7.1 Tâches

| N° | Tâche et vérification | Agent | Fichiers | Lien |
|---|---|---|---|---|
| S1 | Règles A, Storage et index, avec tests autorisé et refusé | database-engineer | `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `tests/rules/` | remplace le contenu de T8 |
| S2 | `sos_board` : transaction, reprise, nettoyage des champs réservés, trace des prises. Test d'exécutions croisées | backend-developer | `functions/src/` | T22, après T10 |
| S3 | `verifyLawyer` rejouable : rôle d'abord, révocation, Telegram délié. Test d'interruption | backend-developer | `functions/src/index.ts` | T22 |
| S4 | Remise à disposition, clôture d'un faux SOS, alertes à l'admin | backend-developer | `functions/src/` | T22, selon Q2 |
| S5 | Client avocat : tableau `sos_board` avec « Voir plus », prise sans lecture, dossier avant prise, notes séparées, affichage tolérant | backend-developer puis frontend-developer | `src/lib/db.ts`, `Dashboard.tsx`, `Case.tsx`, `types.ts` | T11, T12, T22 |
| S6 | Suppression de compte, déconnexion et purge locale ; textes exacts | backend-developer puis frontend-developer | `functions/src/index.ts`, `src/lib/session.ts`, `src/lib/db.ts`, `Profile.tsx`, `SosStatus.tsx` | T19, selon Q1, Q3, Q7 |
| S7 | Uid d'origine dans la file, avertissement avant changement de compte | backend-developer | `src/audio/queue.ts`, `src/sos/uploader.ts`, `src/lib/session.ts` | T2, T3 |
| S8 | Webhook : conversation privée, avocat validé, expiration du code, déliaison | backend-developer | `functions/src/index.ts`, `Profile.tsx` | après S3 |
| S9 | Format du numéro commun au client et à la règle | backend-developer | `src/lib/phone.ts`, `src/sos/phoneOutbox.ts` | T14, T15 |
| S10 | App Check retiré du guide, procédures admin, alerte de budget, CSP en observation | devops | `README.md`, `public/_headers`, `docs/deploiement.md` | étape 10 |
| S11 | Règles B, après mise à jour des avocats | database-engineer, relecture auth-security | `firestore.rules`, `tests/rules/` | fin de T22 |
| S12 | Vérification : sans session, mauvais rôle, escalade, injection, SOS d'un ancien client | qa-testing | `tests/rules/`, `docs/rapport-qa.md` | T23 |

Fichiers partagés : `functions/src/index.ts` (S2, S3, S4, S6, S8), `src/lib/db.ts` (S5, S6) et `firestore.rules` (S1, S11) ne se modifient pas en parallèle.

### 7.2 Déploiement

1. Index, attendre qu'ils soient actifs.
2. Règles A et Storage. Essai complet d'un SOS, en ligne puis hors ligne, avec l'ancien client.
3. Fonctions : alerte (T10), S2, S3, S4, S8.
4. Fiches `sos_board` des SOS encore ouverts ; contrôle que chaque avocat au rôle `lawyer` a une fiche validée (sinon rôle orphelin, H1).
5. Client avocat ; vérifier que chaque partenaire a la nouvelle version.
6. Client conducteur.
7. Déplacement des notes existantes, puis **règles B**.
8. S12, puis pilote.

*Attention* : le script `deploy:rules` déploie Firestore et Storage ensemble. A et B ne doivent jamais partir en même temps. *Retour arrière* : B se retire en revenant à A, au prix de C8 ; ne jamais retirer une clé d'une liste `hasOnly` déjà utilisée.

### 7.3 Indispensable ou reportable

| Avant tout pilote | Peut attendre |
|---|---|
| S1, S2, S3, S5, S11 (C1, H1, H2, H3, M1, M2, M3) | CSP appliquée (l'observation commence avant) |
| S4 : remise à disposition et alertes (H4, H6) | Expiration du code Telegram, déliaison (S8, sauf conversation privée et avocat validé) |
| S6 : suppression, déconnexion, textes (H5, H7, M7) | App Check sur les fonctions d'administration |
| S7 (M5), S9, S10 : App Check vide, alerte de budget | B1, B2, B4, B5, B6 |
| S12 ; réponses du juriste sur V1 et V7 | Expiration automatique, après fixation des durées |

### 7.4 Risques résiduels

| Gravité | Risque |
|---|---|
| Haute | Un avocat validé et malveillant voit tout dossier qu'il prend et peut copier l'audio. On peut le tracer et le retirer, pas l'empêcher |
| Haute | Une attaque par SOS en masse peut saturer les avocats : prix de la règle absolue |
| Moyenne | Compte admin aussi sûr que sa boîte e-mail |
| Moyenne | Téléphone saisi déverrouillé |
| Moyenne | Limite de comptes par IP, hors de notre contrôle |
| Basse | Heure et durée déclarées par le téléphone, non couvertes par l'empreinte ; un conducteur peut aussi fabriquer un audio |

---

## 8. À valider par l'utilisateur

| N° | Question | Recommandé | Conséquence |
|---|---|---|---|
| Q1 | Quand un conducteur supprime son compte, que devient un SOS déjà envoyé ? | **Option B** : tout détacher de lui (nom, numéro, plaque, position), clore ses SOS ouverts, garder l'audio en attendant le juriste, et le dire clairement | La voix reste. L'option C supprimerait aussi la preuve, sans retour possible |
| Q2 | Si l'avocat qui a pris un SOS ne répond pas, peut-on le proposer aux autres ? | **Oui**, à la demande du conducteur, de l'avocat ou de l'admin ; équipe prévenue dès 3 dossiers pris et non ouverts par le même avocat | Développement en plus. Sans cela, un conducteur peut rester bloqué avec un avocat absent |
| Q3 | L'équipe JASAMTECH doit-elle pouvoir écouter l'audio ? | **Non**, sauf si un admin prend lui-même le dossier | L'écran « Seuls vous et l'avocat assigné » devient vrai. Moins de moyens pour aider à distance |
| Q4 | Confirmez-vous le tableau séparé `sos_board` et la coupure immédiate de l'accès, anciens dossiers et notes compris, quand un avocat est retiré ? | **Oui** | Un avocat retiré doit récupérer autrement ce qui est utile à une défense en cours |
| Q5 | L'admin doit-il pouvoir lire tous les profils conducteurs ? Aucun écran ne s'en sert | **Non**, retirer ce droit | Moins de données exposées ; aucun écran touché. Validé, appliqué en version A |
| Q6 | Le conducteur peut-il corriger un numéro mal saisi après le SOS ? | **Oui**, tant que le dossier n'est pas clos | Petite modification de la règle. Sinon l'avocat ne pourra pas rappeler |
| Q7 | À la déconnexion, effacer aussi le numéro jamais envoyé ? | **Oui**, mais garder un SOS non envoyé, avec avertissement | Protège un téléphone partagé ; le numéro sera à ressaisir |
| Q8 | Qui consulte un juriste sur V1, V7 et les durées, et avant quand ? | Avant le pilote | Sans réponse : risque pour les conducteurs et pour JASAMTECH |

**À faire vous-même** : protéger par double authentification les boîtes e-mail des admins ; vérifier chaque avocat auprès du barreau ; ne pas activer App Check dans la console.

## 9. Suggestions (non demandées, non incluses)

- Cache en mémoire seulement pour les avocats : rien ne reste sur l'ordinateur, au prix de la consultation hors ligne.
- Carte affichée sur appui, pour ne pas transmettre la zone à OpenStreetMap à chaque ouverture.
- Second facteur pour les admins dans l'application (possible surcoût, à vérifier).
- Journal de consultation des dossiers, au-delà des prises.
- Heure et durée incluses dans l'empreinte des segments.
- Bouton « Tout effacer de ce téléphone », hors contrôle.

## 10. Non vérifié

- `storage.rules` : non exécuté (tests écrits, ignorés faute de `firebase-tools`). Règles Firestore testées sur l'émulateur seulement, pas sur un projet réel.
- App Check : blocage déduit du code du SDK, non reproduit sur téléphone.
- Configuration réelle de Firebase (fournisseurs, domaines autorisés, limites), de Telegram et de Cloudflare ; présence de données ou d'avocats réels.
- Partage d'adresses IP chez les opérateurs camerounais ; arrêt d'une écoute ouverte après un retrait ; réutilisation d'un lien magique après échec.
- CSP proposée : non essayée. Vulnérabilités connues des dépendances : non auditées.
- Fichiers en cours de modification pendant l'analyse (envoi, profil, écrans SOS) : à relire à l'étape 9.
