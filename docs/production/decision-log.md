# Registre des hypothèses et des décisions à valider

> Mis à jour : 2026-12-01. Les **décisions prises** sont consignées dans les [ADR](../architecture/adr/README.md) ou dans les documents indiqués. Ce registre liste ce qui **attend** une décision ou une confirmation ; une entrée validée passe dans « Décisions prises » avec un renvoi.

## Décisions prises

| # | Décision | Date | Consignée dans |
|---|---|---|---|
| D-01 | Le dépôt GitHub est **public**. Les packs bruts n'y entrent jamais ; les archives d'origine et les factures sont conservées hors du dépôt, dans un stockage privé. | 2026-11-30 | [ADR 0002](../architecture/adr/0002-licensed-raw-assets-out-of-version-control.md) |
| D-02 | Feu vert pour les spikes de la phase 1 sur la stack proposée (ADR 0003) | 2026-11-30 | [Roadmap, phase 1](roadmap.md#phase-1--fondations-et-spikes) |
| D-03 | Cible de performance : **60 images par seconde stables en 1080p sur un PC bureautique** (GPU intégré). Le poste de développement, très puissant, n'est pas représentatif. | 2026-11-30 | [Architecture cible §15](../architecture/target-architecture.md#15-budgets-de-performance) |
| D-04 | Aseprite est disponible (licence possédée ; version 1.3.18.6 détectée, utilisable en ligne de commande) | 2026-11-30 | [ADR 0006](../architecture/adr/0006-asset-pipeline-and-atlas-format.md) |
| D-05 | **Police française** : compléter les polices Sprout Lands en pixel art. Les lettres du pack sont conservées et les caractères accentués sont composés à partir d'elles et de diacritiques originaux dessinés dans le même style ; le porteur du projet valide le rendu. Pas de police tierce. **Mis en œuvre** le 2026-11-30 ; validation visuelle attendue (vue « polices » de `pnpm devtools`). | 2026-11-30 | [ADR 0006](../architecture/adr/0006-asset-pipeline-and-atlas-format.md), lot 1.4 |
| D-06 | **Audio** : demander d'abord à Cup Nooble une licence écrite pour l'audio Early Access (question L3), puis décider selon sa réponse. D'ici là, cet audio reste réservé au prototypage local (statut `prototype-only`). | 2026-11-30 | [Demande de licence](../legal/licence-request-cup-nooble.md) |
| D-07 | **Hébergement** : une VM chez un hébergeur de l'Union européenne, PostgreSQL managé (sauvegardes et restauration à un instant donné fournies) et un CDN. Coûts chiffrés avant tout engagement, à la fin de la phase 2. | 2026-11-30 | [Architecture cible §3](../architecture/target-architecture.md#3-stack-proposée) |
| D-08 | **Authentification** : bibliothèque auto-hébergée, données dans notre base (UE). Connexion par lien magique envoyé par e-mail uniquement au lancement ; Discord et Google viendront plus tard. | 2026-11-30 | Lot 1.7 |
| D-10 | **Questions de design G1 à G8** : les recommandations du GDD §7 sont adoptées comme hypothèses de travail, à confirmer par les *playtests* des phases 3 à 6. | 2026-11-30 | [GDD §7](../design/game-design-document.md#7-questions-de-design-ouvertes) |
| D-11 | **Validation des performances** : pas de PC bureautique disponible ; on s'appuie sur le poste du porteur du projet avec deux substituts pessimistes, le CPU ralenti ×4 et le **rendu GPU logiciel** (SwiftShader), plus lent qu'un GPU intégré. Risque résiduel suivi (R21), à couvrir plus tard par des testeurs équipés de PC modestes. La première mesure en rendu logiciel a conduit à l'[ADR 0011](../architecture/adr/0011-render-the-world-at-source-pixel-resolution.md). | 2026-11-30 | [Architecture cible §15](../architecture/target-architecture.md#15-budgets-de-performance) |
| D-14 | **E-mails de connexion** : Brevo (prestataire français, données dans l'UE), API transactionnelle, expéditeur `contact@safirdex.xyz`. Clé et expéditeur dans `.env`, jamais commités ; service obligatoire en production. Restent à faire dans Brevo : autoriser l'adresse IP de la machine (ou lever le filtrage en développement, puis ne garder que l'adresse du serveur en production), authentifier le domaine `safirdex.xyz` (DKIM, SPF, DMARC), désactiver le suivi des clics et des ouvertures des e-mails transactionnels, et régénérer la clé, qui a transité par la conversation. | 2026-11-30 | [Guide de développement](../development.md#e-mails-de-connexion) |
| D-12 | L'historique Git déjà publié est conservé tel quel, sans réécriture. Le porteur du projet pousse lui-même à la fin de chaque étape. | 2026-11-30 | — |
| D-13 | **ffmpeg** est installé sur le poste de développement (winget) pour le traitement audio du pipeline. | 2026-11-30 | Lot 1.4 |

## Décisions attendues du porteur du projet

| # | Sujet | Proposition | Bloque | Statut |
|---|---|---|---|---|
| D-15 | **Indicateur « GPU logiciel »** : le vrai client tient 60 images par seconde avec le CPU ralenti ×4 sur une île maximale, mais 30 en 1080p avec le rendu SwiftShader. En cause : une seule passe plein écran, l'agrandissement du monde dans WebGL, que SwiftShader paie environ 10 ms ([mesure](../performance/2026-12-01-real-client-and-server.md)). | **Recommandé : A.** **A** — garder l'architecture et remplacer l'indicateur par « 99e centile ≤ 20 ms en 1280 × 720 » et « ≤ 34 ms (30 images par seconde au moins) en 1080p », la validation réelle venant des testeurs (R21). **B** — agrandir le monde en CSS, comme l'essai, et dessiner l'interface dans un second canvas transparent : deux contextes WebGL, et un gain incertain, puisque le compositeur mélange alors un second calque plein écran. **C** — dessiner l'interface à l'échelle du monde dans le canvas basse résolution : abandonne l'échelle d'interface indépendante (ADR 0008, accessibilité). | `pnpm perf` reste en échec sur ce seul budget | À décider |
| D-09 | Nom définitif du jeu | Recherche d'antériorité avant toute communication publique ; « Sprout Lands » est exclu (nom du pack) | Communication publique | **En attente** |
## Confirmations externes (licences, juridique)

Voir les questions L1 à L6 du [registre des licences](../legal/third-party-register.md#3-questions-nécessitant-une-validation-externe). L1 (dépôt public) et L2 (preuves d'achat) sont réglées. Restent ouvertes : licence écrite des contenus Early Access et de l'audio, usage web free-to-play, cosmétiques dérivés, crédits. S'y ajoutent les obligations RGPD, de protection des mineurs et de protection des consommateurs, à faire valider avant le lancement.

## Hypothèses de travail (à vérifier par la mesure ou le *playtest*)

| # | Hypothèse | Vérification prévue |
|---|---|---|
\1 ; **confirmée sur le vrai serveur** (lot 2.6) : 0,56 % d'un cœur et 0,9 Mo de tas par île maximale à 8 joueurs en mouvement |
| H-02 | Un checkpoint toutes les ≤ 10 s est un compromis acceptable entre perte maximale et charge de la base | **Mesurée** (essai 1.3) : avec 5 s, la perte après crash se limite aux gestes des 5 dernières secondes (≈ 2 récoltes par joueur), sans duplication. Sauvegarde p99 de 102 ms à 25 îles : regrouper les écritures. |
\1 ; **1,05 Ko/s** sur le vrai serveur, îles maximales à 8 joueurs en mouvement (lot 2.6) |
\1Sur le **vrai client** (lot 2.6) : 60 images par seconde à CPU ×4 sur une île maximale à 8 joueurs, 30 en rendu logiciel 1080p (D-15). À confirmer sur machine réelle (D-11). |
| H-05 | Le style Sprout Lands supporte un système « paper doll » sans perte de lisibilité à 16 px | Prototype artistique en phase 5 |
| H-06 | Une interface en DOM peut être aussi nette et « jeu vidéo » qu'une interface canvas | **Infirmée** par l'essai 1.2 : artefacts et texte décalé en DOM, netteté parfaite en canvas ; voir l'[ADR 0008](../architecture/adr/0008-game-ui-rendered-in-canvas.md) |
| H-07 | Les contenus « Early Access » proviennent du *sorry pack* de Cup Nooble | Archives d'origine, réponse de l'autrice |
| H-08 | Un arrosage longue durée (ex. 12 h) supprime toute obligation de connexion quotidienne sans rendre la culture triviale | *Playtests* de la phase 3 |
| H-09 | Taille maximale prévue d'une île, pour les budgets serveur : rayon d'extension R = 3 (49 modules de 10 × 10), 1 500 cultures, 600 objets dont 40 coffres de 30 piles, 300 ressources, 8 personnages à 36 emplacements ; document d'environ 470 Ko | Fixer R et les plafonds en phase 4 ; mesurer les îles réelles en phase 2. Sauvegarde mesurée à 34 ms (p95) avec cette hypothèse ([référence](../performance/2026-11-30-budget-baseline.md)) |
