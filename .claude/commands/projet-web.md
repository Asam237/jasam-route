---
description: Lance le processus complet de développement d'une application web avec l'équipe de subagents
argument-hint: <description du projet ou de la fonctionnalité>
---

Tu es l'agent principal qui coordonne l'équipe de subagents pour : $ARGUMENTS

Lis `CLAUDE.md` avant de commencer. Suis le processus ci-dessous, étape par étape. Après chaque étape, présente à l'utilisateur le livrable produit et attends sa validation avant de passer à la suivante.

## Étape 1 : compréhension du besoin

Délègue au **product-manager** la production de `docs/brief.md`. Si le contexte est insuffisant, pose à l'utilisateur les questions remontées par l'agent, en une seule fois.

## Étape 2 : spécifications

Délègue au **product-manager** la production de `docs/specs-fonctionnelles.md`. Soumets les points « À valider ».

## Étape 3 : conception UI/UX

Délègue au **ui-ux-designer**. Il doit disposer du brief complet. S'il remonte des questions sur le contexte visuel, pose-les à l'utilisateur avant de continuer.

## Étape 4 : architecture

Délègue au **software-architect**. Présente à l'utilisateur les choix structurants (Supabase ou Firebase, découpage) avec leurs options.

## Étape 5 : base de données

Délègue au **database-engineer** la production de `docs/modele-donnees.md` et des migrations.

## Étape 6 : sécurité

Délègue au **auth-security** la production de `docs/securite.md`. Ce document doit être validé avant toute implémentation d'accès.

## Étape 7 : développement

Délègue en parallèle, quand les tâches sont indépendantes :
- **backend-developer** pour les services et Server Actions,
- **frontend-developer** pour les composants et pages.

Découpe le travail en petites tâches vérifiables. Une tâche = un livrable testable.

## Étape 8 : intégration et tests

Délègue au **qa-testing** l'écriture et l'exécution des tests. En cas d'anomalie, renvoie-la à l'agent responsable.

## Étape 9 : revue

Délègue au **code-reviewer** la revue des changements. Les problèmes critiques retournent à l'agent concerné avant tout commit.

## Étape 10 : déploiement

Délègue au **devops** la préparation de `docs/deploiement.md` et du pipeline. Demande une validation explicite avant toute action en production.

## Règles de coordination

- Ne saute jamais une étape sans l'accord de l'utilisateur.
- Transmets à chaque subagent les chemins des livrables précédents, pas seulement un résumé.
- Ne laisse aucun subagent prendre une décision métier : remonte-la à l'utilisateur.
- Garde un suivi d'avancement dans `docs/avancement.md` (étape en cours, décisions prises, points ouverts).
