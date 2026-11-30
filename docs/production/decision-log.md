# Registre des hypothèses et des décisions à valider

> Mis à jour : 2026-11-30. Les **décisions prises** sont consignées dans les [ADR](../architecture/adr/README.md). Ce registre liste ce qui **attend** une décision ou une confirmation. Une entrée validée renvoie à l'ADR ou au document qui la consigne.

## Décisions attendues du porteur du projet

| # | Sujet | Proposition | Bloque | Statut |
|---|---|---|---|---|
| D-01 | Visibilité du dépôt GitHub et stockage privé des packs bruts | Garder les packs hors Git (ADR 0002) ; conserver les archives d'origine dans un stockage privé sauvegardé | Tout push ; stratégie de CI avec assets | **En attente** |
| D-02 | Lancement des spikes sur la stack proposée (TypeScript, Phaser + UI DOM, Node + Colyseus, PostgreSQL) | Oui : spikes courts et mesurés, avec abandon possible de chaque brique | Phase 1 | **En attente** |
| D-03 | Configuration PC de référence et navigateurs cibles | CPU 4 cœurs (2018+), GPU intégré, 8 Go de RAM, 1080p ; Chrome, Edge, Firefox récents ; Safari à évaluer | Budgets de performance | **En attente** |
| D-04 | Acquisition d'Aseprite (logiciel payant, ou compilation depuis les sources) | Oui, pour exporter le minage et produire les créations originales | Lot 1.4 | **En attente** |
| D-05 | Solution de police française | Étendre les polices Sprout Lands (modification autorisée) pour la cohérence ; police OFL en repli | Phase 3 | **En attente** |
| D-06 | Source de l'audio (composition, sound design originaux ou banques sous licence) | Sons d'action et d'interface originaux ou sous licence commerciale vérifiée ; musique originale à terme | Phase 3 | **En attente** |
| D-07 | Hébergement (région UE) et budget mensuel d'infrastructure | Une VM en UE + PostgreSQL + CDN, chiffrée en phase 2 | Phase 2 (fin) | **En attente** |
| D-08 | Solution d'authentification (auto-hébergée ou managée), fournisseurs de connexion | Bibliothèque éprouvée auto-hébergée ; e-mail par lien magique + Discord/Google | Lot 1.7 | **En attente** |
| D-09 | Nom définitif du jeu | Recherche d'antériorité avant toute communication publique ; « Sprout Lands » est exclu (nom du pack) | Communication publique | **En attente** |
| D-10 | Questions de design G1 à G8 (temps de jeu, saisons, arrosage, récolte coopérative, trésorerie d'île, personnage, rivages, repousse) | Recommandations dans le [GDD §7](../design/game-design-document.md#7-questions-de-design-ouvertes) | Phases 3 à 6 | **En attente** |

## Confirmations externes (licences, juridique)

Voir les questions L1 à L6 du [registre des licences](../legal/third-party-register.md#3-questions-nécessitant-une-validation-externe) : preuves d'achat, licence écrite des contenus Early Access et de l'audio, usage web free-to-play, cosmétiques dérivés, crédits. S'y ajoutent les obligations RGPD, de protection des mineurs et de protection des consommateurs, à faire valider avant le lancement.

## Hypothèses de travail (à vérifier par la mesure ou le *playtest*)

| # | Hypothèse | Vérification prévue |
|---|---|---|
| H-01 | Une île tient dans une salle d'un seul processus, avec ≤ 8 joueurs et un tick à 20 Hz | Spike 1.3 (mesures CPU et mémoire) |
| H-02 | Un checkpoint toutes les ≤ 10 s est un compromis acceptable entre perte maximale et charge de la base | Tests de crash et mesure de charge (T6) |
| H-03 | ≤ 5 Ko/s descendant par joueur suffit à 8 joueurs | Bots de charge en phase 2 |
| H-04 | Le rendu Phaser tient 60 images par seconde avec 100+ entités animées sur GPU intégré | Spike 1.2 |
| H-05 | Le style Sprout Lands supporte un système « paper doll » sans perte de lisibilité à 16 px | Prototype artistique en phase 5 |
| H-06 | Une interface en DOM peut être aussi nette et « jeu vidéo » qu'une interface canvas | Spike 1.2 (panneau d'inventaire) |
| H-07 | Les contenus « Early Access » proviennent du *sorry pack* de Cup Nooble | Archives d'origine, réponse de l'autrice |
| H-08 | Un arrosage longue durée (ex. 12 h) supprime toute obligation de connexion quotidienne sans rendre la culture triviale | *Playtests* de la phase 3 |
