# Direction artistique : JASAM-ROUTE

Statut : brouillon à valider. Date : 2026-12-25. Sources : `docs/brief.md`, `docs/specs-fonctionnelles.md` (dont US-10 et les décisions V2, V4, V6), lecture du code.

> **Hypothèse provisoire, NON validée par l'utilisateur** : la palette (bleu nuit, vert émeraude, rouge SOS) et le logo bouclier sont conservés et modernisés ; français uniquement ; aucune référence visuelle externe ni charte fournie. L'utilisateur a demandé de continuer sans répondre aux questions sur l'identité.

Cadre technique : React + Vite + Tailwind 3 + lucide-react. Les composants partent de `src/components/ui.tsx`. Pas de shadcn/ui, pas de Framer Motion, pas de police chargée, aucune dépendance ajoutée.

## Intention

Un outil calme et net, lisible au soleil et utilisable avec un pouce sous stress. L'écran dit toujours la vérité sur l'enregistrement et le SOS. Le rouge est réservé à l'urgence.

---

## 1. Principes (pour trancher)

1. **Le SOS passe avant tout.** Rien ne le bloque, ne le retarde ni ne le recouvre. Appui long de 3 s, sans autre condition.
2. **Dire l'état réel.** Ne jamais afficher « envoyé », « alerté », « enregistrement » sans que ce soit vrai. Un état important reste à l'écran ; un toast ne suffit pas.
3. **Une action principale par écran**, en bas, à portée de pouce.
4. **Icône + mot + couleur.** Jamais la couleur seule.
5. **Léger.** Pas de flou, pas d'animation décorative, pas d'image.

---

## 2. Tokens

### 2.1 Couleurs et rôles

Les échelles `ink`, `brand`, `sos` de `tailwind.config.js` ne changent pas. Seul l'usage des nuances change.

| Token sémantique | Classe | Hex | Rôle |
|---|---|---|---|
| primary | `ink-900` | `#0b1220` | Texte principal, bouton principal, fond de la carte de démarrage |
| secondary | `brand-700` | `#047857` | Action positive, montants, liens d'accent, focus sur fond clair |
| secondary (sur sombre) | `brand-400` | `#34d399` | Montants, icônes et focus sur noir ou `ink-900` |
| surface (page) | `ink-50` | `#f5f7fa` | Fond des pages claires |
| surface (carte) | blanc | `#ffffff` | Cartes, feuilles, menu |
| surface (contrôle) | noir | `#000000` | Écran de contrôle |
| muted (texte) | `ink-500` | `#536180` | Texte secondaire sur clair |
| muted (fond) | `ink-100` | `#e8ecf2` | Puces, squelettes |
| contour de champ | `ink-400` | `#7584a0` | Bordure de champ et interrupteur éteint |
| success | `brand-700` sur `brand-50` | `#047857` / `#ecfdf5` | Confirmé par le serveur |
| warning | `amber-900` sur `amber-50` ; sur sombre `amber-100` | `#78350f` / `#fffbeb` ; `#fef3c7` | En attente, interruption, à vérifier |
| danger | `sos-700` | `#b91c1c` | SOS, erreurs, suppression |
| danger (sur sombre) | `sos-400` | `#f87171` | Indicateur REC, libellés d'alerte sur noir |
| info | `sky-800` sur `sky-50` | `#075985` / `#f0f9ff` | Information neutre |

`brand-500` et `brand-600` restent les couleurs du logo et des remplissages décoratifs. Ils ne portent plus de texte normal ni de focus sur fond clair.

### 2.2 Contrastes

Formule WCAG : `(L1 + 0,05) / (L2 + 0,05)`, `L = 0,2126 R + 0,7152 G + 0,0722 B` (composantes linéarisées). Pour les blancs transparents, la couleur composée sur le fond a été calculée d'abord. Seuils : 4,5 pour le texte ; 3 pour le texte large (24 px, ou 18,66 px gras) et les éléments graphiques utiles. Calculs faits à la main, à recontrôler avec un outil en QA.

**Paires actuelles en échec et remplacement**

| Où | Paire actuelle | Ratio | Remplacement | Ratio |
|---|---|---|---|---|
| Bouton `brand`, texte 14 à 18 px | blanc / `brand-600` | 3,77 | blanc / `brand-700` (appui `brand-800`, 7,68) | 5,48 |
| Menu bas, libellés inactifs 11 px (`Layout.tsx:117`) | `ink-400` / blanc | 3,77 | `ink-600`, 12 px | 8,96 |
| « Étape n » de la fiche et du guide | `ink-400` / blanc | 3,77 | `ink-500` | 6,20 |
| Étapes à venir (`Timeline`) | `ink-400` / blanc | 3,77 | `ink-500` | 6,20 |
| Placeholder des champs | `ink-400` / blanc | 3,77 | `ink-500` | 6,20 |
| « x en mémoire sur 05:00 », « Vérifier le motif » | blanc 40 % / noir | 3,66 | blanc 70 % | 9,97 |
| « Ne verrouillez pas » (contrôle) | blanc 30 % / noir | 2,47 | `amber-100` sur noir, 14 px | 18,9 |
| Placeholder de recherche sombre | blanc 40 % / blanc 10 % sur noir | 3,80 | blanc 70 % | 8,68 |
| « Étape n » de la fiche sombre | blanc 40 % / blanc 6 % | 3,81 | blanc 70 % | 9,56 |
| Mode discret | blanc 25 % / noir | 2,03 | `#767676` / noir | 4,62 |
| « SOS déclenché » (contrôle) | blanc 70 % / `sos-600` | 2,98 | blanc / `sos-700` | 6,47 |
| Carte « Contrôle en cours » de l'accueil, sous-titre | blanc 70 % / `sos-600` | 2,98 | blanc / `sos-700` | 6,47 |
| « Supprimer mon compte » sur fond de page | `sos-600` / `ink-50` | 4,50 (au seuil, sans marge) | `sos-700` | 6,03 |
| Anneau de focus (boutons, champs) | `brand-500` / blanc (non texte) | 2,54 | `brand-700` | 5,48 |
| Anneau de focus sur `ink-50` | `brand-500` / `ink-50` | 2,36 | `brand-700` | 5,11 |
| Bordure de champ | `ink-200` / blanc (non texte) | 1,46 | `ink-400` | 3,77 |
| Interrupteur éteint | `ink-200` / blanc (non texte) | 1,46 | `ink-400` | 3,77 |

**Paires retenues**

| Texte / fond | Ratio |
|---|---|
| `ink-900` / blanc ; / `ink-50` ; / `ink-100` | 18,72 ; 17,45 ; 15,79 |
| `ink-800` / blanc | 15,79 |
| `ink-700` / blanc ; / `ink-100` | 11,98 ; 10,10 |
| `ink-600` / blanc ; / `ink-50` ; / `ink-100` | 8,96 ; 8,35 ; 7,56 |
| `ink-500` / blanc ; / `ink-50` ; / `ink-100` ; / `brand-50` | 6,20 ; 5,77 ; 5,23 ; 5,88 |
| blanc / `ink-900` | 18,72 |
| blanc 70 % / `ink-900` | 9,43 |
| `brand-700` / blanc ; / `ink-50` ; / `brand-50` ; / `brand-100` | 5,48 ; 5,11 ; 5,21 ; 4,84 |
| blanc / `brand-700` | 5,48 |
| `brand-400` / noir ; / `ink-900` | 10,92 ; 9,74 |
| blanc / `sos-700` ; / `sos-600` | 6,47 ; 4,83 |
| `sos-700` / blanc ; / `sos-50` ; / `sos-100` | 6,47 ; 5,91 ; 5,30 |
| `sos-400` / noir ; sur pastille `sos-500` 15 % | 7,59 ; 6,76 |
| bouton `sos-700` / fond noir (non texte) | 3,25 |
| `amber-900` / `amber-50` ; `amber-800` / `amber-50` | 8,75 ; 6,84 |
| `amber-100` / `amber-400` 15 % sur noir | 14,97 |
| `amber-300` / noir | 14,56 |
| `sky-800` / `sky-50` | 7,09 |
| blanc 70 % / noir ; blanc 60 % / noir | 9,97 ; 7,37 |

Le titre « la loi est avec vous » en `brand-600` sur `ink-50` (3,51) passe en texte large, mais utiliser `brand-700` (5,11) pour le plein soleil. Les états désactivés (opacité 50 %) sont exemptés ; ils portent toujours un texte explicatif.

### 2.3 Typographie

Une seule pile système (déjà configurée), pour titres et texte. Graisses : 400, 600, 800.

| Niveau | Classes | Usage |
|---|---|---|
| Chiffre clé | `text-4xl font-extrabold tabular-nums` | Montant d'amende, compte à rebours SOS |
| H1 | `text-2xl font-extrabold leading-tight` (24 px) | Titre d'écran |
| H2 | `text-lg font-bold` (18 px) | Section, état SOS |
| Phrase à dire | `text-lg font-semibold leading-relaxed` | Citation |
| Corps | `text-base` (16 px) | Texte, champs |
| Secondaire | `text-sm` (14 px) | Aides, détails |
| Micro | `text-xs font-semibold` (12 px) | Menu, badges. Jamais pour une consigne |

### 2.4 Espacements, rayons, ombres

- Marge d'écran `px-4`. Entre blocs `space-y-4` ; entre sections `space-y-6`. Cartes `p-4` (mobile), `sm:p-6`.
- Cibles : **48 px minimum** pour les commandes principales (`min-h-12`), 44 px pour toutes les autres, 72 px pour le SOS. 8 px entre cibles.
- Rayons : champs et boutons `rounded-xl` ; cartes `rounded-2xl` ; feuilles et SOS `rounded-3xl` ; puces `rounded-full`.
- Ombres : `shadow-card` (cartes), `shadow-lift` (feuilles, barre de contrôle). Aucune ombre colorée.

### 2.5 Mouvement (CSS existant)

| Usage | Animation | Durée |
|---|---|---|
| Apparition d'un bloc ou message | `fade-up` | 250 ms |
| Feuille basse | `slide-up` | 300 ms |
| Appui | `active:scale-[.98]` | 150 ms |
| Capture en cours | `animate-pulse` sur le point seulement | continu |
| Maintien du SOS | barre de progression pilotée par le temps | 3 s |

À retirer : `pulse-ring` au repos (SOS et carte d'accueil), halo `blur-2xl` de l'accueil, `animate-ping`, `backdrop-blur` de l'en-tête, du menu et des modales (coûteux sur entrée de gamme), décalages d'apparition en cascade. Avec `prefers-reduced-motion`, les animations CSS sont coupées (`index.css`) ; la barre et le chiffre du SOS restent, car ils informent.

---

## 3. Composants

### 3.1 Modifications de l'existant

| Composant | Modification |
|---|---|
| `Button` | `brand` en `brand-700` ; `danger` en `sos-700` ; focus `ring-brand-700` (sur sombre `ring-brand-400 ring-offset-black`) ; `sm` passe de 36 à 44 px ; `md` à 48 px |
| `Input`, `Textarea`, `Select` | Bordure `ink-400`, placeholder `ink-500`, focus `border-brand-700` + anneau ; erreur `border-sos-700` + icône + texte lié par `aria-describedby` |
| `Toggle` | Éteint `bg-ink-400`, allumé `bg-brand-700` ; zone tactile 48 px |
| `Modal` | Focus placé à l'ouverture, retenu, rendu à la fermeture ; bouton fermer 44 px ; sans flou |
| `AuthorityPicker` | Puces `min-h-11` ; choix actif = fond inversé **et** icône coche ; utilisable avec les flèches (rôle `radiogroup`) |
| `SearchInput`, suggestions | Bouton effacer 44 px ; puces de suggestion 44 px |
| `ResultRow` | Contrastes sombres ; hauteur minimale 64 px |
| `InfractionDetail` | Contrastes ; « Copier la phrase » 44 px ; prop `compact` en contrôle : la phrase « Quoi dire » remonte juste sous les alertes (même texte, ordre seul). Avertissement « en cours de validation » inchangé et toujours visible |
| `Timeline` | Nouvel état `warning` (icône triangle `amber-700`, non coché) ; faits confirmés en `brand-700` ; texte d'état pour lecteur d'écran (« terminé », « en cours », « à venir », « attention ») |
| `SosButton` | Forme « barre » (3.2) ; `onBlur` annule l'appui ; textes sombres à 70 % |
| `MicTest` | Erreur détaillée et persistante (4.9) ; `aria-live` sur « Parlez… » et le résultat |
| `Layout` | Menu : `ink-600` / actif `ink-900` + pastille ; bannière hors ligne conservée ; `ActiveControlPill` remplacée par `ControlBar` |
| `Logo` | Forme et couleurs inchangées (modernisation limitée au contexte). Point médian `brand-700` dans le mot-symbole |

### 3.2 Nouveaux composants

**`SosDock`** (variante de `SosButton`) : barre fixe en bas de l'écran de contrôle, identique sur la recherche et la fiche. Une seule instance, pour que l'appui ne soit pas perdu au changement de vue. Elle est un élément du flex (en-tête / zone défilante / dock), pas une surimpression : elle ne masque rien.

```
[ (icône)  SOS · maintenir 3 secondes      ]   72 px, pleine largeur
```

| État | Rendu |
|---|---|
| Repos | Fond `sos-700`, texte blanc, « SOS · maintenir 3 secondes » |
| Appui | Chiffre 3, 2, 1, « Maintenez… », barre blanche de 8 px qui se remplit ; vibrations actuelles |
| Relâché avant 3 s | Retour au repos, aide « Maintenez 3 secondes pour envoyer » |
| Focus | Anneau `brand-400` décalé sur noir |
| Traitement | Désactivé, « Enregistrement du SOS… » |
| Erreur | Message persistant au-dessus : « Le SOS n'a pas été enregistré. Maintenez de nouveau. » |
| Hors ligne | Même commande, ligne en plus : « Hors ligne : le SOS partira au retour du réseau » |
| Après déclenchement | Remplacée par `SosState` en version barre |
| Clavier virtuel ouvert | 56 px, texte « SOS · 3 s » |

**`SosState`** : état réel du SOS (icône + titre + détail), en barre sur le contrôle et en carte sur le suivi, avec `role="status"`. Il remplace les toasts de succès.

| Condition | Titre | Détail |
|---|---|---|
| En file, envoi | SOS enregistré sur le téléphone | Envoi en cours… {n}/{total} segments |
| Hors ligne | En attente de réseau | Gardez l'application ouverte. L'envoi reprendra. |
| Confirmé par le serveur | SOS envoyé | Portée : {portée}. Recherche d'un avocat… |
| Aucun avocat | Aucun avocat alerté | Voir 4.5 |
| Pris en charge | Avocat : {nom} | {heure} |
| Clos | SOS clos | |

**Portée de l'alerte** (V2), affichée partout où elle est connue :
- ville renseignée : « avocats de {ville} » ;
- sinon : « tout le Cameroun (ville non renseignée) ».

**`ControlBar`** : indicateur de contrôle en cours sur toutes les pages hors `/vigilance` (US-10). Barre de 48 px pleine largeur, au-dessus du menu bas (sous l'en-tête sur grand écran), avec la place réservée dans le contenu pour ne rien couvrir.

| État | Fond | Texte |
|---|---|---|
| Enregistrement | `ink-900` | (micro) Contrôle en cours · 02:14 · Revenir |
| SOS actif | `sos-700` | (sirène) SOS · 02:14 · Revenir |
| SOS hors ligne | `sos-700` | (nuage barré) SOS en attente de réseau · Revenir |
| Pas de son | `amber-50`, texte `amber-900` | (micro barré) Aucun son capté · Revenir |
| Récupéré après rechargement | `amber-50`, texte `amber-900` | (triangle) Enregistrement interrompu · Voir |

**`PrepCard`** (accueil) : carte « À préparer » avec une ligne par élément manquant (numéro, micro), chacune ouvrant une feuille (`Modal`). Bouton « Plus tard ».

**`Sheet`** : c'est le `Modal` existant. Pas de nouveau composant.

---

## 4. Écrans conducteur

Maquettes à 360 x 640. La hauteur réellement visible est plus faible (barres du système et de Chrome, environ 560 px : à mesurer). Les actions principales doivent tenir dans 560 px.

### 4.1 Accueil

Objectif : démarrer en un appui ; sinon vérifier une infraction.
Hiérarchie : démarrer, préparer, rechercher. Les trois tuiles « Vérifier / Enregistrer / Alerter » sont retirées (elles répètent le contenu et repoussent la recherche).

```
+--------------------------------------+
| (bouclier) JASAM·ROUTE               |
+--------------------------------------+
| Contrôlé ? Restez calme,             |
| la loi est avec vous.                |
| +----------------------------------+ |
| | (micro)  Début de contrôle    -> | |
| |          Enregistre les 5        | |
| |          dernières minutes,      | |
| |          écran allumé            | |
| +----------------------------------+ |
| Sans SOS, aucun enregistrement ne    |
| quitte votre téléphone. Il est       |
| effacé à la fin du contrôle.         |
| +- À préparer ----------- Plus tard+ |
| | Votre numéro de rappel        >  | |
| | Tester le micro               >  | |
| +----------------------------------+ |
| Vérifier une infraction              |
| [ Motif : extincteur, stationnem…  ] |
+--------------------------------------+
| Accueil     Historique       Profil  |
+--------------------------------------+
```

- La bannière d'installation (« Installez l'app sur votre écran d'accueil : elle marche sans réseau. », « Installer » / « Comment ? ») n'apparaît que si `PrepCard` n'est pas affichée : une seule proposition à la fois.
- « Qui vous contrôle ? » reste sous la recherche, facultatif.

| État | Rendu |
|---|---|
| Démarrage | Carte : « Démarrage… », désactivée |
| Micro refusé, absent, occupé, navigateur non compatible | Alerte persistante sous la carte (textes en 4.9), jamais un toast seul. La carte reste « Début de contrôle » |
| Contrôle actif | Carte `sos-700` : « Contrôle en cours » / « Revenir à l'écran de contrôle » |
| Audio récupéré | La carte est remplacée par celle de 4.7 ; `PrepCard` masquée |
| Hors ligne | Bannière existante : « Hors ligne · la recherche fonctionne, les envois partiront au retour du réseau » ; tout le reste identique |

Stories : US-01, US-03, US-06, US-08, US-10.

### 4.2 Démarrage (`/vigilance` sans contrôle)

Version compatible avec le comportement actuel (un bouton). V3 : si démarrage automatique, cet écran ne s'afficherait plus qu'en cas d'échec ou de refus.

```
+--------------------------------------+
| <- Accueil                           |
|                                      |
| Début de contrôle                    |
| (ondes) L'app garde en permanence    |
|   les 5 dernières minutes d'audio.   |
| (cadenas) Ne verrouillez pas votre   |
|   téléphone : l'écran reste allumé.  |
| (coche) Sans SOS, l'audio est effacé |
|   à la fin.                          |
|                                      |
| Qui vous contrôle ? (facultatif)     |
| (Police) (Gendarmerie) (Municipale)  |
+--------------------------------------+
| [ (micro) Démarrer l'enregistrement ]|  fixe, 64 px
+--------------------------------------+
```

- L'« astuce » sur le numéro est retirée d'ici (la proposition est sur l'accueil).
- Bouton de démarrage : variante `danger` actuelle conservée (`sos-700`).
- Erreurs : au-dessus du bouton, mêmes textes qu'à l'accueil ; le bouton devient « Réessayer ».
- Hors ligne : identique.

Stories : US-01, US-08.

### 4.3 Contrôle en cours

Objectif : savoir que l'audio est capté, vérifier le motif, alerter.

```
+--------------------------------------+
| (•) REC 02:14      (discret) Terminer|  56 px
| Ne verrouillez pas le téléphone      |  toujours visible
+--------------------------------------+
| ====------  02:14 sur 05:00 · en     |
|             ligne                    |
| Vérifier le motif                    |
| [ Motif : extincteur, stationnem…  ] |  défile
| Qui vous contrôle ?                  |
| (Police) (Gendarmerie) (Municipale)  |
| (extincteur) (stationnement) (permis)|
+--------------------------------------+
| [ SOS · maintenir 3 secondes       ] |  SosDock 72 px
+--------------------------------------+
```

Le grand bouton rond est remplacé par la barre : même place sur la recherche et la fiche, sous le pouce.

Après le SOS :

```
+--------------------------------------+
| (•) SOS 03:02      (discret) Terminer|
| Ne verrouillez pas le téléphone      |
+--------------------------------------+
| (recherche et résultats)             |
+--------------------------------------+
| SOS envoyé · tout le Cameroun        |
| 4/6 segments envoyés      Suivre  >  |
+--------------------------------------+
```

L'en-tête affiche « SOS » et non plus « EN DIRECT » : rien n'est « en direct » hors ligne.

| État | Rendu |
|---|---|
| Interrompu | Bloc `warning`, `role="alert"` : « Enregistrement interrompu » / « Le micro a été coupé (appel, autre app). Il reprend automatiquement dès que l'écran est actif. » En-tête : « PAUSE » |
| Erreur d'enregistreur | En-tête « PAS DE SON » (ambre, sans point rouge). Bloc : « Aucun nouveau son n'est capté. Le SOS reste disponible avec l'audio déjà capté. » |
| Hors ligne | « hors ligne » sous la jauge ; SOS actif : « En attente de réseau » |
| Position | Sur `SosState` : « Position jointe » ou « Position non jointe : GPS refusé ou indisponible ». Ne retarde rien |
| Aucun avocat | Barre : « Aucun avocat alerté » + « Suivre » |
| SOS sans numéro | Rien à saisir ici ; la demande est sur le suivi (4.5) |
| Audio conservé après rechargement, puis repris | Ligne permanente sous l'en-tête : « Interrompu de 14:07 à 14:09 (rechargement) » |

**Mode discret** : fond noir, `#767676` 14 px : « 02:14 · toucher pour afficher ». Si le son n'est plus capté : « son interrompu · toucher pour afficher ». Le SOS est à un appui puis 3 s.

**Fin** (feuille) : « Terminer le contrôle ? » ; boutons « Continuer » / « Terminer ».
- sans SOS : « L'enregistrement sera effacé de votre téléphone. Rien n'a été envoyé. »
- avec SOS : « L'envoi en direct s'arrête. Ce qui a déjà été enregistré reste dans le dossier de l'avocat. »
- avec SOS et segments en attente : « L'enregistrement s'arrête. Les {n} segments en attente seront envoyés au retour du réseau. »

Stories : US-01, US-02, US-07, US-08, US-10.

### 4.4 Fiche ouverte pendant un contrôle

Objectif : lire la phrase à dire sans perdre l'enregistrement ni le SOS. La fiche remplace la zone défilante (ce n'est plus une surimpression) : en-tête et `SosDock` ne bougent pas. Le lien « Revenir au bouton SOS » disparaît.

```
+--------------------------------------+
| <- Retour              (•) REC 02:31 |
| Ne verrouillez pas le téléphone      |
+--------------------------------------+
| Défaut ou non-conformité de          |
| l'extincteur                         |
| (!) Référence et montant en cours de |
|     validation par un juriste. …     |
| Quoi dire                            |
| | « Chef, je reconnais l'infraction. |
| |   Rédigez le PV de 3 600 F CFA,   |
| |   je vais payer à la recette. »   |
| Amende forfaitaire maximale  …       |
+--------------------------------------+
| [ SOS · maintenir 3 secondes       ] |
+--------------------------------------+
```

- À l'ouverture, le focus va sur le titre ; « Retour » le rend au résultat choisi et conserve la recherche saisie.
- États : agent non compétent (alerte `danger` existante, au-dessus de la phrase) ; hors ligne : aucun changement ; après SOS : `SosState` en barre.
- V8 : si les fiches incomplètes étaient masquées, elles disparaîtraient des résultats ; aucun changement de mise en page.

La fiche hors contrôle (`/infraction/:slug`) garde sa structure ; contrastes et cibles seulement ; `ControlBar` si un contrôle tourne.

Stories : US-07, US-08.

### 4.5 Suivi SOS (`/sos/:id`)

Objectif : savoir si je peux compter sur un avocat, et me rendre joignable.
Hiérarchie : état réel, numéro manquant ou avocat, étapes, preuve.

```
+--------------------------------------+
| <- Historique                        |
| Suivi du SOS                (En cours)|
| +----------------------------------+ |
| | SOS envoyé à 14:05               | |
| | Portée : tout le Cameroun        | |
| | (ville non renseignée)           | |
| +----------------------------------+ |
| +- Ajoutez votre numéro -----------+ |
| | Pour que l'avocat vous rappelle. | |
| | Téléphone [ 6 99 00 00 00      ] | |
| | [ Ajouter ce numéro ]  Ignorer   | |
| +----------------------------------+ |
| (v) SOS envoyé                       |
| ( ) Avocats alertés                  |
| ( ) Un avocat a pris votre dossier   |
| ( ) L'avocat écoute l'audio          |
+--------------------------------------+
| [ Contrôle en cours · 03:10 Revenir ]|
| Accueil     Historique       Profil  |
+--------------------------------------+
```

**Aucun avocat joint** (V6, serveur ayant répondu zéro) : étape « Avocats alertés » en `warning`, non cochée, et bloc :

> **Aucun avocat n'a été alerté**
> Aucun avocat disponible au Cameroun pour le moment. N'attendez pas d'appel.
> Votre SOS reste ouvert : un avocat peut encore le prendre, sans garantie.

Aucun numéro de contact JASAMTECH n'est affiché. Si un avocat prend le dossier ensuite, le bloc disparaît.

**Numéro après le SOS** (US-05, acquis) : seulement si le dossier n'a pas de numéro et n'est pas clos. Facultatif, sans focus automatique ni fenêtre modale.

| État | Rendu |
|---|---|
| Invalide | « Numéro invalide. Exemple : 6 99 00 00 00 », saisie conservée |
| Envoi | Bouton en chargement ; le reste de l'écran reste actif |
| Hors ligne | « Numéro enregistré sur le téléphone. Il sera joint au retour du réseau. » |
| Confirmé | « Numéro ajouté au dossier : 6 99 00 00 00 » |
| Ignoré | Se réduit au lien « Ajouter mon numéro » |
| Sans compte | Identique |

Détail de « L'avocat écoute l'audio » :
- numéro confirmé au dossier : « Depuis 14:12 · il va vous appeler » ;
- sinon : « Depuis 14:12 · votre numéro n'est pas dans le dossier ».

Avocat assigné : carte existante « Votre avocat », « Appeler » (`brand-700`) et « WhatsApp », placée sous l'état.

| Autre état | Rendu |
|---|---|
| En attente de réseau | « SOS enregistré sur le téléphone » + « En attente de réseau » + « {n} segments audio prêts… Gardez l'app ouverte si possible. » ; « Réessayer maintenant » si en ligne ; la demande de numéro et la portée restent affichées |
| Envoi coupé | « {envoyés}/{total} segments envoyés · en attente de réseau » |
| Position | « Position jointe » / « Position non jointe » |
| Chargement | Squelettes existants, mais l'état local (file) s'affiche sans attendre le réseau |
| Erreur de chargement | État local conservé à l'écran + « Impossible de charger le SOS » |
| Audio interrompu par rechargement | « Enregistrement interrompu à 14:07 (rechargement). L'audio capté avant est conservé. » |
| Clos | Badge « Clos », pas de saisie de numéro |

Conservés : « Chaque segment est haché (SHA-256) et chaîné au précédent. », « Seuls vous et l'avocat assigné pouvez écouter cet enregistrement. », feuille « Clore le SOS ? ».

Stories : US-02, US-05, US-07, US-10.

### 4.6 Historique

```
+--------------------------------------+
| Historique                  (effacer)|
| Vos contrôles et vos dossiers SOS.   |
| +----------------------------------+ |
| |(sirène) SOS · 25 déc. 14:05    > | |
| | Police Nationale                 | |
| | [En attente d'avocat]            | |
| +----------------------------------+ |
| |(micro) Contrôle · 24 déc. 09:30  | |
| | Durée 04:12                      | |
| +----------------------------------+ |
+--------------------------------------+
| Accueil     Historique       Profil  |
+--------------------------------------+
```

- Le mot « SOS » ou « Contrôle » est écrit, pas seulement l'icône. Bouton effacer : 48 px, `aria-label="Effacer l'historique local"`.
- Badges : « En attente d'avocat », « Avocat assigné », « Clos » ; « Envoi en attente » seulement si des segments sont en file ; « État indisponible hors ligne » si l'état serveur est inconnu et la file vide.
- Contrôle interrompu : badge `warning` « Interrompu (rechargement) ».
- Vide : « Aucun contrôle pour l'instant » (texte actuel). Chargement : squelettes.
- Effacer pendant un contrôle : ne doit pas toucher à l'audio en cours (à garantir par le développement).

Stories : US-08, US-10.

### 4.7 Audio récupéré après rechargement (US-10)

Objectif : comprendre qu'il y a eu une coupure et ne rien perdre. Affiché sur `/vigilance` ; signalé sur l'accueil (carte) et ailleurs (`ControlBar`). Jamais un toast, jamais de reprise silencieuse.

```
+--------------------------------------+
| (!) INTERROMPU              Terminer |
+--------------------------------------+
| Enregistrement interrompu            |
| La page a été rechargée.             |
| Audio récupéré : 03:12, jusqu'à 14:07|
| Rien n'est capté depuis.             |
|                                      |
| [ (micro) Reprendre                ] |
|                                      |
| Terminer efface l'audio récupéré.    |
+--------------------------------------+
| [ SOS · maintenir 3 secondes       ] |
+--------------------------------------+
```

- « Reprendre » en un appui (pas de redémarrage automatique : voir 7).
- SOS disponible avec l'audio récupéré, sans devoir reprendre d'abord (à confirmer en architecture).
- La durée affichée est celle réellement récupérée ; le dernier morceau en cours peut manquer selon le mécanisme retenu.
- « Terminer » : confirmation « L'audio récupéré sera effacé de votre téléphone. Rien n'a été envoyé. »
- Avec SOS déjà déclenché : « Le direct s'est arrêté. L'audio capté avant est conservé et sera envoyé. », puis « Reprendre » ; pas de second SOS, `SosState` en bas.
- Récupération en cours : « Récupération de l'audio… » ; le SOS ne doit pas attendre plus que nécessaire.
- Échec : « L'audio n'a pas pu être récupéré. » + « Démarrer l'enregistrement ».
- Reprise refusée (micro) : texte 4.9, l'audio récupéré reste affiché et conservé.
- Protection : avertissement natif du navigateur depuis toutes les pages pendant un contrôle (son texte n'est pas personnalisable ; non garanti sur mobile). Aucune mise à jour proposée tant que l'audio est récupéré. Si l'écran d'erreur général s'affiche pendant un contrôle, il ne doit pas inviter à recharger sans dire que l'enregistrement sera interrompu.

### 4.8 Profil

Hiérarchie conducteur : Mes informations, Micro, Installation, Compte, lien avocat, suppression (US-09).

```
+--------------------------------------+
| Profil                               |
| Mes informations                     |
| Nom        [                       ] |
| Téléphone  [ 6 99 00 00 00         ] |
| Plaque     [                       ] |
| Ville      [ Tout le Cameroun    v ] |
|  Sans ville, le SOS alerte les       |
|  avocats disponibles de tout le pays.|
| [ consentement existant, inchangé ]  |
| [ Enregistrer ]                      |
| Micro            [ Tester le micro ] |
| Installer l'application   [Installer]|
| Compte      [Se connecter par e-mail]|
| Vous êtes avocat ? Rejoindre le réseau|
| Supprimer mon compte et mes données  |
+--------------------------------------+
```

- **Ville** : première option, sélectionnée par défaut : « Tout le Cameroun (ville non précisée) », valeur vide ; puis la liste `CITIES`. La ville d'un avocat reste obligatoire.
- « Espace avocat » : lien discret (44 px) qui ouvre la même candidature. La section complète (statut, Telegram) reste affichée pour un avocat ou un candidat. `#admin` inchangé.
- Sans réseau : « Conservé sur ce téléphone. Sera enregistré au retour du réseau. » La suppression du compte efface aussi ces valeurs.
- Serveur non configuré : les champs numéro et ville restent utilisables (conservation locale).
- Texte « Ces informations sont envoyées à l'avocat uniquement si vous déclenchez un SOS. » conservé.
- V1 : selon l'option, la case de consentement pourrait se déplacer ou être complétée par une information au premier usage. Aucun texte n'est rédigé ici.

Stories : US-03, US-09.

### 4.9 Proposition numéro / ville, et préparation micro / GPS

Jamais pendant un contrôle ni un SOS. Si un contrôle démarre, la feuille se ferme.

```
+--------------------------------------+
| (accueil assombri)                   |
+--------------------------------------+
| Votre numéro de rappel           [X] |
| Pour que l'avocat vous rappelle      |
| Téléphone [ 6 99 00 00 00          ] |
| Ville (facultatif)                   |
| [ Tout le Cameroun (non précisée) v ]|
| [ emplacement réservé, selon V1 ]    |
| [ Enregistrer sur ce téléphone     ] |
|            Plus tard                 |
+--------------------------------------+
```

- Aide : « Conservé sur ce téléphone. Envoyé à l'avocat seulement si vous déclenchez un SOS. »
- Erreur : « Numéro invalide. Exemple : 6 99 00 00 00 », saisie conservée. Succès : « Numéro enregistré ». Hors ligne et sans compte : identique.
- Ville « Douala » héritée et non confirmée : l'accueil propose une ligne « Confirmez votre ville » qui ouvre cette même feuille. Jamais pendant un contrôle ni un SOS.
- « Plus tard » masque la ligne ; le champ reste dans le profil.

```
+--------------------------------------+
| Tester le micro                  [X] |
| Autorisez le micro maintenant, pas   |
| devant l'agent.                      |
| [ (micro) Tester le micro          ] |
| ||||||||||   Parlez…                 |
| Micro autorisé. Écoutez le résultat :|
| [ lecteur audio ]                    |
|            Plus tard                 |
+--------------------------------------+
```

Messages micro (persistants, avec « Réessayer ») :

| Cas | Texte |
|---|---|
| Refusé | « Micro refusé : aucun contrôle ne peut être enregistré. Autorisez le micro dans les réglages du navigateur pour ce site, puis réessayez. » |
| Absent | « Aucun micro détecté sur cet appareil. » |
| Occupé | « Le micro est déjà utilisé par une autre application. » |
| Non compatible | « Ce navigateur ne permet pas d'enregistrer. Utilisez Chrome (Android) ou Safari (iPhone, iOS 16.4+). » |

Les marches à suivre détaillées (Android, iPhone) sont à rédiger après vérification sur appareils. `humanError` n'a pas d'entrée pour `NotSupportedError` : en ajouter une.

**GPS (V5 ouvert)** : version actuelle = la position est demandée au moment du SOS, rien à la préparation. Si V5 retient la préparation : ajouter une ligne « Autoriser la position » et un bloc « Tester la position » (résultats : « Position autorisée » / « Position refusée : le SOS partira sans votre position »), sans afficher, conserver ni envoyer de coordonnées.

La préparation est aussi proposée en bas du guide d'installation (`/installer`) et reste accessible depuis le profil.

Stories : US-03, US-06.

---

## 5. Responsive et accessibilité

### 5.1 Responsive (mobile d'abord)

| Largeur | Comportement |
|---|---|
| 320 à 639 px | Une colonne. Menu bas. Feuilles basses. Aucun défilement horizontal à 320 px |
| `sm` 640 px | Marges plus larges, champs sur deux colonnes, modales centrées |
| `md` 768 px | Navigation en haut, plus de menu bas, `ControlBar` sous l'en-tête |
| `lg` 1024 px | Accueil sur deux colonnes (existant) |

- Contrôle : colonne centrée `max-w-xl` à toutes les tailles ; dock de même largeur.
- **Clavier ouvert** : ajouter `interactive-widget=resizes-content` à la balise viewport (Chrome Android) ; sur Safari iOS, suivre `window.visualViewport`. Le dock reste au-dessus du clavier, en 56 px ; la ligne « Ne verrouillez pas » peut défiler pendant la saisie seulement.
- Paysage ou hauteur inférieure à 480 px : dock 56 px.
- Conserver les zones sûres (`env(safe-area-inset-*)`) et `min-h-dvh`.
- Texte agrandi à 200 % : les boutons grandissent (`min-h`, pas de hauteur fixe), rien n'est tronqué.

### 5.2 Accessibilité WCAG AA

- **Clavier** : ordre visuel = ordre de tabulation. SOS : maintenir Espace ou Entrée 3 s ; relâcher ou perdre le focus annule. Échap ferme les feuilles.
- **Focus** : anneau de 2 px, `brand-700` sur clair, `brand-400` sur sombre. Retenu et rendu par les feuilles.
- **Lecteur d'écran** : SOS nommé « SOS : maintenir appuyé 3 secondes pour alerter un avocat ». Changements d'état annoncés par une région `role="status"` (enregistrement démarré, SOS enregistré, envoyé, aucun avocat) ; `role="alert"` pour interruption, absence de son et échec du SOS. Le chronomètre et le compteur de segments ne sont pas annoncés à chaque mise à jour.
- **Mouvement réduit** : voir 2.5.
- **Couleur** : chaque état a une icône et un mot.
- Titre de page et un seul `h1` par écran.

---

## 6. Mise en œuvre (frontend-developer)

| Ordre | Lot | Stories | Fichiers |
|---|---|---|---|
| 1 | Protection et indicateur : avertissement global, `ControlBar`, écran « audio récupéré » (après le choix du mécanisme à l'étape 4) | US-10 | `App.tsx`, `Layout.tsx`, `routes/Vigilance.tsx`, `sos/vigilance.ts`, `audio/*`, `ErrorBoundary.tsx` |
| 2 | États vrais du SOS, portée, aucun avocat, erreurs d'enregistreur | US-02 | `Vigilance.tsx`, `SosStatus.tsx`, `Timeline.tsx`, nouveau `components/SosState.tsx`, `lib/errors.ts` |
| 3 | `SosDock` et fiche sans surimpression | US-07 | `SosButton.tsx`, `Vigilance.tsx`, `InfractionDetail.tsx`, `index.html` |
| 4 | Numéro et ville (dont « tout le Cameroun »), ajout après SOS | US-03, US-05 | `Home.tsx`, `Profile.tsx`, nouveau `components/PrepCard.tsx`, `SosStatus.tsx`, `sos/vigilance.ts` (retirer `\|\| "Douala"`) |
| 5 | Préparation micro | US-06 | `MicTest.tsx`, `PrepCard.tsx`, `InstallGuide.tsx` |
| 6 | Contrastes, cibles, focus, allègement | US-08 | `ui.tsx`, `Layout.tsx`, `Search.tsx`, `Home.tsx`, `History.tsx`, `Logo.tsx`, `Infraction.tsx`, `UpdatePrompt.tsx` |
| 7 | Ordre du profil | US-09 | `Profile.tsx` |

- Les contrastes et cibles de `ui.tsx` (lot 6) sont indépendants et peuvent être faits en premier sans risque.
- US-04 (tests) accompagne les lots 1 à 4.
- `ui.tsx` est partagé avec les espaces avocat et admin : les vérifier visuellement après le lot 6.
- Pour l'architecte : confirmation serveur du SOS, état de la position (aujourd'hui silencieux), ville vide dans la file, les règles, la notification et le tableau avocat (aujourd'hui filtré par ville), conservation locale du numéro et de l'audio, ajout du numéro après SOS.

---

## 7. À valider et suggestions

### Décisions de l'utilisateur (2026-12-25)

- Point 2 : ville renseignée = cette ville d'abord, puis tout le Cameroun si aucun avocat n'y est disponible. Le suivi affiche la portée réelle.
- Point 3 : demander au conducteur de confirmer « Douala » si elle est déjà enregistrée, hors contrôle et sans bloquer le SOS.
- Points 4 et 5 : acceptés.
- Point 6 : reprise en un appui, jamais automatique. La durée de conservation reste ouverte.

### À valider

1. Identité : hypothèse en tête de document (palette, logo, français, pas de référence).
2. V2, interprétation : avec une ville renseignée, l'alerte reste limitée à cette ville. Si zéro avocat dans la ville, rien n'est élargi au pays : est-ce voulu ?
3. Profils existants : le formulaire préremplit aujourd'hui « Douala », donc cette valeur a pu être enregistrée sans choix. La conserver ou la vider ?
4. Remplacer le grand bouton rond par la barre SOS fixe.
5. Accueil : retrait des trois tuiles ; une seule proposition à la fois (préparation avant installation).
6. Après rechargement : reprise en un appui (proposé) ou automatique ; durée de conservation de l'audio récupéré si le conducteur ne tranche pas.
7. Mode discret en `#767676` (conforme AA, un peu plus visible qu'aujourd'hui) : à essayer de nuit.
8. Fiche en contrôle : la phrase « Quoi dire » placée avant le détail de la loi.
9. Toujours ouverts, non décidés ici : V1, V3, V5, V7, V8, V9.

### Suggestions (non demandées)

- Faire que le bouton retour d'Android ferme la fiche au lieu de quitter l'écran de contrôle.
- Un réglage « contraste renforcé plein soleil ».
- Mettre à jour les icônes et l'écran de lancement si une refonte du logo est un jour demandée.

### Non vérifié

- Aucune exécution de l'application : les maquettes et hauteurs n'ont pas été testées sur appareil.
- Appui long avec TalkBack et VoiceOver ; appui involontaire de la paume sur la barre basse.
- Comportement du clavier virtuel et de l'avertissement de rechargement sur Android et iOS.
- Lisibilité en plein soleil (les ratios WCAG ne la garantissent pas).
