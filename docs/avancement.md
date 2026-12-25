# Avancement : amélioration de JASAM-ROUTE

Demande initiale (2026-12-25) : « je veux que tu facilite cet application en la rendant plus top ».

## Étapes

| # | Étape | Agent | Statut | Livrable |
|---|---|---|---|---|
| 1 | Compréhension du besoin | product-manager | Brief rédigé ; questions laissées sans réponse, hypothèses provisoires ci-dessous | `docs/brief.md` |
| 2 | Spécifications | product-manager | Rédigées, V2, V4, V6 décidés ; autres points ouverts | `docs/specs-fonctionnelles.md` |
| 3 | Conception UI/UX | ui-ux-designer | Rédigée ; points 2 à 5 et reprise après rechargement (6) du §7 validés | `docs/direction-artistique.md` |
| 4 | Architecture | software-architect | Rédigée et validée (choix 1 à 6) | `docs/architecture.md` |
| 5 | Base de données | database-engineer | Rédigé, points 1 à 4 du §8 validés ; 5 à 7 vus à l'étape 6 | `docs/modele-donnees.md` |
| 6 | Sécurité | auth-security | En cours | `docs/securite.md` |
| 7 | Développement | backend-developer, frontend-developer | En cours : T1 (socle de tests, fait), T2, T3 et T7 en partie (envoi du SOS, en correction), T10 (alerte serveur, écrite et testée, non déployée), composants SOS (écrits, intégration T13 et T17 en cours), T20 en partie (composants communs, fait), T9 (numéro et ville, écrite et testée), T5 et T6 (sauvegarde de l'audio, faits, non branchés), T18 et T19 (accueil, profil, faits) ; ensuite T4 et suite de T7 (récupération), puis T13, T16 à T19 (écrans). Règles et accès (T8, T21, T22) en attente de l'étape 6 | code |
| 8 | Tests | qa-testing | À faire | `docs/rapport-qa.md` |
| 9 | Revue | code-reviewer | À faire | `docs/revue-code.md` |
| 10 | Déploiement | devops | À faire | `docs/deploiement.md` |

## Décisions prises

- 2026-12-25 : l'utilisateur demande de continuer avec les agents, sans répondre aux questions du brief.
- 2026-12-25, V2 : « pas la ville mais tout le Cameroun ». Interprétation : sans ville connue, alerter les avocats disponibles de tout le pays ; avec une ville, alerter d'abord cette ville, puis tout le Cameroun si aucun avocat n'y est disponible (confirmé le 2026-12-25).
- 2026-12-25, V4 : le conducteur peut ajouter son numéro après un SOS.
- 2026-12-25, V6 : aucun avocat joignable = message clair, sans numéro JASAMTECH.
- 2026-12-25, C7 : corriger la perte d'audio au rechargement (US-10).
- 2026-12-25 : profils déjà à « Douala » : demander au conducteur de confirmer sa ville, hors contrôle et sans bloquer le SOS.
- 2026-12-25 : barre SOS fixe à la place du bouton rond et retrait des trois tuiles de l'accueil : acceptés.
- 2026-12-25 : après un rechargement, reprise par un appui sur « Reprendre », jamais automatique.
- 2026-12-25, architecture (6 choix validés) :
  1. Stack React + Vite + Firebase + Cloudflare Pages conservée (H6 validée sur ce point, ADR-001 accepté).
  2. « Douala » non confirmé : alerter tout le Cameroun.
  3. C8 : avant la prise en charge, les avocats voient seulement la ville, l'heure et le type d'agent ; nom, numéro, plaque et position après la prise en charge. À faire avant tout pilote.
  4. Audio récupéré après rechargement : conservé 24 heures au plus si le conducteur ne fait rien.
  5. Playwright ajouté en dépendance de développement.
  6. « Alerte non confirmée » affichée après 60 secondes.
- 2026-12-25, modèle de données (4 choix validés) :
  1. `alertScope` (alerte de ville ou nationale) visible des avocats avant la prise en charge.
  2. Anciens clients envoyant « Douala » : Douala d'abord, puis tout le Cameroun si aucun avocat n'y est disponible.
  3. Limite de 24 heures : application fermée, l'audio n'est effacé qu'à la prochaine ouverture ; passé ce délai il n'est plus utilisé.
  4. SOS déjà déclenché : ses segments retrouvés après 24 heures sont envoyés.

### Hypothèses provisoires (choisies par l'agent principal, NON validées par l'utilisateur)

- H1. Priorités : simplifier le parcours conducteur, puis moderniser l'apparence. La fiabilité du parcours critique (tests) accompagne ces changements.
- H2. Public principal : le conducteur.
- H3. Étape : avant pilote, sans date limite connue.
- H4. Contenu juridique : aucune fiche ni référence légale ajoutée ou modifiée ; la validation revient à un juriste.
- H5. Identité : couleurs et logo actuels conservés et modernisés ; français uniquement.
- H6. Stack : React + Vite + Firebase + Cloudflare Pages conservée ; budget 0 F CFA ; pas de fonctionnalité V2.

## Points ouverts

- `CLAUDE.md` décrit encore Next.js alors que la stack Vite est conservée : mise à jour à proposer à l'utilisateur.
- Le sens de « plus facile » et « plus top » est à préciser (questions de l'étape 1).
- Points V1, V3, V5, V7, V8 et V9 de `docs/specs-fonctionnelles.md` (§5), non tranchés. V1 (consentement) et V7 (légalité de l'enregistrement) demandent un juriste.
- Tout avocat peut lire nom, téléphone, plaque et position des SOS ouverts (C8, `firestore.rules:76-80`), contrairement à `apps.md` §10 : à traiter à l'étape 6.
- Direction artistique : points du §7 de `docs/direction-artistique.md` encore ouverts : identité (1), mode discret (7), place de « Quoi dire » (8).
- Défauts existants confirmés par lecture du code, à corriger en premier : entrée vide qui bloque la file (`queue.ts:113`, `uploader.ts:123`), erreur d'un SOS qui bloque les suivants, SOS créé pendant un envoi laissé en attente, SOS annulé par une erreur audio (`vigilance.ts`).
- Modèle de données : points 5 (`sos_board`), 6 (suppression du compte) et 7 (durées, avec un juriste) du §8 de `docs/modele-donnees.md`.
- Défauts existants confirmés, à traiter à l'étape 6 : notes « privées » de l'avocat accessibles au conducteur par la base (non affichées dans l'app) ; suppression de compte qui conserve `driverId`, position, notes et audio et laisse les SOS ouverts, alors que le texte affiché promet davantage.
- T9, à trancher ou à revoir à l'étape 6 : après déconnexion, une saisie jamais envoyée reste sur le téléphone (risque sur un téléphone partagé).
- Ordre de déploiement à respecter : règles, fonctions, client avocat, puis client conducteur. T7 doit remplacer le « Douala » par défaut de `vigilance.ts` par `villeForSos`.
- Deux défauts de plus reproduits par les tests, en correction avec l'envoi : A1 (une écriture sans réponse du réseau bloque les SOS suivants) et A2 (« Terminer » appuyé pendant la préparation du SOS laisse un état faux).
- Profil : avec « Douala » non confirmée, « Enregistrer » est refusé tant que la ville n'est pas choisie. À assouplir : `saveProfile` doit accepter une ville absente.
- T16 : la pastille « Contrôle en cours » de `Layout.tsx` recouvre l'accueil ; `ControlBar` doit la remplacer.
