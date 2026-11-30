# Audit initial du projet — Phase 0

> Date : 2026-11-30. Périmètre : intégralité du dépôt local et du dossier `assets/`. Mission : CLAUDE.md §24 (audit et planification, **sans développement de fonctionnalités**).
> Convention de preuve : **[Constaté]** dans les fichiers, **[Testé]** par une commande exécutée (résultat indiqué), **[Recommandé]** comme proposition.

## 1. Résumé

Le projet est **vierge de code**. Il contient un document de vision (`CLAUDE.md`) et un dossier d'assets graphiques et sonores (538 fichiers, 22 Mo) issus des packs Sprout Lands de Cup Nooble. Il n'existe ni stack, ni dépendance, ni commande de lancement, ni test applicatif. Il n'y a donc **aucune mécanique existante** à conserver ou migrer, ni de ressource Solaria.

L'audit a produit :
1. un outil d'inventaire des assets, testé ;
2. une analyse détaillée des assets et de leurs lacunes ;
3. un registre des licences ;
4. une architecture cible et un modèle de données proposés ;
5. un GDD v0.1 avec le périmètre du *vertical slice* ;
6. une roadmap, un registre des risques et un registre des décisions.

Ces documents se trouvent dans [`docs/`](../README.md).

Les quatre points les plus importants :
1. **Licences** : les packs Premium autorisent l'usage commercial mais interdisent la redistribution. Le dossier `Early Access` et l'audio n'ont aucune licence formelle. Les packs ont été exclus de Git par précaution.
2. **Polices** : aucun caractère accentué. Une interface française est impossible sans travail préalable.
3. **Personnage** : sprite unique, sans couches de personnalisation. C'est une lacune majeure au regard des cosmétiques et de l'identité du joueur.
4. **Audio** : quasi inexistant pour le cœur du jeu (22 courts sons d'interface, remplis de silence).

## 2. Cartographie du dépôt

```
.
├── CLAUDE.md                 vision et cahier des exigences (renommé depuis Claude.md)       [Constaté]
├── assets/                   packs sous licence, ignorés par Git (ADR 0002)                  [Constaté]
│   ├── Animals/ Characters/ Objects/ Tilesets/ "Sprout Lands color pallet"/  → Asset Pack Premium
│   ├── "UI Sprites"/ emojis/ fonts/                                          → UI Pack Premium
│   ├── "Early Access"/ Audio/                                                → contenus anticipés (licence à confirmer)
│   └── Tests/                                                                → essais, exclus
├── tools/asset-audit/        outil d'inventaire (Node.js, sans dépendance) et tests          [Testé]
└── docs/                     audit, assets, légal, architecture (ADR), design, production
```

| Élément | État |
|---|---|
| Code applicatif | Aucun [Constaté] |
| Manifestes (`package.json`, lockfile, etc.) | Aucun [Constaté] |
| Dépendances | Aucune ; l'outil d'audit n'utilise que la bibliothèque standard Node.js [Constaté] |
| Commandes de lancement et de test du jeu | Aucune. Seules commandes existantes : `node tools/asset-audit/audit-assets.mjs` et `node --test "tools/asset-audit/test/*.test.mjs"` |
| Page `/dev/animations` ou autre outil existant | Absente [Constaté] |
| Git | Dépôt initialisé, branche `main`, remote `origin` sur GitHub, aucun commit avant cet audit. E-mail configuré ; `user.name` non défini dans la configuration, Git utilise le nom du compte système [Testé] |
| Fins de ligne | `core.autocrlf=true` sur le poste ; normalisation LF imposée par `.gitattributes` |

Environnement disponible [Testé] : Node.js v24.21.0, npm 11.19.0, pnpm 12.14.0, Git 2.56.0, Python 3.11.4, Docker 29.9.3. Aucun moteur de jeu, ni Aseprite, ni ffmpeg, ni ImageMagick, ni GitHub CLI.

## 3. Vérifications exécutées

| Commande ou procédure | Résultat |
|---|---|
| `git status`, `git var GIT_AUTHOR_IDENT`, lecture de `.git/config` | Dépôt sans commit ; identité résolue ; remote GitHub |
| Recherche récursive des fichiers, des licences et de Solaria | 538 fichiers d'assets ; **aucun** fichier de licence ; **aucune** ressource Solaria |
| `node tools/asset-audit/audit-assets.mjs` | 538 fichiers, 0 erreur ; 12 groupes de doublons exacts plus 1 doublon au pixel près ; deux exécutions donnent la même empreinte (sortie déterministe) |
| `node --test "tools/asset-audit/test/*.test.mjs"` | 12 tests, 12 réussis |
| Comparaison du décodeur PNG avec Pillow 12.3 (script ponctuel, hors dépôt) | 478 / 478 images identiques au pixel près |
| Analyse du signal audio (intégrée à l'outil) | Son audible de 62 ms à 1,56 s sur 8 s de fichier ; canaux identiques ; crêtes de −13,9 à −28,4 dBFS |
| Couverture des polices (intégrée à l'outil) | 81 points de code ; ASCII incomplet ; aucun caractère français accentué |
| Emprise des calques Aseprite (intégrée à l'outil) | Minage présent dans la source (rangées 24–27), absent du PNG exporté |
| Inspection visuelle d'environ 40 planches agrandies avec grille | Grilles, contenus et conventions décrits dans l'inventaire |
| Lecture des pages de licence itch.io (Asset Pack, UI Pack, *sorry pack*) | Termes cités dans le registre ; page Patreon illisible |

## 4. Existant, partiel, à développer

| Domaine | Existe | Partiel | À développer |
|---|---|---|---|
| Vision et exigences | CLAUDE.md complet | — | GDD détaillé par système (amorcé : v0.1) |
| Assets graphiques | Terrain, personnage, outils, cultures, arbres, ressources, mobilier, constructions, animaux, UI | Eau (animation simple), saisons (décor seulement), pêche (licence à confirmer) | Personnalisation, PNJ, écume et effets d'eau, éclairage, météo, particules, machines, minerais |
| Polices | 5 polices pixel | ASCII incomplet | Glyphes français ou police alternative |
| Audio | 22 sons courts d'interface | Utilisables après traitement (licence à confirmer) | Identité sonore complète |
| Code (client, serveur, persistance, réseau) | — | — | Tout |
| Outils internes | Outil d'inventaire des assets | — | Visualiseur de sprites, inspecteurs, simulateurs, outils d'économie |
| Tests | Tests de l'outil d'inventaire | — | Tests de jeu, d'intégration, de charge, multi-navigateurs |
| Documentation | Audit, architecture, ADR, modèle de données, GDD, roadmap, risques, licences | — | Documentation technique au fil de l'implémentation |

## 5. Forces

- **Vision exceptionnellement précise** : exigences de qualité, d'éthique de monétisation, de multijoueur et de persistance déjà formalisées.
- **Base graphique cohérente et riche** pour le cœur cozy : grille 16 px uniforme, autotiles « blob » complets, animations à 4 directions et 8 images, UI Pack fourni (9-slices, icônes, états pressés), palette de référence.
- **Liberté totale d'architecture** : aucune dette de code, la conception peut partir des exigences (autorité serveur, persistance, données pilotées).
- **Environnement de développement prêt** : Node 24, pnpm, Docker.

## 6. Faiblesses et dette

| Type | Constat |
|---|---|
| Dette d'assets | Doublons, nommage incohérent, deux générations de tuiles et de cultures, audio rempli de silence, minage non exporté, variantes hors palette (inventaire §6) |
| Licences | Aucune trace de licence ni de preuve d'achat dans le projet ; contenus Early Access et audio sans licence formelle |
| Localisation | Polices inutilisables en français |
| Identité visuelle propre | Le jeu repose entièrement sur un pack commercial disponible publiquement : il faut développer des éléments originaux pour se distinguer (CLAUDE.md §8) |
| Code | Pas de dette : il n'y a pas de code |

## 7. Risques architecturaux principaux

Concurrence et duplication, perte de progression, cohérence de la progression hors ligne, choix technologiques non mesurés, contraintes des navigateurs, coûts d'infrastructure. Détail, probabilités et mitigations : [registre des risques](../production/risk-register.md). Réponses architecturales : [ADR 0004](../architecture/adr/0004-authoritative-island-rooms-and-durable-checkpoints.md) et [architecture cible](../architecture/target-architecture.md).

## 8. Compatibilité des mécaniques avec le Cozy Skyblock

Aucune mécanique n'est implémentée. L'analyse porte donc sur les **mécaniques que les assets rendent possibles** :

| Mécanique (suggérée par les assets) | Décision | Justification |
|---|---|---|
| Agriculture : labour, semis, arrosage, stades, récolte | **Conserver** (cœur du *slice*) | Pilier principal ; assets complets |
| Coupe d'arbres, roches, cueillette | **Conserver** | Ressources de base et *game feel* (impact, chute) |
| Artisanat à l'établi | **Conserver** | Boucle transformation |
| Construction (maison modulaire, clôtures, chemins, mobilier, coffres) | **Conserver** (phase 4) | Pilier construction et personnalisation |
| Barque | **Adapter** : décor dans le *slice*, transport en phase 8 | Prévu par la vision |
| Élevage (poules, vaches), apiculture | **Reporter** (phase 7) | Hors *slice* |
| Pêche, nage | **Reporter** (phase 7) | Licence à confirmer ; la nage contredit l'île isolée (à arbitrer) |
| Saisons, neige, automne, cerisier | **Reporter** | Décor saisonnier utile plus tard ; aucune déclinaison des cultures |
| Jauge circulaire d'endurance | **Adapter** : afficher une progression, pas limiter les actions | Éviter les limites artificielles (GDD D2) |
| Donjon, ennemis, attaque et blessure des araignées | **Exclure pour l'instant** | Combat hors du cœur du jeu (CLAUDE.md §3) |
| Personnage humain de `Tests/` | **Exclure** | Échelle et style incompatibles, provenance inconnue |

## 9. Systèmes manquants

Tous les systèmes de jeu sont à construire. Pour le premier jalon, dans l'ordre de dépendance : socle du dépôt et CI → pipeline d'assets → contenu piloté par les données → persistance et authentification → salle d'île faisant autorité → rendu du monde et du personnage → présence multijoueur → inventaire et outils → agriculture, ressources et artisanat → *game feel* (visuel et audio) → interface de jeu. Les systèmes ultérieurs (extensions, progression, économie, élevage, communauté) suivent la [roadmap](../production/roadmap.md).

## 10. Priorités

1. **Décisions immédiates** du porteur du projet ([registre](../production/decision-log.md)) : visibilité du dépôt (D-01), feu vert pour les spikes (D-02), PC de référence (D-03), Aseprite (D-04).
2. **Licences** : preuves d'achat et demande écrite à l'autrice pour les contenus Early Access et l'audio.
3. **Phase 1** : socle, spikes mesurés, pipeline d'assets, persistance avec restauration testée.
4. **Pistes à lancer tôt**, car elles conditionnent la phase 3 : police française, premiers sons, écume et particules.

## 11. Architecture cible et modèle de données

- [Architecture cible](../architecture/target-architecture.md)
- [Modèle de données](../architecture/data-model.md)
- [Registre des décisions d'architecture](../architecture/adr/README.md)

## 12. Changements apportés au dépôt pendant l'audit

- `Claude.md` renommé en `CLAUDE.md` : reconnaissance sur les systèmes de fichiers sensibles à la casse ; contenu inchangé.
- Ajout de `.gitignore` (exclusion de `assets/`), `.gitattributes`, `.editorconfig`.
- Ajout de l'outil d'inventaire, de ses tests, de ses sorties générées (métadonnées seulement) et de la documentation.
- **Aucun asset modifié, déplacé ou supprimé. Aucune dépendance installée. Aucun service déployé.**
