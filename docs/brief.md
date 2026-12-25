# Brief : amélioration de JASAM-ROUTE

Statut : brouillon pour validation par l'utilisateur. Date : 2026-12-25.
Demande d'origine, mot pour mot : « je veux que tu facilite cet application en la rendant plus top ».

Légende : [Fait] = constaté dans le code ou la documentation. [Hypothèse] = interprétation à confirmer. [À valider] = décision qui revient à l'utilisateur.

Limite de cette analyse : j'ai lu en détail `App.tsx`, `Home`, `Vigilance`, `History`, `Profile`, `Login` (début), `lawyer/Dashboard`, `admin/Admin`, `Layout`, `SosButton`, `Search` (début), `ui.tsx`, `Logo`, `types.ts`, `tailwind.config.js`, `index.css`, `package.json`, et survolé `functions/src/index.ts` (liste des fonctions). Je n'ai pas relu en détail `SosStatus`, `lawyer/Case`, `InstallGuide`, `InfractionForm`, `firestore.rules`, `storage.rules`, ni les modules `audio/` et `sos/`. Aucune exécution de l'app ni des tests n'a été faite : les constats ci-dessous sont issus de la lecture du code.

---

## 1. L'application telle qu'elle existe

### 1.1 Résumé
[Fait] JASAM-ROUTE est une PWA (éditeur JASAMTECH) pour les conducteurs camerounais, pilote prévu à Douala. Elle répond à trois problèmes : textes légaux inaccessibles, absence de preuve pendant un contrôle routier, paiement en espèces qui facilite la corruption (`apps.md` §2).

Trois briques, toutes présentes dans le code :
1. Vérification d'une infraction hors ligne (amende officielle, fourrière autorisée ou non, phrase à dire, alerte si l'autorité n'est pas compétente).
2. Mode Vigilance : enregistrement audio en boucle (10 segments de 30 s), écran maintenu allumé, bouton SOS à appui long de 3 s.
3. SOS : envoi de l'audio haché (SHA-256, chaîné) et du GPS, alerte Telegram aux avocats disponibles de la ville, espace avocat avec lecteur et carte.

### 1.2 Écrans et rôles (source : `src/App.tsx`, `src/components/Layout.tsx`)

| Route | Écran | Accès |
|---|---|---|
| `/` | Accueil : bouton « Début de contrôle », recherche d'infraction, bannière d'installation | Tous |
| `/infraction/:slug` | Fiche infraction (3 blocs) | Tous |
| `/vigilance` | Écran noir de contrôle (hors Layout), recherche, SOS, mode discret | Tous (SOS anonyme possible) |
| `/sos/:id` | Suivi du SOS | Tous |
| `/historique` | Contrôles locaux + SOS distants | Tous |
| `/connexion`, `/connexion/fin` | Lien magique par e-mail | Tous |
| `/profil` | Compte, infos personnelles, test micro, installation, candidature avocat, suppression du compte | Tous |
| `/installer` | Guide d'installation (iPhone surtout) | Tous |
| `/avocat`, `/avocat/dossier/:id` | Tableau des SOS, dossier (audio, carte) | `lawyer`, `admin` |
| `/admin` | Onglets Infractions (CRUD, import de la base de départ, publication) et Avocats (valider / refuser / retirer) | `admin` |

Rôles (`src/lib/types.ts`) : `driver`, `lawyer`, `admin`. Un conducteur peut déclencher un SOS sans compte (connexion anonyme silencieuse, `README.md`).

### 1.3 Éléments techniques utiles pour le cadrage
- [Fait] Stack : React 18, Vite, TypeScript, Tailwind 3, `vite-plugin-pwa`, Firebase 11 (Auth, Firestore, Storage, Functions), Fuse.js, `idb-keyval`, Leaflet, `lucide-react`, `react-router-dom` 6 (`package.json`).
- [Fait] Cloud Functions : `sosNotify`, `telegramWebhook`, `publishInfractions`, `verifyLawyer`, `claimAdmin`, `deleteMyAccount` (`functions/src/index.ts`).
- [Fait] Tests : 3 fichiers (`src/legal/resolve.test.ts`, `src/audio/hash.test.ts`, `src/lib/phone.test.ts`). Aucun test de composant, de règles Firestore ni de fonctions repéré.
- [Fait] Base d'infractions embarquée : 16 fiches (`src/legal/infractions.json`).
- [Fait] Un fichier `docs/avancement.md` existe déjà pour suivre ce chantier.

---

## 2. Utilisateurs cibles et contexte d'usage

| Utilisateur | Objectif | Source |
|---|---|---|
| Conducteur (taxi, particulier), Cameroun, Douala en premier | Connaître ses droits face à un agent, garder une preuve, appeler un avocat | `apps.md` §2-3 |
| Avocat partenaire | Recevoir les SOS de sa ville, écouter l'audio, rappeler le conducteur | `apps.md` §2, `lawyer/Dashboard.tsx` |
| Admin JASAMTECH | Maintenir la base d'infractions, valider les avocats | `apps.md` §2, `admin/Admin.tsx` |

Contexte d'usage du conducteur (déduit de `apps.md` §3, §5, §8, §12) :
- Appareil : téléphone, surtout Android d'entrée de gamme avec Chrome ; iPhone (Safari iOS 16.4+) en minorité. Le pilote prévoit 3 Android bas de gamme et 1 iPhone en test.
- Connectivité : réseau faible ou absent (3G). D'où recherche hors ligne, audio à 24 kbps, file IndexedDB.
- Situation : contrôle routier, stress, une main libre, soleil. `apps.md` impose texte gros et contrasté, usage à une main, vibration au SOS.
- Contrainte forte : l'écran doit rester allumé (Wake Lock) car l'enregistrement s'arrête écran verrouillé, surtout sur iPhone.
- Langue : français uniquement (`lang: "fr"` dans `vite.config.ts`). L'anglais est reporté en V2. [À valider] Le Cameroun est bilingue : le besoin d'une version anglaise n'est pas exprimé.
- Budget annoncé : 0 F CFA, 1 à 2 développeurs (`apps.md` en-tête).

---

## 3. Constat : frictions, complexité, manques, écarts entre `apps.md` et le code

Ces points sont des observations, pas des décisions. Leur priorité reste à valider.

### 3.1 Écarts entre `apps.md` et le code

| # | Spécifié dans `apps.md` | Constaté | Fichier |
|---|---|---|---|
| E1 | 30 infractions validées par un juriste (roadmap semaine 2) | 16 fiches, aucune validée : le champ `valide` est présent sur les 16 fiches mais la valeur `true` n'apparaît nulle part | `src/legal/infractions.json` |
| E2 | Références légales exactes (§14) | Deux fiches portent encore « Arrêté CUD n°XXX/2023 » | `src/legal/infractions.json` lignes 22 et 37 |
| E3 | shadcn/ui, TanStack Query, Sentry (§9) | Absents des dépendances. Les composants UI sont écrits à la main dans `ui.tsx` | `package.json`, `src/components/ui.tsx` |
| E4 | Écran noir en Vigilance avec « minuteur discret, recherche, bouton SOS » (§5) | Présent, plus riche (mode discret, fiche en surimpression). Pas un écart négatif | `src/routes/Vigilance.tsx` |
| E5 | Routes `/connexion`, `/profil`, `/installer` non listées dans le tableau §5 | Présentes (ajouts utiles, non documentés dans `apps.md`) | `src/App.tsx` |
| E6 | `apps.md` décrit `src/legal`, `src/audio`, `lib/firebase.ts` | Conforme, plus `src/sos/` | `README.md` |
| E7 | CLAUDE.md : Next.js, shadcn/ui, Supabase ou Firebase, Vercel ou Firebase Hosting | Réel : Vite, Tailwind sans shadcn, Firebase, Cloudflare Pages. `apps.md` §9 retire explicitement Next.js | `CLAUDE.md`, `apps.md` §9 |

Écarts non vérifiés faute d'avoir tout lu : carte Leaflet dans le dossier avocat (le composant `MapView.tsx` existe), App Check, `storage.rules` croisées avec Firestore, vérification des hashes côté avocat (annoncée dans `README.md`).

### 3.2 Points de friction observés pour le conducteur [Hypothèse : à confirmer en test réel]

1. **Démarrage en plusieurs étapes.** Sur l'accueil, « Début de contrôle » démarre l'enregistrement, mais depuis `/vigilance` direct, un écran de démarrage supplémentaire s'affiche avec un second bouton « Démarrer l'enregistrement » (`Vigilance.tsx`, `StartScreen`). Deux chemins, comportements différents.
2. **Choix de l'autorité facultatif mais répété.** Le sélecteur « Qui vous contrôle ? » apparaît sur l'accueil, l'écran de démarrage et la recherche. Sous stress, c'est une décision de plus.
3. **Profil renseigné trop tard.** Le téléphone du conducteur, nécessaire pour que l'avocat le rappelle, est suggéré en « astuce » sur l'écran de démarrage (`Vigilance.tsx`). Un SOS peut partir sans numéro de rappel. [À valider] : le comportement exact est à vérifier dans `lib/db.ts` et `sos/vigilance.ts`.
4. **Consentement lié au profil.** Le consentement RGPD-like (loi 2024/017) est demandé seulement dans le formulaire de profil (`Profile.tsx`). Quelqu'un qui ne remplit jamais son profil ne passe jamais par ce consentement.
5. **Profil chargé.** La page Profil regroupe compte, informations, micro, installation, candidature avocat, suppression, et un accès admin caché derrière `#admin`. Un conducteur voit « Espace avocat » sans en avoir besoin.
6. **Navigation identique pour tous.** `Historique` et `Profil` pour le conducteur ; le même menu bas sert pour avocat et admin avec des entrées en plus (`Layout.tsx`).
7. **Micro non testé avant usage.** `apps.md` §12 demande un « Tester le micro » à l'installation. Il existe (`MicTest` dans Profil) mais n'est pas intégré au parcours d'installation ni d'accueil. [À valider] après lecture de `MicTest.tsx` et `InstallGuide.tsx`.
8. **Garde-fous d'usage non confirmés.** Rien n'empêche un conducteur de rester sans installation PWA ; le message d'installation est masquable définitivement (`localStorage`, `Home.tsx`).

### 3.3 Points de friction côté avocat et admin [Hypothèse]

1. **Alerte uniquement par Telegram.** L'avocat doit relier Telegram via un code (`Profile.tsx`, `LawyerSection`). Tant que ce n'est pas fait, il ne reçoit rien en dehors de l'app ouverte.
2. **Tableau SOS filtré par ville.** `/avocat` affiche les SOS ouverts d'une seule ville (`watchOpenSos(ville)`). Pour un admin, un sélecteur de ville existe ; pour un avocat, la ville est celle de son profil.
3. **Première utilisation de l'admin.** Procédure en plusieurs étapes manuelles (e-mail dans `ADMIN_EMAILS`, aller sur `/profil#admin`, importer la base de départ, faire valider, publier) décrite dans `README.md`.
4. **Publication manuelle.** Après chaque modification, il faut cliquer « Publier » ; un avertissement s'affiche si le nombre de fiches diffère de la version publiée (`Admin.tsx`), mais la détection se base sur le nombre d'éléments, pas sur le contenu. [Hypothèse] : une modification de fiche sans changement du nombre peut ne pas être signalée.

### 3.4 Qualité technique visible
- Peu de tests (voir §1.3). Aucun test de bout en bout du parcours critique (démarrage, SOS, envoi hors ligne, reprise).
- Interface écrite à la main sans bibliothèque de composants : cohérente (`ui.tsx`), mais à faire évoluer au même rythme que le code.
- L'accessibilité est déjà travaillée sur plusieurs points (rôles ARIA, `prefers-reduced-motion`, focus visible, boutons étiquetés). Le niveau global n'a pas été audité.
- Données légales : l'app affiche déjà un avertissement tant qu'une fiche n'est pas validée (`README.md`, « Limites connues »). Les 16 fiches étant toutes non validées, ce message s'applique à tout le contenu.

---

## 4. Interprétations possibles de la demande (HYPOTHÈSES, aucune n'est retenue)

« Faciliter l'application » peut vouloir dire :

| Réf. | Interprétation | Exemple concret |
|---|---|---|
| F-A | Plus simple à utiliser pour le conducteur en situation de contrôle | Moins d'étapes avant de démarrer, moins de choix sous stress, SOS plus accessible |
| F-B | Plus simple à utiliser pour l'avocat et l'admin | Prise en main plus rapide, alertes plus fiables, moins d'étapes de mise en route |
| F-C | Plus simple à comprendre | Textes plus courts, vocabulaire juridique expliqué, parcours d'accueil guidé |
| F-D | Plus simple à maintenir pour l'équipe | Moins de dette technique, tests, documentation, outillage |
| F-E | Plus simple à adopter / à déployer | Installation, mise en route du pilote, documentation de mise en production |

« Plus top » peut vouloir dire :

| Réf. | Interprétation | Exemple concret |
|---|---|---|
| T-A | Meilleur visuellement | Refonte graphique, identité plus forte, animations |
| T-B | Plus fiable et plus sûr | Robustesse de l'enregistrement et de l'envoi hors ligne, sécurité, tests |
| T-C | Plus complet | Contenu juridique plus large (plus de 16 infractions), fonctionnalités V2 de `apps.md` (Mobile Money, OTP SMS, OCR, transcription, anglais, app native) |
| T-D | Plus performant | Chargement plus rapide sur 3G, consommation batterie réduite |
| T-E | Prêt pour le public | Pilote de 20 à 50 taxis, validation juridique, conformité |

[À valider] Laquelle ou lesquelles de ces lectures correspondent au besoin ? Les combinaisons ont des compromis : T-C (contenu et V2) et T-A (graphisme) augmentent le périmètre et le délai ; T-B et T-E réduisent le risque avant pilote mais sont peu visibles.

---

## 5. Périmètre proposé (PROPOSITION à valider)

Cette proposition ne retient aucune hypothèse de §4 : elle liste ce qui est naturellement lié à la demande d'après les constats de §3. L'utilisateur choisit.

### 5.1 Dans le périmètre (proposé)
- Parcours conducteur : simplification du démarrage d'un contrôle et de la mise en place du SOS (constats 3.2 points 1 à 4).
- Profil : clarification et allègement pour le conducteur (3.2 points 3, 5).
- Écarts documentés entre `apps.md` et le code (§3.1), pour mise en cohérence de la documentation.
- Qualité : tests du parcours critique, vérification du comportement hors ligne.
- Interface : cohérence visuelle et accessibilité, sans changer l'identité visuelle sauf décision contraire.

### 5.2 Hors périmètre (proposé)
- Fonctionnalités V2 listées dans `apps.md` §4 (Mobile Money, OTP SMS, OCR, transcription, anglais, application native).
- Modèle économique (abonnement conducteur, rémunération des avocats) : marqué « à valider » dans `apps.md` §14.
- Validation juridique des textes : travail d'un juriste ou d'un avocat, pas du développement.
- Changement de stack ou migration vers Next.js : décision ouverte, voir §5.3.

### 5.3 Décision ouverte : stack
- `CLAUDE.md` indique Next.js (App Router), shadcn/ui, Supabase ou Firebase, déploiement Vercel ou Firebase Hosting.
- L'application existante est en React + Vite + Firebase, hébergée sur Cloudflare Pages. `apps.md` §9 justifie ce choix (site statique hors ligne plus simple, 0 F de budget).
- Options, sans recommandation de ma part :
  - Conserver la stack actuelle : aucun coût de migration, cohérent avec `apps.md`. Écart avec `CLAUDE.md` à acter par une note dans ce fichier.
  - Migrer vers Next.js : alignement avec `CLAUDE.md`, mais réécriture de l'application, risque pour le mode hors ligne et la PWA, et changement d'hébergement possible.
- [À valider] par l'utilisateur à l'étape 4 (architecture), conformément à `docs/avancement.md`.

---

## 6. Contexte visuel existant

Sources : `tailwind.config.js`, `src/index.css`, `src/components/ui.tsx`, `src/components/Logo.tsx`, `vite.config.ts`.

### 6.1 Palette
| Rôle | Nom Tailwind | Valeurs notables |
|---|---|---|
| Neutres (texte, fonds) | `ink` | 50 `#f5f7fa` (fond de page) à 900 `#0b1220` (texte, boutons primaires, écran Vigilance) |
| Marque (positif, validation) | `brand` (vert émeraude) | 500 `#10b981`, 600 `#059669`, 700 `#047857` |
| Urgence et danger | `sos` (rouge) | 500 `#ef4444`, 600 `#dc2626`, 700 `#b91c1c` |
| Alertes | Tons Tailwind par défaut | `amber` (avertissement), `sky` (info) dans `Badge` et `Alert` |

PWA : `theme_color` et `background_color` à `#0b1220` (`vite.config.ts`).

### 6.2 Typographie
Polices système uniquement (`system-ui`, `-apple-system`, `Segoe UI`, `Roboto`…). Titres en `font-extrabold` avec `tracking-tight` (par exemple H1 de l'accueil, 28 px sur mobile). Aucune police chargée : bon pour la 3G.

### 6.3 Logo
`LogoMark` : carré arrondi `#0b1220` avec un bouclier vert `#10b981` et une coche blanche. Mot-symbole : « JASAM·ROUTE » en `font-extrabold`, le point médian en `brand-600`. Favicon et icônes PNG générés par `scripts/gen-icons.mjs`.

### 6.4 Styles et composants
- Coins très arrondis (`rounded-xl` à `rounded-3xl`), ombres douces `shadow-card` et `shadow-lift`.
- Boutons : variantes `primary` (noir), `brand` (vert), `danger` (rouge), `outline`, `ghost`, `subtle` ; tailles `sm` à `xl` (64 px de haut minimum pour `xl`).
- Composants maison dans `ui.tsx` : `Button`, `Card`, `Badge`, `Input`, `Textarea`, `Select`, `Toggle`, `Spinner`, `Skeleton`, `EmptyState`, `Alert`, `Modal` (bottom sheet sur mobile), `PageHeader`.
- Animations : `fade-up`, `fade-in`, `scale-in`, `slide-up`, `pulse-ring`, `highlight`, avec respect de `prefers-reduced-motion` (`index.css`).
- Mode : clair par défaut (`color-scheme: light`) pour les pages courantes ; écran Vigilance entièrement noir.
- Zones sûres iOS gérées (`env(safe-area-inset-*)`), `min-h-dvh`.
- Ton éditorial : tutoiement absent, vouvoiement, messages rassurants (« la loi est avec vous »).

### 6.5 Références visuelles
Aucune référence externe, charte graphique ni maquette n'a été fournie. [À valider] : l'identité actuelle doit-elle être conservée ?

---

## 7. Questions à l'utilisateur

Six questions regroupées. Elles servent à choisir entre les hypothèses du §4 et à fixer le périmètre du §5.

1. **Objectif et priorité.** Que veut dire pour vous « plus facile » et « plus top » ? Choisissez une ou deux priorités parmi : (a) simplifier le parcours du conducteur pendant un contrôle ; (b) simplifier l'usage pour les avocats et l'admin ; (c) améliorer l'apparence ; (d) rendre l'application plus fiable et mieux testée ; (e) ajouter du contenu (plus d'infractions) ou des fonctionnalités V2 ; (f) préparer le pilote. Si possible, citez un moment précis qui vous gêne aujourd'hui.
2. **Public principal.** Pour qui devons-nous optimiser d'abord : le conducteur, l'avocat ou l'administrateur ? Y a-t-il des retours d'utilisateurs réels (testeurs, chauffeurs, avocats) dont nous devrions tenir compte ?
3. **Étape du projet et échéance.** L'application est-elle déjà utilisée par de vrais utilisateurs, ou est-ce encore avant le pilote de Douala ? Y a-t-il une date limite (pilote, lancement) ? Cela décide entre la fiabilité avant tout ou les évolutions visibles.
4. **Contenu juridique.** Les 16 fiches d'infractions sont toutes non validées et deux références portent encore « XXX/2023 ». Voulez-vous que ce chantier inclue le contenu (ajout de fiches, mise en forme des textes), sachant que la validation juridique reste faite par un juriste ? Qui fournira les textes officiels ?
5. **Identité visuelle et langue.** Voulez-vous garder l'identité actuelle (bleu nuit, vert émeraude, rouge SOS, logo bouclier) ou la refondre ? Avez-vous des références ou une charte ? Le français seul suffit-il, ou l'anglais est-il nécessaire dès maintenant ?
6. **Contraintes et stack.** Quel budget et quel temps de travail pouvons-nous engager (`apps.md` indique 0 F CFA et 1 à 2 développeurs) ? Pour la stack, `CLAUDE.md` indique Next.js alors que l'application est en React + Vite + Firebase sur Cloudflare Pages : conserver la stack actuelle ou migrer ? Y a-t-il des éléments à ne pas toucher (hébergement, Firebase, Telegram) ?

---

## 8. Suggestions (idées non engagées)

Aucune n'est dans le périmètre tant que l'utilisateur ne l'a pas validée.

- Fusionner les deux chemins de démarrage d'un contrôle en un seul (constat 3.2 point 1).
- Proposer le téléphone de rappel au premier lancement plutôt que dans une « astuce ».
- Masquer l'« Espace avocat » du Profil pour les conducteurs, ou le déplacer dans un lien discret.
- Intégrer le test du micro à l'accueil ou au guide d'installation (conforme à `apps.md` §12).
- Détecter les modifications non publiées dans l'admin par comparaison de contenu et non par nombre de fiches (constat 3.3 point 4).
- Ajouter un parcours guidé de première utilisation (3 écrans) pour le conducteur.
- Ajouter des tests de bout en bout du parcours critique (démarrage, SOS, hors ligne, reprise) et des tests des règles Firestore avec l'émulateur.
- Mesurer les performances sur Android d'entrée de gamme en 3G (poids de page, démarrage, batterie).
- Auditer l'accessibilité (contraste en plein soleil, navigation clavier, lecteur d'écran) au niveau WCAG AA exigé par `CLAUDE.md`.
- Documenter dans `apps.md` les routes ajoutées (`/connexion`, `/profil`, `/installer`) et l'état réel du MVP.
- Si l'anglais est souhaité : préparer l'externalisation des textes avant toute traduction.
- Mettre à jour `CLAUDE.md` pour refléter la stack réelle si elle est conservée.
