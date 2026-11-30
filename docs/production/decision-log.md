# Registre des hypothèses et des décisions à valider

> Mis à jour : 2026-11-30. Les **décisions prises** sont consignées dans les [ADR](../architecture/adr/README.md) ou dans les documents indiqués. Ce registre liste ce qui **attend** une décision ou une confirmation ; une entrée validée passe dans « Décisions prises » avec un renvoi.

## Décisions prises

| # | Décision | Date | Consignée dans |
|---|---|---|---|
| D-01 | Le dépôt GitHub est **public**. Les packs bruts n'y entrent jamais ; les archives d'origine et les factures sont conservées hors du dépôt, dans un stockage privé. | 2026-11-30 | [ADR 0002](../architecture/adr/0002-licensed-raw-assets-out-of-version-control.md) |
| D-02 | Feu vert pour les spikes de la phase 1 sur la stack proposée (ADR 0003) | 2026-11-30 | [Roadmap, phase 1](roadmap.md#phase-1--fondations-et-spikes) |
| D-03 | Cible de performance : **60 images par seconde stables en 1080p sur un PC bureautique** (GPU intégré). Le poste de développement, très puissant, n'est pas représentatif. | 2026-11-30 | [Architecture cible §15](../architecture/target-architecture.md#15-budgets-de-performance) |
| D-04 | Aseprite est disponible (licence possédée ; version 1.3.18.6 détectée, utilisable en ligne de commande) | 2026-11-30 | Pipeline d'assets (lot 1.4) |

## Décisions attendues du porteur du projet

| # | Sujet | Proposition | Bloque | Statut |
|---|---|---|---|---|
| D-05 | Solution de police française | Étendre les polices Sprout Lands (modification autorisée) pour la cohérence ; police OFL en repli | Phase 3 | **En attente** |
| D-06 | Source de l'audio (composition, sound design originaux ou banques sous licence) | Sons d'action et d'interface originaux ou sous licence commerciale vérifiée ; musique originale à terme | Phase 3 | **En attente** |
| D-07 | Hébergement (région UE) et budget mensuel d'infrastructure | Une VM en UE + PostgreSQL + CDN, chiffrée en phase 2 | Phase 2 (fin) | **En attente** |
| D-08 | Solution d'authentification (auto-hébergée ou managée), fournisseurs de connexion | Bibliothèque éprouvée auto-hébergée ; e-mail par lien magique + Discord/Google | Lot 1.7 | **En attente** |
| D-09 | Nom définitif du jeu | Recherche d'antériorité avant toute communication publique ; « Sprout Lands » est exclu (nom du pack) | Communication publique | **En attente** |
| D-10 | Questions de design G1 à G8 (temps de jeu, saisons, arrosage, récolte coopérative, trésorerie d'île, personnage, rivages, repousse) | Recommandations dans le [GDD §7](../design/game-design-document.md#7-questions-de-design-ouvertes) | Phases 3 à 6 | **En attente** |
| D-11 | Machine de validation réelle de classe bureautique (prêt, achat d'occasion ou poste tiers) | Indispensable : le ralentissement CPU simulé ne reproduit pas un GPU intégré. Validation sur machine réelle à la fin des phases 2 et 3. | Fin de la phase 2 | **En attente** |
| D-12 | Auteur des commits déjà publiés (« Lucas Michon » et e-mail personnel, visibles publiquement) | Réécriture de l'historique avec force push, éventuellement vers l'adresse *noreply* de GitHub, à décider avant que d'autres personnes clonent le dépôt | — | **En attente** |

## Confirmations externes (licences, juridique)

Voir les questions L1 à L6 du [registre des licences](../legal/third-party-register.md#3-questions-nécessitant-une-validation-externe). L1 (dépôt public) et L2 (preuves d'achat) sont réglées. Restent ouvertes : licence écrite des contenus Early Access et de l'audio, usage web free-to-play, cosmétiques dérivés, crédits. S'y ajoutent les obligations RGPD, de protection des mineurs et de protection des consommateurs, à faire valider avant le lancement.

## Hypothèses de travail (à vérifier par la mesure ou le *playtest*)

| # | Hypothèse | Vérification prévue |
|---|---|---|
| H-01 | Une île tient dans une salle d'un seul processus, avec ≤ 8 joueurs et un tick à 20 Hz | Spike 1.3 (mesures CPU et mémoire) |
| H-02 | Un checkpoint toutes les ≤ 10 s est un compromis acceptable entre perte maximale et charge de la base | Tests de crash et mesure de charge (T6) |
| H-03 | ≤ 5 Ko/s descendant par joueur suffit à 8 joueurs | Bots de charge en phase 2 |
| H-04 | Le rendu Phaser tient 60 images par seconde stables en 1080p avec 100+ entités animées sur un PC bureautique (GPU intégré) | Spike 1.2 (CPU ralenti ×4 comme indicateur), puis machine réelle (D-11) |
| H-05 | Le style Sprout Lands supporte un système « paper doll » sans perte de lisibilité à 16 px | Prototype artistique en phase 5 |
| H-06 | Une interface en DOM peut être aussi nette et « jeu vidéo » qu'une interface canvas | Spike 1.2 (panneau d'inventaire) |
| H-07 | Les contenus « Early Access » proviennent du *sorry pack* de Cup Nooble | Archives d'origine, réponse de l'autrice |
| H-08 | Un arrosage longue durée (ex. 12 h) supprime toute obligation de connexion quotidienne sans rendre la culture triviale | *Playtests* de la phase 3 |
