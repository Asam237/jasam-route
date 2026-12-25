# CLAUDE.md : conventions de l'équipe de développement

Ce fichier est chargé automatiquement par Claude Code à chaque session. Il définit les règles communes à toute l'équipe de subagents.

## Stack technique

- Frontend : Next.js (App Router), React, TypeScript (strict), Tailwind CSS
- UI : shadcn/ui, Radix UI, Framer Motion, Lucide Icons
- Backend : Route Handlers, Server Actions, API REST, Node.js
- Données : Supabase (PostgreSQL) ou Firebase / Firestore selon le projet
- Auth : Supabase Auth ou Firebase Authentication, RBAC
- Déploiement : Vercel ou Firebase Hosting

Ne pas ajouter de dépendance sans justification écrite. Préférer les solutions déjà présentes dans le projet.

## Règles de collaboration

1. **Le contexte avant le design.** Aucune proposition visuelle avant que le contexte du projet (domaine, utilisateurs, objectifs, appareils, identité visuelle, références) soit documenté dans `docs/brief.md`.
2. **Pas de décision métier seul.** Un agent qui rencontre une décision métier, une ambiguïté ou un choix d'architecture majeur la remonte à l'agent principal, qui la soumet à l'utilisateur. Il ne la tranche pas.
3. **Pas de fonctionnalité non demandée.** Toute idée d'amélioration est listée dans une section « Suggestions » du livrable, jamais implémentée d'office.
4. **Traçabilité.** Chaque étape produit un document dans `docs/` (voir la liste ci-dessous). Un agent lit les livrables des étapes précédentes avant de travailler.
5. **Pas d'agent qui délègue.** Les subagents ne peuvent pas en appeler d'autres : la coordination est assurée par l'agent principal, guidé par la commande `/projet-web`.

## Livrables partagés (dossier `docs/`)

| Fichier | Producteur | Contenu |
|---|---|---|
| `docs/brief.md` | product-manager, ui-ux-designer | Besoin, utilisateurs, périmètre, contexte visuel |
| `docs/specs-fonctionnelles.md` | product-manager | User stories, critères d'acceptation, priorités |
| `docs/direction-artistique.md` | ui-ux-designer | Palette, typographie, composants, responsive, accessibilité |
| `docs/architecture.md` | software-architect | Arborescence, modules, flux, décisions (ADR) |
| `docs/modele-donnees.md` | database-engineer | Schéma, relations, migrations, règles RLS |
| `docs/securite.md` | auth-security | Rôles, permissions, politique de sécurité |
| `docs/rapport-qa.md` | qa-testing | Tests exécutés, anomalies, couverture |
| `docs/revue-code.md` | code-reviewer | Problèmes classés par gravité |
| `docs/deploiement.md` | devops | Environnements, variables, pipeline, procédure |

## Standards de code

- TypeScript strict, pas de `any` sans commentaire justifié.
- Composants React fonctionnels, un composant par fichier quand il est réutilisé.
- Validation des entrées avec Zod côté serveur, jamais uniquement côté client.
- Erreurs gérées explicitement : pas de `catch` vide, messages utilisateur distincts des logs techniques.
- Secrets uniquement dans les variables d'environnement, jamais dans le code ni dans Git.
- Accessibilité : rôles ARIA corrects, navigation clavier, contrastes WCAG AA minimum.
- Commits atomiques en Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`).

## Organisation du code (Clean Architecture simplifiée)

```
src/
├── app/              # Routes Next.js (couche présentation, minimale)
├── features/<nom>/   # Modules métier : components, actions, services, types
├── lib/              # Clients (Supabase, Firebase), utilitaires transverses
├── components/ui/    # Composants shadcn/ui
└── server/           # Logique métier serveur, accès données
```

Règle : les routes n'appellent jamais directement la base. Elles passent par un service.
