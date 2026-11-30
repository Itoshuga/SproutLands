# Cozy Skyblock (nom de travail)

Jeu multijoueur cozy en pixel art 2D, jouable dans le navigateur. Chaque joueur fait grandir son île persistante au milieu de l'océan, seul ou avec jusqu'à 7 amis. Vision complète : [CLAUDE.md](CLAUDE.md).

> **Statut : phase 1 en cours** ([fondations et spikes](docs/production/roadmap.md#phase-1--fondations-et-spikes)). Aucune fonctionnalité de jeu n'est encore implémentée. Le dépôt contient l'audit initial, l'architecture proposée, le socle du monorepo (TypeScript strict, lint, tests, CI) et l'outillage d'inventaire des assets.

## Contenu du dépôt

| Chemin | Rôle |
|---|---|
| [`docs/`](docs/README.md) | Audit, inventaire des assets, licences, architecture et ADR, GDD, roadmap, risques |
| [`tools/asset-audit/`](tools/asset-audit/) | Inventaire reproductible des packs d'assets (métadonnées uniquement) |
| [`tools/repo-guard/`](tools/repo-guard/) | Garde de CI empêchant la publication d'assets sous licence |
| `assets/` | Packs d'assets sous licence, **non versionnés** (voir ci-dessous) |

## Assets sous licence

Les graphismes de base proviennent des packs **Sprout Lands** de [Cup Nooble](https://cupnooble.itch.io/). Leurs licences interdisent toute redistribution : ils ne sont **jamais** ajoutés à Git ([ADR 0002](docs/architecture/adr/0002-licensed-raw-assets-out-of-version-control.md)).

Pour travailler en local :
1. Récupérer les archives achetées (Asset Pack Premium, UI Pack Premium et contenus complémentaires) depuis le compte itch.io du projet, ou depuis le stockage privé de référence.
2. Les extraire dans `assets/` en respectant l'arborescence décrite dans [l'inventaire](docs/assets/asset-inventory.md#3-identification-des-packs).
3. Vérifier que la copie locale correspond à la référence : relancer l'audit, puis contrôler que `git status` ne signale **aucune** modification de `docs/assets/generated/`.

Statut des licences de chaque source : [registre des ressources tierces](docs/legal/third-party-register.md).

## Développement

Prérequis : Node.js ≥ 24 et pnpm 12. Guide complet : [docs/development.md](docs/development.md).

```sh
pnpm install
pnpm check          # garde du dépôt, typage, lint, format, tests, bundle client
pnpm dev            # lance le jeu en local (prérequis : docs/development.md)
pnpm assets:audit   # régénère l'inventaire des packs (nécessite assets/ en local)
```

## Conventions

- Commits atomiques au format [Conventional Commits](https://www.conventionalcommits.org/), en anglais.
- Toute décision structurante est consignée dans un [ADR](docs/architecture/adr/README.md).
- Une fonctionnalité n'est terminée que lorsqu'elle respecte la définition de CLAUDE.md §23 : testée, multijoueur, retours visuels et sonores, sans placeholder.

## Licence

Code : licence à définir. Tous droits réservés en attendant.
Les assets tiers restent la propriété de leurs auteurs et sont soumis à leurs licences respectives.
