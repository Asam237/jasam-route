# Spécifications fonctionnelles : amélioration de JASAM-ROUTE

> Depuis le 2026-12-28, Firebase est remplacé par Cloudflare et la connexion par e-mail par un code Telegram (ADR-009 de `docs/architecture.md`). Les user stories restent valables ; les mentions de Firebase sont historiques.

Statut : brouillon à valider. Date : 2026-12-25. Source : `docs/brief.md`, `apps.md`, lecture du code.

## 0. Hypothèses provisoires (NON validées par l'utilisateur)

| Réf. | Hypothèse |
|---|---|
| H1 | Priorité 1 : simplifier le parcours conducteur. Priorité 2 : moderniser l'apparence. Les tests du parcours critique accompagnent les deux. |
| H2 | Public principal : le conducteur. |
| H3 | Projet avant pilote, sans date limite connue. |
| H4 | Contenu juridique intouché : ni fiche ni référence ajoutée ou modifiée. |
| H5 | Couleurs et logo conservés et modernisés. Français uniquement. |
| H6 | Stack React + Vite + Firebase + Cloudflare Pages conservée, budget 0 F CFA, aucune fonction V2. |

Si une hypothèse est infirmée, les priorités de ce document sont à revoir.

**Règle qui prime sur toutes les stories : un SOS n'est jamais bloqué ni retardé par une étape ajoutée** (saisie, consentement, autorisation, installation, connexion). L'appui long de 3 secondes reste la seule condition côté conducteur.

---

## 1. Constats vérifiés

Constats issus de la lecture du code. Aucune exécution de l'application ni des tests.

### 1.1 Réponses aux trois questions ouvertes

**Un SOS peut-il partir sans numéro de rappel ? Oui.**
- Aucun contrôle du numéro avant l'envoi (`src/sos/vigilance.ts:109-136`).
- Le document part avec `driverTelephone: ""` (`src/sos/uploader.ts:45`), ce que les règles acceptent (`firestore.rules:90`).
- Après la création, le conducteur ne peut plus ajouter son numéro au dossier : les règles limitent ses mises à jour au GPS, à la fin du direct et à la clôture (`firestore.rules:94-96`).
- L'avocat voit « Numéro non renseigné » (`src/routes/lawyer/Case.tsx:174`), alors que le conducteur peut lire « il va vous appeler » (`src/routes/SosStatus.tsx:129`).

**Où le consentement est-il demandé ?**
- Uniquement dans le formulaire « Mes informations » du profil (`src/routes/Profile.tsx:92-100`, contrôle ligne 54). Le texte ne parle que de « ces informations », pas de l'audio ni du GPS.
- Si le profil n'est jamais rempli, aucun consentement n'est demandé ni enregistré. Le SOS part quand même, avec audio et position, sous un compte anonyme.
- Ce compte anonyme est créé dès le début d'un contrôle en ligne, avant tout SOS (`src/sos/vigilance.ts:62-67` et `86`, `src/lib/session.ts:52-58`).
- Le consentement n'est vérifié que côté client : les règles ne l'exigent pas (`firestore.rules:18-31`, `75-91`).

**Les deux chemins de démarrage diffèrent-ils vraiment ? Seulement par l'écran préalable.**
- Les deux appellent la même fonction `startVigilance(authority)` (`src/routes/Home.tsx:73`, `src/routes/Vigilance.tsx:46`).
- Depuis l'accueil : un seul appui, puis l'écran de contrôle (`Home.tsx:65-81`).
- Par accès direct à `/vigilance` (raccourci de l'icône, `vite.config.ts:33-35`) : un écran intermédiaire avec les consignes, puis un second bouton (`Vigilance.tsx:35-103`, `142-148`).

### 1.2 Corrections au brief

| Brief | Ce que le code montre |
|---|---|
| §3.2 point 1 : « comportements différents » | Même enregistrement. Seul l'accès direct ajoute un écran ; le bouton de l'accueil n'en ajoute aucun. |
| §3.2 point 2 : sélecteur d'autorité « sur l'accueil, l'écran de démarrage et la recherche » | Sur l'accueil, il n'y en a qu'un, celui de la recherche (`Home.tsx:153`, `src/components/Search.tsx:183-186`). Il figure aussi sur l'écran de démarrage, la recherche en contrôle et la fiche (`src/routes/Infraction.tsx:46-49`). Il ne bloque jamais le démarrage. |
| §3.2 point 3 : numéro suggéré « sur l'écran de démarrage » | Seulement sur l'écran d'accès direct (`Vigilance.tsx:83-91`). Le chemin principal, depuis l'accueil, ne le suggère jamais. |
| §3.2 point 4 : consentement lié au profil | Confirmé, avec les compléments du §1.1. |
| §3.2 point 7 : micro « à vérifier » | Confirmé : le test existe seulement dans le profil (`Profile.tsx:360-362`). Le guide d'installation ne le propose pas (`src/routes/InstallGuide.tsx:17-56`). |

### 1.3 Autres constats utiles (absents du brief)

| Réf. | Constat | Source |
|---|---|---|
| C1 | En ligne, « SOS envoyé. Un avocat va être alerté. » s'affiche après la mise en file locale, sans confirmation du serveur. | `Vigilance.tsx:155-158`, `vigilance.ts:150-153` |
| C2 | « Avocats alertés » est coché même quand zéro avocat a été joint. | `SosStatus.tsx:113-120`, `functions/src/index.ts:69-81` |
| C3 | Sans ville au profil, le SOS est envoyé aux avocats de Douala, quelle que soit la position. | `vigilance.ts:130` |
| C4 | La position n'est demandée qu'au moment du SOS : la demande d'autorisation GPS peut donc apparaître devant l'agent. Un refus est silencieux pour le conducteur. | `vigilance.ts:94-106` |
| C5 | Si l'enregistreur passe en état « erreur », l'écran n'affiche aucun message ; seul le point change de couleur. | `src/audio/recorder.ts:128-132`, `Vigilance.tsx:198-226` |
| C6 | La fiche ouverte pendant un contrôle n'a pas de bouton SOS : il faut revenir en arrière. Le bouton SOS de l'écran principal n'est pas fixe. | `Vigilance.tsx:254-307` |
| C7 | La protection contre le rechargement n'existe que sur l'écran de contrôle. L'audio en mémoire serait perdu en cas de rechargement depuis une autre page. | `Vigilance.tsx:121-129`, `recorder.ts:44` |
| C8 | Tout avocat peut lire les documents SOS ouverts (nom, téléphone, plaque, position), pas seulement ceux qui lui sont assignés comme l'indique `apps.md` §10. L'audio reste réservé à l'avocat assigné. | `firestore.rules:76-80`, `119` |
| C9 | L'enregistrement du profil passe uniquement par Firebase ; un premier enregistrement sans réseau ne peut probablement pas créer le compte anonyme (à tester). | `src/lib/db.ts:34-45`, `session.ts:52-58` |

---

## 2. User stories

### Vue d'ensemble

| Réf. | Story | Priorité |
|---|---|---|
| US-01 | Démarrer un contrôle en un geste | Must |
| US-02 | Savoir exactement où en est mon SOS | Must |
| US-03 | Renseigner à l'avance mon numéro et ma ville | Must |
| US-04 | Non-régression automatisée du parcours critique | Must |
| US-05 | Ajouter mon numéro après un SOS | Should (accepté) |
| US-06 | Autoriser micro et GPS avant le premier contrôle | Should |
| US-07 | Atteindre le SOS à tout moment du contrôle | Should |
| US-08 | Des écrans conducteur modernisés et lisibles | Should |
| US-09 | Un profil centré sur le conducteur | Could |
| US-10 | Ne pas perdre l'audio si la page est rechargée | Must (demandé par l'utilisateur) |

---

### US-01 : démarrer un contrôle en un geste (Must)

En tant que conducteur, je veux lancer l'enregistrement en un seul appui, quel que soit mon point d'entrée, afin de ne pas perdre de temps devant l'agent.

Critères d'acceptation :
1. Depuis l'accueil, un seul appui démarre l'enregistrement et affiche l'écran de contrôle (comportement actuel conservé).
2. Depuis le raccourci ou `/vigilance`, un seul appui sur un bouton visible sans défilement (écran 360 x 640) démarre l'enregistrement. Le démarrage automatique dépend de V3.
3. Les deux chemins donnent le même résultat : mêmes messages d'erreur, même vibration, même écran final.
4. La consigne « Ne verrouillez pas votre téléphone » est lisible sur l'écran de contrôle, quel que soit le chemin.
5. Le choix de l'autorité reste facultatif, modifiable pendant le contrôle, et n'ajoute aucune étape.
6. Hors ligne, après une première visite en ligne : le démarrage fonctionne de la même façon.
7. Micro refusé : message expliquant comment l'autoriser, nouvel essai possible, aucun contrôle affiché comme actif.
8. Micro absent ou occupé, ou navigateur non compatible : message distinct et compréhensible.
9. Aucun profil, compte, consentement ou installation n'est exigé pour démarrer.

### US-02 : savoir exactement où en est mon SOS (Must)

En tant que conducteur, je veux voir l'état réel de mon SOS afin de savoir si je peux compter sur un avocat.

Critères d'acceptation :
1. Juste après l'appui de 3 s, l'écran confirme que le SOS est enregistré sur le téléphone et en cours d'envoi.
2. « SOS envoyé » n'apparaît qu'après confirmation du serveur.
3. Hors ligne : « En attente de réseau », puis envoi automatique au retour du réseau tant que l'application est ouverte, ou à sa réouverture.
4. Réseau perdu en cours d'envoi : le nombre de segments envoyés et restants reste affiché, l'envoi reprend sans doublon ni segment perdu.
5. Zéro avocat joint : l'étape n'est pas cochée comme réussie et un message dit qu'aucun avocat n'a été alerté (suite à donner : V6).
6. « Il va vous appeler » n'apparaît que si un numéro figure dans le dossier.
7. GPS refusé ou indisponible : le SOS part sans attendre, et le conducteur est informé que sa position n'a pas été jointe.
8. SOS anonyme (sans compte ni profil) : mêmes états et même suivi.
9. Enregistreur en erreur ou interrompu : un message visible le dit ; l'écran n'indique pas « enregistrement » si rien n'est capté.
10. Aucun de ces messages ne demande une action obligatoire ni ne masque le suivi.

### US-03 : renseigner à l'avance mon numéro et ma ville (Must)

En tant que conducteur, je veux qu'on me propose mon numéro de rappel et ma ville avant tout contrôle afin qu'un avocat de ma ville puisse me rappeler.

Critères d'acceptation :
1. Si le numéro manque, l'accueil le propose ; la proposition peut être ignorée et ne bloque ni le contrôle ni le SOS.
2. Seuls le numéro et la ville sont demandés à cet endroit. Nom et plaque restent dans le profil.
3. La proposition n'apparaît jamais pendant un contrôle ni pendant un SOS.
4. Le numéro est validé comme aujourd'hui ; une erreur de saisie est expliquée sans effacer la saisie.
5. Sans compte et sans réseau : la saisie est conservée sur le téléphone et utilisée par le prochain SOS, y compris après fermeture de l'application.
6. L'envoi du numéro au serveur et le recueil du consentement suivent la décision V1. Quelle que soit la décision, le SOS reste possible.
7. La suppression du compte efface aussi les valeurs conservées sur le téléphone.
8. En l'absence de ville, le SOS alerte les avocats disponibles de tout le Cameroun (V2) ; aucune ville n'est attribuée par défaut au conducteur.

### US-04 : non-régression automatisée du parcours critique (Must)

En tant qu'équipe de développement, je veux des tests automatisés de l'enregistrement et du SOS afin de simplifier l'interface sans casser la preuve.

Critères d'acceptation :
1. Les tests couvrent : démarrage, maintien des 10 derniers segments, fin sans SOS (audio effacé, rien d'envoyé), SOS en ligne, SOS hors ligne puis retour du réseau, coupure pendant l'envoi puis reprise.
2. Ils couvrent : SOS sans profil, GPS refusé, micro refusé, relâchement avant 3 s (aucun SOS).
3. Après reprise, la chaîne de hash est continue et aucun segment n'est en double.
4. Les règles Firestore modifiées par ces stories ont des tests sur émulateur (accès autorisé et refusé).
5. Les tests existants passent toujours.
6. Un essai manuel est consigné dans `docs/rapport-qa.md` sur au moins un Android d'entrée de gamme en réseau 3G ou bridé, et sur un iPhone.

### US-05 : ajouter mon numéro après un SOS (Should, V4 accepté)

En tant que conducteur qui a déclenché un SOS sans numéro, je veux pouvoir l'ajouter ensuite afin que l'avocat puisse me rappeler.

Critères d'acceptation :
1. La demande apparaît sur le suivi du SOS, après le déclenchement, seulement si le dossier n'a pas de numéro et n'est pas clos.
2. Elle n'interrompt ni l'enregistrement ni l'envoi, et peut être ignorée.
3. Une fois enregistré, le numéro apparaît dans le dossier de l'avocat.
4. Hors ligne : le numéro est mis en attente et joint au SOS au retour du réseau.
5. Sans compte : la saisie fonctionne avec le compte anonyme.
6. Seul le conducteur du SOS peut ajouter ce numéro.

### US-06 : autoriser micro et GPS avant le premier contrôle (Should ; volet GPS selon V5)

En tant que conducteur, je veux vérifier mon micro et ma position à l'avance afin de ne pas découvrir une demande d'autorisation devant l'agent.

Critères d'acceptation :
1. L'accueil propose la préparation tant qu'elle n'est pas faite ; le guide d'installation la propose aussi. Elle reste accessible depuis le profil.
2. Le test du micro existant est réutilisé, avec écoute du résultat.
3. La préparation est facultative, peut être ignorée et ne conditionne ni le contrôle ni le SOS.
4. Micro ou GPS refusé : explication de la conséquence et de la marche à suivre dans les réglages.
5. Hors ligne : le test du micro fonctionne.
6. Le test de position n'envoie et ne conserve aucune coordonnée.

### US-07 : atteindre le SOS à tout moment du contrôle (Should)

En tant que conducteur, je veux garder le SOS à portée pendant que je consulte une infraction afin d'alerter sans chercher le bouton.

Critères d'acceptation :
1. Pendant un contrôle sans SOS, une commande SOS est visible sans défilement sur l'écran de contrôle et sur la fiche ouverte.
2. Elle exige toujours un appui long de 3 s, avec le même retour visuel et la même vibration.
3. Elle ne masque ni les résultats de recherche ni la phrase à dire sur un écran 360 x 640, clavier ouvert compris.
4. Elle est utilisable au clavier et annoncée par un lecteur d'écran.
5. Après déclenchement, l'état du SOS remplace la commande.

### US-08 : des écrans conducteur modernisés et lisibles (Should)

En tant que conducteur, je veux des écrans clairs et soignés afin de les lire au soleil et de les utiliser d'une main.

Périmètre : accueil, écran de démarrage, contrôle, fiche, suivi SOS, historique. La direction visuelle est définie à l'étape 3.

Critères d'acceptation :
1. Couleurs de marque et logo reconnaissables (H5) ; des nuances plus foncées de la même palette sont permises pour le contraste.
2. Contrastes WCAG AA vérifiés. À corriger en priorité : textes blancs à 30 ou 40 % sur noir (`Vigilance.tsx:262`, `273`), libellés du menu en `ink-400` (`src/components/Layout.tsx:117`), texte blanc sur `brand-600`.
3. L'écran en mode discret reste volontairement peu lumineux.
4. Les commandes principales font au moins 48 x 48 px.
5. Aucun texte ni fiche juridique n'est modifié ; les avertissements « en cours de validation » restent visibles.
6. Aucune police, image lourde ou dépendance ajoutée sans justification écrite.

### US-09 : un profil centré sur le conducteur (Could)

En tant que conducteur, je veux voir d'abord ce qui me concerne afin de remplir mon profil sans me perdre.

Critères d'acceptation :
1. Ordre pour un conducteur : mes informations, micro, installation, compte.
2. « Espace avocat » devient un lien discret en bas de page, qui mène à la même candidature.
3. Un avocat ou un candidat avocat retrouve son statut et la liaison Telegram comme aujourd'hui.
4. La suppression du compte reste accessible et l'accès admin par `#admin` inchangé.

### US-10 : ne pas perdre l'audio si la page est rechargée (Must)

En tant que conducteur, je veux que l'enregistrement en cours soit protégé sur toutes les pages afin de ne pas perdre ma preuve. Corrige C7.

Critères d'acceptation :
1. Pendant un contrôle, un rechargement ou une fermeture depuis n'importe quelle page déclenche l'avertissement du navigateur, quand celui-ci le permet.
2. Si la page est rechargée malgré tout, l'audio déjà capté est récupérable au retour ; le mécanisme de conservation locale est défini à l'étape 4.
3. Fin de contrôle sans SOS : tout audio conservé est effacé et rien n'est envoyé.
4. La chaîne de hash reste vérifiable et l'interruption n'est pas masquée.
5. Le démarrage et le SOS ne sont pas ralentis.

---

## 3. Exigences non fonctionnelles

### 3.1 Hors ligne
- Après une première visite en ligne : accueil, recherche, fiche, démarrage, enregistrement, mise en file d'un SOS, historique local et test du micro fonctionnent sans réseau.
- Aucun écran du parcours conducteur n'attend une réponse réseau pour s'afficher ou démarrer.
- Un segment n'est supprimé du téléphone qu'après confirmation de l'envoi.

### 3.2 Performance (Android d'entrée de gamme, 3G)
Cibles proposées, à valider (V9), à mesurer avant et après sur le même appareil :
- Accueil utilisable en moins de 5 s à la première visite en 3G, moins de 2 s ensuite.
- Enregistrement actif en moins de 2 s après l'appui, autorisation déjà accordée.
- Poids de l'accueil non augmenté de plus de 10 % (le `README.md` annonce environ 95 Ko gzip, non mesuré ici).
- Firebase et Leaflet restent chargés à la demande.

### 3.3 Accessibilité
- WCAG AA : contrastes, navigation clavier, focus visible, rôles et libellés ARIA.
- Les changements d'état du SOS et de l'enregistrement sont annoncés aux lecteurs d'écran.
- L'information ne repose pas sur la couleur seule.
- Les fenêtres superposées (confirmation, fiche en contrôle) gardent le focus puis le rendent à la fermeture.
- `prefers-reduced-motion` reste respecté.

### 3.4 Non-régression de l'enregistrement et du SOS
Comportements actuels à conserver :
- Boucle de 10 segments de 30 s ; écran maintenu allumé quand le navigateur le permet ; reprise après interruption.
- Fin sans SOS : audio effacé, rien envoyé.
- SOS : appui long de 3 s, possible sans compte, identifiant créé sur le téléphone, file persistante, reprises sans doublon, envoi en direct ensuite.
- Segments hachés et chaînés, horodatés par le serveur, ni modifiables ni supprimables.
- Message Telegram sans nom ni téléphone.
- Aucune mise à jour de l'application proposée pendant un contrôle.

---

## 4. Hors périmètre (Won't)

- Ajout, modification ou validation de fiches et de références légales.
- Fonctions V2 : Mobile Money, OTP SMS, OCR, transcription, anglais, application native.
- Migration de stack ou changement d'hébergement.
- Refonte de l'identité (couleurs, logo).
- Évolutions des espaces avocat et admin, hors effet direct de US-02 et US-05.
- Modèle économique.

---

## 5. À valider

### V1. Consentement (loi n° 2024/017) : à soumettre à un juriste
| Option | Conséquence |
|---|---|
| A. Statu quo : consentement au profil seulement | Aucun travail. Un SOS anonyme transmet audio et position sans consentement enregistré. |
| B. Information courte, non bloquante, au premier usage ; consentement au profil | Aucune friction. Informer n'est pas recueillir un accord : suffisance juridique à confirmer. |
| C. Consentement explicite proposé au premier usage, hors contrôle, ignorable | Trace pour ceux qui acceptent. Reste à décider le traitement d'un SOS sans accord ; il ne doit pas être bloqué. |
| D. Consentement demandé après le déclenchement, sur le suivi | Rien avant le SOS. Les données sont alors déjà transmises. |

À soumettre avec la question : le texte actuel ne couvre ni l'audio ni le GPS ; le compte anonyme est créé avant tout SOS ; les avocats peuvent lire les données des SOS ouverts (C8, à traiter aussi à l'étape 6).

### V2. Ville d'un SOS sans profil
**Décidé par l'utilisateur (2026-12-25) : « pas la ville mais tout le Cameroun ».** Interprétation retenue : sans ville connue, le SOS alerte les avocats disponibles de tout le Cameroun, et non ceux de Douala. Avec une ville renseignée, l'alerte va d'abord aux avocats disponibles de cette ville, puis à ceux de tout le Cameroun si aucun n'y est disponible (confirmé le 2026-12-25). Un profil déjà enregistré à « Douala » doit être confirmé par le conducteur, hors contrôle et sans bloquer le SOS. Les options ci-dessous sont conservées pour mémoire.

| Option | Conséquence |
|---|---|
| Garder Douala par défaut | Simple, cohérent avec un pilote à Douala. Hors Douala, les mauvais avocats sont alertés. |
| Douala par défaut, affichée et modifiable à l'avance (US-03) | Erreur visible ; elle subsiste si le conducteur ignore la proposition. |
| Déduire la ville de la position | Plus juste, mais développement supplémentaire et dépendance au GPS ; le SOS ne devrait pas l'attendre. |

### V3. Raccourci « Début de contrôle »
| Option | Conséquence |
|---|---|
| Garder un écran avec un seul bouton | Aucun enregistrement involontaire ; un appui de plus. |
| Démarrer l'enregistrement à l'ouverture | Plus rapide ; risque d'enregistrement non voulu (enjeu légal) et blocage possible par certains navigateurs, à tester. |

### V4. Ajouter le numéro après un SOS (US-05)
**Décidé par l'utilisateur (2026-12-25) : oui, autoriser l'ajout tant que le SOS n'est pas clos.**

| Option | Conséquence |
|---|---|
| Autoriser l'ajout tant que le SOS n'est pas clos | L'avocat peut rappeler. Modification des règles Firestore. |
| Ne pas l'autoriser | Aucun changement serveur. Sans numéro, seul le conducteur peut appeler, et seulement après prise en charge. |

### V5. Autorisation GPS à l'avance (volet de US-06)
| Option | Conséquence |
|---|---|
| Proposer avec le micro | Pas de demande GPS devant l'agent ; une autorisation de plus à la préparation. |
| Garder la demande au SOS | Moins de préparation ; position souvent absente ou tardive au premier SOS. |

### V6. Aucun avocat joignable
**Décidé par l'utilisateur (2026-12-25) : message informatif clair.** Aucun numéro JASAMTECH n'a été fourni : ne pas en afficher.

| Option | Conséquence |
|---|---|
| Message informatif seul | Honnête, sans coût. Le conducteur reste sans recours dans l'application. |
| Message avec un numéro de contact JASAMTECH | Recours humain ; exige une personne joignable et engage l'éditeur. |
| Ne pas lancer le pilote sans permanence d'avocats | Réduit le cas sans l'éliminer ; organisation à prévoir. |

### V7. Légalité de l'enregistrement d'un agent (`apps.md` §14)
Avis d'avocat avant le pilote. Options : pilote après avis favorable (délai possible) ; pilote sans avis (risque pour les conducteurs et l'éditeur).

### V8. Fiches non validées avant le pilote
Les fiches sont toutes à `valide: false` et deux portent « XXX/2023 ».
| Option | Conséquence |
|---|---|
| Faire valider par un juriste avant le pilote | Contenu fiable ; dépend d'un tiers. |
| Pilote avec les avertissements actuels | Pas d'attente ; un conducteur peut opposer une référence fausse à un agent. |
| Masquer les fiches incomplètes | Risque réduit, couverture moindre ; relève du contenu, hors H4. |

### V9. Cibles de performance (§3.2)
Valider les seuils proposés ou en fixer d'autres, et désigner le téléphone de référence.

---

## 6. Suggestions (non demandées, non spécifiées)

- Envoi en arrière-plan quand l'application est fermée, selon ce que les navigateurs permettent.
- Partage de la position dans le message au conducteur ou à un proche.
- Parcours guidé de première utilisation.
- Détection des modifications non publiées dans l'admin par contenu.
- Suivi des erreurs (Sentry, prévu dans `apps.md`).
- Mettre à jour `apps.md` et `CLAUDE.md` pour refléter l'application et la stack réelles.
