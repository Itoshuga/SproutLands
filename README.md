# Cozy Skyblock (nom de travail)

Jeu multijoueur cozy en pixel art 2D, jouable dans le navigateur. Chaque joueur fait grandir son île persistante au milieu de l'océan, seul ou avec jusqu'à 7 amis. Vision complète : [CLAUDE.md](CLAUDE.md).

> **Statut : préproduction (phase 0 terminée).** Aucune fonctionnalité de jeu n'est encore implémentée. Le dépôt contient l'audit initial, l'architecture proposée et l'outillage d'inventaire des assets. Prochaine étape : [phase 1 — fondations et spikes](docs/production/roadmap.md#phase-1--fondations-et-spikes), après les décisions listées dans le [registre](docs/production/decision-log.md).

## Contenu du dépôt

| Chemin | Rôle |
|---|---|
| [`docs/`](docs/README.md) | Audit, inventaire des assets, licences, architecture et ADR, GDD, roadmap, risques |
| [`tools/asset-audit/`](tools/asset-audit/) | Inventaire reproductible des packs d'assets (métadonnées uniquement) |
| `assets/` | Packs d'assets sous licence, **non versionnés** (voir ci-dessous) |

## Assets sous licence

Les graphismes de base proviennent des packs **Sprout Lands** de [Cup Nooble](https://cupnooble.itch.io/). Leurs licences interdisent toute redistribution : ils ne sont **jamais** ajoutés à Git ([ADR 0002](docs/architecture/adr/0002-licensed-raw-assets-out-of-version-control.md)).

Pour travailler en local :
1. Récupérer les archives achetées (Asset Pack Premium, UI Pack Premium et contenus complémentaires) depuis le compte itch.io du projet, ou depuis le stockage privé de référence.
2. Les extraire dans `assets/` en respectant l'arborescence décrite dans [l'inventaire](docs/assets/asset-inventory.md#3-identification-des-packs).
3. Vérifier que la copie locale correspond à la référence : relancer l'audit, puis contrôler que `git status` ne signale **aucune** modification de `docs/assets/generated/`.

Statut des licences de chaque source : [registre des ressources tierces](docs/legal/third-party-register.md).

## Outil d'inventaire des assets

Prérequis : Node.js 20 ou plus récent (testé avec 24.21). Aucune dépendance à installer.

```sh
# Régénère docs/assets/generated/asset-catalog.md et asset-manifest.json
node tools/asset-audit/audit-assets.mjs

# Tests de l'outil (fichiers PNG, Aseprite, GIF, WAV et TTF synthétiques)
node --test "tools/asset-audit/test/*.test.mjs"
```

## Conventions

- Commits atomiques au format [Conventional Commits](https://www.conventionalcommits.org/), en anglais.
- Toute décision structurante est consignée dans un [ADR](docs/architecture/adr/README.md).
- Une fonctionnalité n'est terminée que lorsqu'elle respecte la définition de CLAUDE.md §23 : testée, multijoueur, retours visuels et sonores, sans placeholder.

## Licence

Code : licence à définir. Tous droits réservés en attendant.
Les assets tiers restent la propriété de leurs auteurs et sont soumis à leurs licences respectives.
