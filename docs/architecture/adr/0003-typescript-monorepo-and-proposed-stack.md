# ADR 0003 — Monorepo TypeScript et stack proposée

- Statut : **Proposé**. Validation attendue par le porteur du projet, puis par les spikes mesurés de la phase 1 (questions T1 à T5 de l'architecture cible). Brique « rendu client » **remplacée par l'[ADR 0007](0007-pixijs-for-world-rendering.md)** (PixiJS 8), sur mesures, le 2026-11-30. Brique « serveur de jeu » **confirmée par l'[ADR 0009](0009-colyseus-transport-around-a-transport-free-core.md)**, avec des conditions : paquets modulaires uniquement, cœur indépendant du transport. Brique « données » (PostgreSQL, Kysely, migrations versionnées) **mise en œuvre** dans `packages/persistence` (lot 1.6).
- Date : 2026-11-30

## Contexte

- Le dépôt ne contient aucun code : il n'y a pas de stack existante à préserver (audit initial).
- L'environnement dispose de Node.js 24, pnpm, Docker et Python. Aucun moteur de jeu n'est installé.
- Le serveur doit faire autorité, et le client doit prédire les déplacements et anticiper les actions. Les mêmes règles doivent donc s'exécuter des deux côtés.
- Le jeu tourne dans un navigateur : le poids du téléchargement initial, la gestion de l'onglet et l'accessibilité de l'interface comptent.

## Décision proposée

- **TypeScript** côté client et serveur, en monorepo **pnpm workspaces** (`apps/client`, `apps/server`, `packages/shared`, `packages/content`, `packages/ui-kit`, `tools/*`).
- **Logique de jeu pure** dans `packages/shared` : aucune dépendance au rendu, au réseau ni à la base de données. Elle est testée unitairement et exécutée par les deux côtés.
- Client : **Phaser** pour le monde, **couche UI en DOM** légère (Preact ou Solid) pour les menus, **Vite** pour le build.
- Serveur : **Node.js LTS**, **Colyseus** pour les salles d'île (cycle de vie, reconnexion), API HTTP dans le même service au départ.
- Données : **PostgreSQL**, accès typé **Kysely**, migrations versionnées. Validation **Zod** ou TypeBox.
- Tests : **Vitest**, **Playwright**, bots de charge en Node.

## Conséquences

- Un seul langage pour toute l'équipe, des types partagés pour le protocole et le contenu, et une prédiction client fidèle au serveur.
- Les dépendances lourdes (Phaser, Colyseus) restent cantonnées aux couches d'adaptation : remplacer l'une d'elles ne doit pas toucher `packages/shared`.
- Les spikes peuvent invalider une brique ; dans ce cas, un nouvel ADR remplace celui-ci pour la brique concernée.

## Alternatives considérées

| Option | Raison de ne pas la retenir à ce stade |
|---|---|
| Godot (export web) + serveur séparé | Export web plus lourd ; logique dupliquée entre GDScript et serveur, ou serveur Godot headless moins outillé pour la persistance web. À reconsidérer seulement si les spikes web échouent. |
| PixiJS + moteur maison | Plus de contrôle, mais il faudrait développer caméra, animation, audio et tilemaps. Repli si Phaser montre des limites mesurées. |
| Serveur WebSocket nu | Plus léger, mais cycle de vie, reconnexion et présence seraient à réécrire. Repli possible : la logique est découplée. |
| Microservices, Kubernetes | Complexité non justifiée (CLAUDE.md §12) |
| MongoDB | Contraintes transactionnelles et d'unicité plus faibles pour l'économie et les droits |
