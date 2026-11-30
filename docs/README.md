# Documentation

| Domaine | Document | Contenu |
|---|---|---|
| Vision | [CLAUDE.md](../CLAUDE.md) | Vision, exigences, règles de monétisation éthique, méthode : **document de référence** |
| Développement | [development.md](development.md) | Prérequis, commandes, conventions TypeScript, dépendances, CI |
| Audit | [audit/initial-audit.md](audit/initial-audit.md) | État du projet, vérifications exécutées, forces et faiblesses, priorités |
| Assets | [assets/asset-inventory.md](assets/asset-inventory.md) | Inventaire analysé, conventions, lacunes, recommandations |
| | [assets/generated/asset-catalog.md](assets/generated/asset-catalog.md) | Catalogue généré (métadonnées de chaque fichier) |
| Légal | [legal/third-party-register.md](legal/third-party-register.md) | Provenance et licences des ressources tierces |
| Architecture | [architecture/target-architecture.md](architecture/target-architecture.md) | Architecture cible et stack proposée |
| | [architecture/data-model.md](architecture/data-model.md) | Modèle de données et invariants |
| | [architecture/adr/](architecture/adr/README.md) | Registre des décisions d'architecture |
| Essais | [spikes/2026-11-30-rendering-engine.md](spikes/2026-11-30-rendering-engine.md) | Essai de rendu Phaser et PixiJS : mesures et décision |
| | [spikes/2026-11-30-island-room.md](spikes/2026-11-30-island-room.md) | Essai du serveur d'île : fencing, atomicité, charge, crash |
| Performance | [performance/2026-11-30-budget-baseline.md](performance/2026-11-30-budget-baseline.md) | Mesure de référence des budgets (`pnpm perf`) |
| Exploitation | [operations/backup-and-restore.md](operations/backup-and-restore.md) | Sauvegardes, restaurations (base et île), règles de migration |
| Design | [design/game-design-document.md](design/game-design-document.md) | GDD v0.1, périmètre du *vertical slice* |
| Production | [production/roadmap.md](production/roadmap.md) | Phases, dépendances, critères d'acceptation |
| | [production/risk-register.md](production/risk-register.md) | Risques et mitigations |
| | [production/decision-log.md](production/decision-log.md) | Décisions en attente et hypothèses à vérifier |

Conventions de rédaction :
- Les documents sont en français.
- Le code, les identifiants et les messages de commit sont en anglais (Conventional Commits).
- Chaque affirmation indique son niveau de preuve : constaté, testé ou recommandé.
