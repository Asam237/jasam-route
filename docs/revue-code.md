# Revue de code : JASAM-ROUTE (changements depuis 34347d5)

> **Suivi du 2026-12-28, après le passage à Cloudflare** : I1, I2, I3 et m4 corrigés (I1 allait plus loin que décrit : même gardé en secours, l'audio était ignoré à la reprise ; test ajouté). `functions/` et les règles n'existent plus. **C1 reste ouvert (D13).** m1 (D14) et m7 (D15) attendent une décision. Le nouveau serveur n'a pas eu de relecture indépendante.

Date : 2026-12-27. Les points déjà listés dans `docs/avancement.md` ne sont pas repris.

**Verdict : refusé en l'état** (C1 et I1 à corriger avant tout pilote). Les règles et les fonctions n'appellent que des corrections limitées.

## Critique

### C1. Un ancien SOS jamais « terminé » prend la place du bouton SOS au contrôle suivant (confirmé)
- **Où** : `src/sos/vigilance.ts:445` (`if (o?.info.sosId) return o.info.sosId`), `:714-762` (proposé tant que `liveEnded` est faux, sans limite d'âge ni lecture du statut) ; `src/routes/Home.tsx:113` (la carte remplace « Début de contrôle ») ; `src/routes/Vigilance.tsx:305` et `:502` (l'état de l'ancien SOS remplace la commande SOS).
- **Scénario** : SOS lancé lundi, application fermée sans « Terminer ». Jeudi, nouveau contrôle : pas de « Début de contrôle », et l'écran de contrôle n'a pas de bouton SOS. Il faut ouvrir « Voir », « Terminer », confirmer, redémarrer, puis maintenir 3 secondes. Si le conducteur appuie sur « Reprendre », le son du jeudi s'ajoute au dossier du lundi, même clos, et aucun avocat n'est alerté.
- **Correction** : un contrôle récupéré avec SOS ne doit jamais masquer un nouveau SOS. Si le dossier est clos ou ancien : marquer le direct terminé, envoyer le reste de l'audio, puis revenir à l'état normal. Sinon, proposer sur le même écran « Nouveau contrôle » à côté de « Reprendre ». L'âge limite et le cas hors ligne (statut inconnu) sont à décider par l'utilisateur.
- **Agents** : product-manager (décision), puis backend-developer et frontend-developer.

## Important

### I1. La copie durable de l'audio est effacée alors que la file n'est qu'en mémoire (confirmé)
- **Où** : `src/audio/queue.ts:100-110` (`table.set` n'échoue jamais, repli en mémoire) ; `src/sos/vigilance.ts:298-306` (`removeSegments` après `enqueueSegments`), `:646-650` (`finish` efface le tampon), `:682-686` (`discard` de même).
- **Scénario** : pendant un SOS, l'écriture dans `jasam-queue-*` échoue (quota, base bloquée plus de 5 s). Le segment est retiré de `jasam-control`, où il était sauvé, et n'existe plus qu'en mémoire. Android tue l'application : audio perdu. De même, si `enqueueSegments` rejette un segment, `finish` efface quand même tout le tampon.
- **Correction** : `enqueueSegments` rend les `idx` réellement écrits sur disque ; ne retirer que ceux-là. En cas de quota, on peut libérer un segment, réessayer, et le remettre si l'échec persiste. Ne pas effacer un contrôle dont des segments restent non persistés.
- **Agent** : backend-developer.

### I2. `.env.example` recommande App Check en production (confirmé)
- **Où** : `.env.example:13` (« recommandé en prod ») ; `src/lib/firebase.ts:47-52` active App Check dès que la clé est remplie.
- **Scénario** : la personne qui déploie suit ce fichier ; le SOS attend alors un script reCAPTCHA qui peut ne jamais arriver (`docs/securite.md`, C2). Le README et la documentation disent le contraire.
- **Correction** : « laisser vide », avec renvoi à C2. Envisager de retirer l'initialisation pour le pilote.
- **Agent** : devops.

### I3. Deux connexions anonymes simultanées possibles (plausible)
- **Où** : `src/lib/session.ts:84-89` ; appelants concurrents : `vigilance.ts:199-207` (`warmUpAuth`) et `uploader.ts:208-210`.
- **Scénario** : premier contrôle sur réseau lent, SOS lancé avant la réponse de `warmUpAuth`. Deux `signInAnonymously` partent. Si les réponses s'inversent, le SOS est écrit sous un compte qui n'est plus le compte courant : position et audio sont refusés définitivement.
- **Correction** : mémoriser la promesse de connexion en cours et la partager ; la remettre à zéro en cas d'échec. Ajouter un test à deux appels concurrents.
- **Agent** : backend-developer.

## Mineur

| N° | Où | Scénario (confirmé sauf mention) | Correction | Agent |
|---|---|---|---|---|
| m1 | `functions/src/release.ts` (`releaseSos`), `account.ts` | Dossier pris d'un compte supprimé (`driverId == ""`) : si l'avocat le rend ou est retiré, il repasse `open` et alerte tout le monde, sans personne à rappeler | Le clore au lieu de le remettre à disposition | backend-developer (décision utilisateur) |
| m2 | `release.ts:40-50` | L'avocat rend un dossier, la réponse se perd, il réessaie : « Ce dossier n'est pas le vôtre » au lieu de `released:false` | Accepter l'appelant présent dans `excludedLawyerIds` si le SOS est `open` | backend-developer |
| m3 | `release.ts:91` | `previousNotes` recopie des notes libres (données du conducteur possibles) dans `sos_audit`, et la suppression du compte ne les retire pas | Tracer un indicateur, pas le texte | backend-developer |
| m4 | `verification.ts:72-80` | Le retrait n'écrit `verifie:false` (la vraie coupure) qu'en dernier : si la révocation échoue, l'avocat garde son accès jusqu'à un nouvel essai | Écrire la fiche d'abord (voir D9) | backend-developer |
| m5 | `src/lib/errors.ts:15,23-24` | Les messages français du serveur sont remplacés par un texte générique (« Ce dossier est clos. », « Votre compte avocat n'est pas validé. ») | Pour `functions/failed-precondition` et `permission-denied`, afficher `err.message` | frontend-developer |
| m6 | `src/lib/session.ts:230` | Autre onglet ouvert à la déconnexion : l'effacement du cache Firestore échoue en silence, les dossiers de l'avocat restent, et l'écran dit « déconnecté » (plausible) | Détecter l'échec, demander de fermer les autres onglets ou réessayer à la prochaine ouverture | backend-developer |
| m7 | `src/routes/lawyer/view.ts:56` | Admin sans fiche qui prend un SOS : le conducteur reçoit une adresse e-mail comme nom, et aucun numéro, donc aucune carte « Votre avocat » | Exiger une fiche avec numéro, ou nom « Équipe JASAMTECH » (à décider) | frontend-developer |
| m8 | `src/routes/admin/Admin.tsx:261` | « Retirer » agit sans confirmation ; D1 rend alors les dossiers et D2 interdit de les reprendre | Fenêtre de confirmation | frontend-developer |
| m9 | `src/components/AudioEvidence.tsx:45-67` | Chaque nouveau segment relance la boucle et jette le téléchargement en cours ; sur réseau très lent, un segment de plus de 30 s à charger n'aboutit jamais | Ne pas annuler à chaque changement de `chunks` ; suivre les `seq` en cours | frontend-developer |
| m10 | `src/routes/SosStatus.tsx:191-204`, `Profile.tsx:294,365,391` | `<button>` dans `<a>` : deux arrêts de tabulation, HTML invalide (dont « Appeler » pour le conducteur) | Lien stylé en bouton, comme dans `Dossier.tsx` | frontend-developer |

## Écarts avec CLAUDE.md et dette
- Validation serveur sans Zod (`functions/src/guard.ts`, `index.ts`) : la consigner comme exception, ou justifier la dépendance.
- Fichiers longs mêlant logique et affichage : `vigilance.ts` (environ 840 lignes), `routes/Vigilance.tsx`, `routes/Profile.tsx`.
- Duplications : préfixe de verrou (`History.tsx` et `vigilance.ts`), formatage « HH:mm » (au moins quatre endroits), lecture de la fiche avocat (`LawyerSection` et `useLawyerFiche`).
- Restes : `telegramLinkCode` dans le type de `updateLawyer` (`src/lib/db.ts`) ; `interruptedBefore` accepté et affiché mais jamais écrit par ce client.

## Exactitude de `docs/documentation.md`

| Ligne | Écart | Correction |
|---|---|---|
| 88 | Ne dit pas qu'après un SOS non terminé, aucun nouveau SOS n'est possible avant « Terminer » (C1) | Corriger avec C1 |
| 117 | « Vos notes ne sont lisibles que par vous » est faux pour les anciennes notes restées dans le SOS : le conducteur peut les lire dans la base, et le nouveau client ne les efface pas | Le préciser jusqu'à la migration |
| 124 | « perd immédiatement l'accès » : vrai après déploiement des règles, sauf liens de téléchargement et cache déjà obtenus (voir D9) | Ajouter la réserve |
| 152 | « depuis la page du dossier » : l'admin n'a aucune liste des dossiers pris par d'autres, seulement l'adresse ou le lien d'une alerte | Le dire |
| 221 | La copie de secours est supprimée même si la file n'est qu'en mémoire (I1) | Corriger avec I1 |
| 255-267 | Manquent les numéros en attente (`jasam-outbox`) et le cache Firestore sur le téléphone | Compléter |

La documentation renvoie aussi à `.env.example`, qui la contredit sur App Check (I2).

## D9 : les règles seules coupent-elles l'accès d'un avocat retiré ?

**Oui pour tout nouvel accès à Firestore et à Storage par le SDK, dès que `lawyers/{uid}.verifie` n'est plus `true`**, sans fermer la session :

| Accès | Protection |
|---|---|
| SOS ouverts et anciens dossiers (lecture, modification) | `isActiveLawyer()` |
| `sos_board`, `lawyer_notes` | `isActiveLawyer()` |
| Segments | assigné et `isActiveLawyer()` (ou admin) |
| Audio (Storage) | assigné, rôle et `verifie == true` |
| Remise à disposition, liaison Telegram | les fonctions relisent `verifie` |
| Alertes Telegram | requête filtrée sur `verifie` |

`revokeRefreshTokens` n'ajoute donc rien à ces refus. Il peut en revanche couper l'audio d'un SOS que l'avocat a lancé comme conducteur.

**Trois limites, que la révocation ne règle pas non plus de façon sûre :**
1. **Liens de téléchargement Storage** : une personne autorisée en lecture peut obtenir une adresse à jeton (`getDownloadURL` ou métadonnées) qui fonctionne ensuite sans règles ni session. L'application utilise `getBlob`, mais un avocat malveillant peut l'avoir fait avant son retrait. Comportement Firebase connu, non essayé ici. Seule parade : supprimer le jeton du fichier côté serveur.
2. **Écoutes déjà ouvertes** : leur arrêt après modification du document lu par `get()` n'est pas vérifié. À essayer sur un projet réel. Les dossiers en cours sont remis à disposition, ce qui les modifie ; les dossiers clos ne changent plus.
3. **Ce qui est déjà sur l'appareil** (cache Firestore persistant, fichiers téléchargés) reste.

**Recommandation** : retirer la fermeture de session dans `rejectLawyer` (la garder dans `deleteAccount`), écrire `verifie:false` en premier (m4), puis simplifier `refreshClaimsWhenSent` (`src/lib/session.ts`, `src/lib/auth.tsx`). Aligner `docs/securite.md` (H1). Ajouter un test de règles « jeton `lawyer` encore valide et `verifie:false` » s'il manque, Storage compris. Décision à prendre par l'utilisateur.

---

Priorité proposée : C1 (demande une décision de l'utilisateur), I1, I2, I3, puis D9 avec m4.
