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
| 6 | Sécurité | auth-security | Rédigé et validé le 2026-12-27 (Q1 à Q7) ; Q8 : personne à désigner | `docs/securite.md` |
| 7 | Développement | backend-developer, frontend-developer | En cours : T1 (socle de tests, fait), T2, T3 et déclenchement (envoi du SOS, faits, 249 tests au vert), T4 et T7 (récupération de l’audio, faits, non essayés sur téléphone), T10 (alerte serveur, écrite et testée, non déployée), T13 et T17 (états du SOS, barre SOS, intégrés), T20 en partie (composants communs, fait), T9 (numéro et ville, écrite et testée), T5 et T6 (sauvegarde de l'audio, faits, non branchés), T18 et T19 (accueil, profil, faits) ; T16 (barre de contrôle, erreur générale et profil sans ville, faits) ; reste l’écran « audio récupéré » et la mise à jour multi-onglets, après T7. S1 (règles A, écrites, non déployées ; 62 tests réussis sur émulateurs, Storage compris) ; S2, S3, S4, S6 et S8 côté serveur (écrits, 110 tests simulés au vert, non déployés) ; D1 à D6 côté serveur (faits) ; S5 avec T11 et T12 (écrans avocat et admin, faits, non vus à l'écran) ; T16 (écran « audio récupéré », fait, vérifié dans Chrome avec micro simulé) ; S7, S9, T14, T15, S6 et S8 (faits et branchés, 490 tests au vert, essayés en partie dans Chrome sur émulateurs) ; reste S11 (règles B) | code |
| 8 | Tests | qa-testing, agent principal | Rendu le 2026-12-28 : 2 critiques (A1 = C1, A2 = I3), 1 importante, 1 mineure ; essais sur téléphones à faire | `docs/rapport-qa.md` |
| 9 | Revue | code-reviewer | Rendue le 2026-12-27 : refusée en l'état (1 critique, 3 importants, 10 mineurs), corrections après l'étape 8 | `docs/revue-code.md` |
| 10 | Déploiement | agent principal | Procédure écrite ; mise en ligne à faire avec le compte de l'utilisateur | `docs/deploiement.md` |
| 11 | Passage à Cloudflare | agent principal | Développé et testé en local le 2026-12-28, non déployé, sans relecture indépendante | `docs/architecture.md` ADR-009 |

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
- 2026-12-27, sécurité (« oui à tout » sur les recommandations de `docs/securite.md` §8) :
  1. Q1, suppression du compte : option B (SOS détachés du conducteur, SOS ouverts clos, audio gardé en attendant le juriste, texte clair).
  2. Q2 : SOS remis à disposition si l'avocat ne répond pas ; équipe prévenue dès 3 dossiers pris et non ouverts par le même avocat.
  3. Q3 : JASAMTECH n'écoute pas l'audio, sauf admin qui prend lui-même le dossier.
  4. Q4 : tableau séparé `sos_board` ; accès coupé immédiatement pour un avocat retiré, anciens dossiers compris.
  5. Q5 : l'admin ne lit plus les profils des conducteurs.
  6. Q6 : numéro corrigeable après le SOS tant que le dossier n'est pas clos.
  7. Q7 : numéro jamais envoyé effacé à la déconnexion ; SOS non envoyé gardé, avec avertissement.
  8. Q8 : juriste à consulter avant le pilote ; **personne non désignée**.
- 2026-12-27, D1 à D7 validés par l'utilisateur :
  1. D1 : avocat retiré = ses dossiers en cours remis à disposition automatiquement.
  2. D2 : un avocat écarté d'un SOS ne peut pas le reprendre.
  3. D3 : le conducteur peut demander un autre avocat une fois toutes les 10 minutes par SOS.
  4. D4 : un dossier pris et non ouvert compte comme « sans réponse » après 10 minutes.
  5. D5 : équipe prévenue à partir de 20 SOS par heure, sans jamais bloquer un SOS.
  6. D6 : compte conducteur supprimé pendant un suivi : dossier laissé ouvert, sans ses données, avocat prévenu.
  7. D7 : `firebase-tools` installé en dépendance de développement (tests des règles).
  D3 à D5 : valeurs de départ, à ajuster pendant le pilote.
- 2026-12-27, D9 à D12 validés par l'utilisateur :
  1. D9 : ne plus fermer la session d'un avocat retiré ; les règles coupent son accès. Réglé avec Cloudflare : le serveur relit les droits à chaque demande.
  2. D10 : historique des contrôles effacé à la déconnexion (fait le 2026-12-28).
  3. D11 : compte supprimé avec un SOS non envoyé : « envoyer d'abord » ou « supprimer aussi », au choix du conducteur (fait).
  4. D12 : un contrôle interrompu doit être terminé avant déconnexion ou suppression du compte (fait).

- 2026-12-28 : « remplace et implemente tout par cloudFlare ». Firebase retiré, connexion des avocats et des administrateurs par le bot Telegram (ADR-009).

### Hypothèses provisoires (choisies par l'agent principal, NON validées par l'utilisateur)

- H1. Priorités : simplifier le parcours conducteur, puis moderniser l'apparence. La fiabilité du parcours critique (tests) accompagne ces changements.
- H2. Public principal : le conducteur.
- H3. Étape : avant pilote, sans date limite connue.
- H4. Contenu juridique : aucune fiche ni référence légale ajoutée ou modifiée ; la validation revient à un juriste.
- H5. Identité : couleurs et logo actuels conservés et modernisés ; français uniquement.
- H6. Stack : React + Vite + Firebase + Cloudflare Pages conservée ; budget 0 F CFA ; pas de fonctionnalité V2.

## Points ouverts

**À jour au 2026-12-28 :**
- D13 (critique, C1) : toujours proposer « Nouveau contrôle », même si un ancien SOS n'a pas été terminé, et « Reprendre » pendant 2 heures ? Aucun pilote avant.
- D14 : clore un dossier rendu par l'avocat quand le conducteur a supprimé son compte ?
- D15 : interdire à un administrateur sans numéro enregistré de prendre un SOS ?
- D8 : juriste à désigner.
- `react-router` 6 : failles signalées par `npm audit`, corrigées seulement en version 7. La redirection après connexion est protégée dans l'application ; passage à la version 7 à prévoir.
- Points mineurs de `docs/revue-code.md` à revoir sur le nouveau code.
- Essais sur de vrais téléphones et avec le vrai bot.

**Liste antérieure, écrite pour Firebase (historique) :**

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
- T16, à revoir avec le ui-ux-designer : textes de l'écran d'erreur pendant un contrôle ; priorité entre « Aucun son capté » et « SOS » dans la barre ; micro coupé par un appel affiché comme « Aucun son capté ».
- S5 : « Je prends » doit attendre le chargement de la fiche avocat (`Dashboard.tsx`), sinon la règle A le refuse.
- Avant de déployer les règles A : vérifier que chaque compte au rôle `lawyer` a une fiche validée.
- C8 n'est protégé qu'avec les règles B (S11) : aucun pilote avant.
- Suivi conducteur : après une remise à disposition, ne pas compter les 60 secondes d'« Alerte non confirmée » depuis `createdAt`.
- `sos_audit` et `telegram_link_codes` à ajouter à `docs/modele-donnees.md` ; aucune règle client pour ces collections.
- Après déploiement des fonctions : lancer `rebuildSosBoard` une fois.
- Storage : les tests ont révélé qu'un conducteur pouvait remplacer un audio déjà envoyé. Corrigé (`resource == null` à la création).
- Documentation générale : `docs/documentation.md`, à mettre à jour à la fin du développement.
- `rebuildSosBoard` : aucun bouton admin ; moyen de le lancer à définir à l'étape 10.
- `firebase-tools` 14 fonctionne avec Java 17 ; la version 15 demandera Java 21.
- T16, à aligner avec la direction artistique §4.7 : la mise à jour reste proposée quand un audio est récupéré, car il survit au rechargement.
- Reste d'affichage : coupure « Interrompu de … à … » après reprise (DA §4.3) ; Historique affichant « En cours » pour un contrôle interrompu ; double mention « Enregistrement interrompu » sur l'accueil.
- Déconnexion : la purge du cache peut perdre une clôture de SOS ou des notes d'avocat saisies hors ligne, sans avertissement (`unsentData()` ne les compte pas). À corriger.
- Un avocat écarté voit encore le SOS au tableau ; sa prise est refusée avec un message exact.
- Direction artistique §4.5 (texte sur l'écoute de l'audio) et §4.6 (« État indisponible hors ligne » dans l'historique) à aligner.
- Revue C1 (critique), à décider : un SOS jamais « terminé » masque le bouton SOS au contrôle suivant. Aucun pilote avant correction.
- Revue I1 et I3, à corriger ; I2 (`.env.example`) corrigé. m1 et m7 à décider. D9 confirmé par la revue : à faire avec m4 (écrire `verifie: false` en premier).
- QA A2 (critique) : comptes anonymes en double, audio refusé avec deux onglets. Corriger `ensureUser`, y compris entre onglets.
- D13 à D15 (questions de la revue) : toujours sans réponse.
- Projet Firebase : `coursemates-93082` choisi par l'utilisateur le 2026-12-28 (remplacement de ses règles accepté), mais son compte n'y a qu'un accès en lecture. Rien déployé.
