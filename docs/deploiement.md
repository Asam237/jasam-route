# Déploiement : JASAM-ROUTE sur Cloudflare

Date : 2026-12-28. **Première mise en ligne le 2026-12-28** : https://jasam-route.abbasaliaboubakar.workers.dev (étapes 1 à 3 faites ; bot et administrateur à relier). Pas de pilote avant la correction de C1. Les commandes se lancent à la racine du projet.

## 1. Ce qui est utilisé

| Service Cloudflare | Rôle | Carte bancaire |
|---|---|---|
| Workers et fichiers statiques | Site et serveur, à la même adresse | Non |
| D1 | Base de données, et audio par défaut | Non |
| Durable Objects | Suivi en direct | Non |
| Tâche planifiée (chaque minute) | Alertes interrompues, dossiers sans réponse, afflux de SOS | Non |
| R2 (facultatif) | Audio, si D1 devient trop petit | Oui, même sans dépasser le gratuit |

Telegram sert aux alertes et à la connexion des avocats et des administrateurs.

Les limites de l'offre gratuite changent : les vérifier avant le lancement sur https://developers.cloudflare.com/workers/platform/limits/ et https://developers.cloudflare.com/d1/platform/limits/. La plus proche est la taille de la base (500 Mo prévus ici) : environ 0,1 Mo d'audio par 30 secondes.

## 2. Première mise en ligne

1. **Compte** : le créer sur https://dash.cloudflare.com, ouvrir une fois « Workers & Pages » pour choisir l'adresse en `workers.dev`, puis `npx wrangler login`.
2. **Base** : `npx wrangler d1 create jasam-route`. Copier l'identifiant affiché dans `database_id` (`wrangler.jsonc`), puis `npm run db:remote`.
3. **Site** : `npm run deploy`. Copier l'adresse affichée dans `APP_URL` (`wrangler.jsonc`), sans `/` final.
4. **Bot** : dans Telegram, écrire `/newbot` à @BotFather, puis lancer `npm run setup:telegram` et saisir le jeton. La commande enregistre les secrets chez Cloudflare et relie le bot.
5. **Administrateur** : écrire `/start` au bot. Il répond avec un code et un **identifiant Telegram** (un nombre) ; mettre ce nombre dans `ADMIN_TELEGRAM_IDS` (`wrangler.jsonc`).
6. `npm run deploy` de nouveau, pour prendre en compte les étapes 3 à 5.
7. **Essai** : se connecter, ouvrir `/profil#admin`, « Activer l'accès admin ». Importer la base d'infractions, puis publier après validation par un juriste.
8. Faire valider un avocat d'essai et lancer un SOS complet depuis un autre téléphone.

Le jeton du bot donne tous les droits sur lui : ne l'envoyer à personne et ne l'écrire dans aucun fichier. S'il a fuité : `/revoke` chez @BotFather, puis `npm run setup:telegram`.

## 3. Variables

| Nom | Où | Secret |
|---|---|---|
| `APP_URL`, `ADMIN_TELEGRAM_IDS` | `wrangler.jsonc` | Non |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | Cloudflare, par `setup:telegram` | **Oui** |
| `VITE_TELEGRAM_BOT_USERNAME` | `.env.local`, rempli par `setup:telegram` | Non |

## 4. Mises à jour

1. `npm run typecheck`, `npm test`, `npm run test:worker`, `npm run test:e2e`.
2. Nouvelle migration éventuelle : `npm run db:remote`. Une migration doit rester compatible avec la version en ligne.
3. `npm run deploy`. Les téléphones proposent la nouvelle version ; pendant un contrôle, ils attendent la fin.

Retour arrière : `npx wrangler rollback`. Il ne touche pas à la base ; elle peut être ramenée jusqu'à 7 jours en arrière dans l'offre gratuite (`npx wrangler d1 time-travel`, durée à vérifier), au prix des SOS reçus entre-temps.

## 5. Surveillance

- Journaux : `npx wrangler tail`, ou le tableau de bord Cloudflare.
- Sauvegarde : `npx wrangler d1 export jasam-route --remote --output sauvegarde.sql`. Ce fichier contient des données personnelles et de l'audio : le protéger, ne pas le mettre dans Git.
- Taille de la base : `npx wrangler d1 info jasam-route`. Passer à R2 avant 400 Mo.

## 6. Passer à R2

Activer R2 dans le tableau de bord, `npx wrangler r2 bucket create jasam-route-audio`, activer la ligne `r2_buckets` de `wrangler.jsonc`, puis `npm run deploy`. L'audio déjà reçu reste dans D1 et reste lisible. **Ne plus retirer cette ligne ensuite** : l'audio placé dans R2 deviendrait illisible.

## 7. Non vérifié

Tout a été essayé avec le simulateur local officiel (Miniflare) et un faux Telegram. Restent à vérifier en ligne : le vrai bot, les limites de l'offre gratuite en usage réel et le délai d'arrivée des alertes au Cameroun.
