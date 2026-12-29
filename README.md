# JASAM-ROUTE

PWA pour les conducteurs camerounais : vérifier une infraction **hors ligne**, enregistrer le contrôle (boucle audio de 5 min), déclencher un **SOS** qui envoie l'audio haché et le GPS à un avocat partenaire alerté par **Telegram**.

Documentation complète : [`docs/documentation.md`](docs/documentation.md). Spécifications d'origine : [`apps.md`](apps.md).

## Stack

React 18 + Vite + TypeScript · Tailwind CSS · `vite-plugin-pwa` (Workbox) · Fuse.js · IndexedDB (`idb-keyval`) · Leaflet/OpenStreetMap. Serveur et hébergement : Cloudflare (Workers, D1, Durable Objects, R2 facultatif). Alertes et connexion : bot Telegram.

## Démarrage local

Node.js 22 requis.

```bash
npm install
npm run dev                    # http://localhost:5173, sans serveur
```

La recherche, les fiches et l'enregistrement fonctionnent ainsi. Pour essayer aussi les SOS, dans un second terminal :

```bash
npm run build                  # une fois : wrangler a besoin du dossier dist
npm run db:local               # crée la base locale
npm run dev:worker             # serveur sur le port 8787, relié à npm run dev
```

La connexion par Telegram demande un vrai bot, ou les tests, qui en simulent un.

| Commande | Rôle |
| --- | --- |
| `npm run typecheck` | types de l'application et du serveur |
| `npm run build` | types, puis version de production dans `dist/` |
| `npm test` | tests de l'application |
| `npm run test:worker` | tests du serveur, dans le simulateur Cloudflare |
| `npm run test:e2e` | parcours complets dans Chrome, avec micro simulé |
| `npm run setup:telegram` | relie le bot Telegram au site en ligne |
| `npm run deploy` | **met en ligne** le site et le serveur |
| `npm run icons` | régénère les icônes PNG depuis le logo |

## Mise en production

Voir [`docs/deploiement.md`](docs/deploiement.md).

## Architecture

```
src/
  legal/        base d'infractions embarquée, moteur de compétences, recherche floue, synchro de la version publiée
  audio/        recorder.ts (boucle 30 s × 10), queue.ts (file IndexedDB), hash.ts (SHA-256 + chaîne)
  sos/          vigilance.ts (session hors composants), uploader.ts (envoi idempotent + reprises)
  lib/          api.ts (requêtes), live.ts (suivi en direct), account.ts et session.ts (compte), db.ts (données)
  components/   UI, recherche, fiche 3 blocs, bouton SOS, lecteur de preuve, carte
  routes/       accueil, vigilance, suivi SOS, historique, profil, avocat, admin
worker/src/     serveur : sos, alerts, bot, auth, lawyers, legal, account, hub (temps réel)
worker/migrations/  schéma de la base D1
```

Points clés :

- **Performance** : Leaflet et les écrans serveur ne sont chargés qu'à la demande. L'accueil fonctionne hors ligne (Service Worker).
- **SOS sans compte** : le téléphone crée lui-même son jeton, donc le SOS part en une seule requête. Se connecter ensuite avec Telegram conserve l'historique.
- **SOS hors ligne** : l'identifiant est généré sur le téléphone, et les segments attendent dans IndexedDB. Ils ne sont supprimés qu'après confirmation du serveur. Les reprises sont idempotentes.
- **Preuve** : chaque segment est haché (SHA-256), chaîné au précédent et horodaté par le serveur, qui recalcule l'empreinte. La base refuse toute modification d'un segment. L'espace avocat recalcule les hashes et vérifie la chaîne.
- **Vie privée** : sans SOS, rien ne quitte le téléphone. Le message Telegram ne contient ni nom ni numéro. Seul l'avocat assigné peut lire l'audio, et l'effacement du compte anonymise les SOS.

## Limites connues

- Sur iPhone, l'enregistrement s'arrête si l'écran est verrouillé. L'app garde l'écran allumé (Wake Lock) et le rappelle à l'utilisateur.
- Les montants et références de la base de départ sont **à valider par un juriste** : chaque fiche affiche un avertissement tant que `valide` est faux.
