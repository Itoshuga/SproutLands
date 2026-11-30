# Registre des décisions d'architecture (ADR)

Chaque décision structurante est consignée dans un fichier numéroté, au format *Contexte / Décision / Conséquences / Alternatives*. Une décision n'est jamais réécrite : on la remplace par un nouvel ADR qui la référence (« Remplace 000X »).

Statuts : **Proposé** (à valider), **Accepté**, **Remplacé**, **Rejeté**.

| N° | Titre | Statut | Date |
|---|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Consigner les décisions d'architecture | Accepté | 2026-11-30 |
| [0002](0002-licensed-raw-assets-out-of-version-control.md) | Garder les packs d'assets sous licence hors du contrôle de version | Accepté | 2026-11-30 |
| [0003](0003-typescript-monorepo-and-proposed-stack.md) | Monorepo TypeScript et stack proposée | Proposé ; rendu remplacé par 0007, serveur confirmé par 0009 | 2026-11-30 |
| [0004](0004-authoritative-island-rooms-and-durable-checkpoints.md) | Salles d'île faisant autorité, écrivain unique et checkpoints atomiques | Accepté | 2026-11-30 |
| [0005](0005-pixel-perfect-rendering-conventions.md) | Conventions de rendu pixel-perfect | Accepté | 2026-11-30 |
| [0006](0006-asset-pipeline-and-atlas-format.md) | Pipeline d'assets : manifeste typé, contrôles de provenance et atlas déterministe | Accepté | 2026-11-30 |
| [0007](0007-pixijs-for-world-rendering.md) | PixiJS 8 pour le rendu du monde | Accepté | 2026-11-30 |
| [0008](0008-game-ui-rendered-in-canvas.md) | Interfaces de jeu rendues dans le canvas, avec une couche sémantique DOM | Accepté | 2026-11-30 |
| [0009](0009-colyseus-transport-around-a-transport-free-core.md) | Colyseus comme transport, autour d'un cœur de salle indépendant | Accepté | 2026-11-30 |
| [0010](0010-data-driven-content-format-and-versioning.md) | Contenu piloté par les données : JSON validé, références vérifiées, version verrouillée | Accepté | 2026-11-30 |
| [0011](0011-render-the-world-at-source-pixel-resolution.md) | Rendre le monde à la résolution des pixels sources | Accepté | 2026-11-30 |
| [0012](0012-shared-movement-prediction-and-interpolation.md) | Déplacement simulé à l'identique, prédiction et interpolation | Accepté | 2026-12-01 |
