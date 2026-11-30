# ADR 0012 — Déplacement simulé à l'identique, prédiction et interpolation

- Statut : **Accepté** le 2026-12-01, sur mesures et tests (lot 2.5).
- Date : 2026-12-01
- Complète : [ADR 0004](0004-authoritative-island-rooms-and-durable-checkpoints.md) (salles qui font autorité) et [ADR 0009](0009-colyseus-transport-around-a-transport-free-core.md) (Colyseus autour d'un cœur indépendant du transport).

## Contexte

Le serveur fait autorité sur tout ce qui touche le monde (CLAUDE.md §13). Le déplacement est l'action la plus fréquente : il doit répondre **immédiatement** à la touche, y compris à 150 ms de latence, rester fluide pour les autres joueurs et ne donner aucune prise à la triche (téléportation, vitesse). Il prépare aussi les actions de la phase 3, que le serveur valide d'après la position qu'il connaît.

## Décision

1. **Une seule fonction de déplacement**, pure et à pas fixe (50 ms), dans `@cozy/shared` : `stepMovement(corps, entrée, collisions)`. Le client s'en sert pour prédire, le serveur pour faire autorité.
2. **Des positions entières, en seizièmes de pixel source.**
   - Le calcul est exact sur tous les moteurs : un rejeu tombe exactement sur la position du serveur, et la vitesse ne dérive pas.
   - Chaque axe avance pixel par pixel, puis seizième par seizième contre un obstacle : le personnage glisse le long des murs, s'arrête à leur contact et ne traverse aucun coin.
   - Les vitesses (55 et 85 px/s) donnent un nombre entier de seizièmes par pas. Elles restent des valeurs d'équilibrage dans `MOVEMENT`.
3. **Le client n'envoie que des entrées numérotées** (`seq`, direction, course), jamais de position. Il en envoie une par pas pendant le déplacement, puis une seule pour l'arrêt, et rien à l'arrêt.
4. **Le serveur limite la cadence** avec un seau à jetons : un pas par 50 ms, plus une rafale de 10 pas pour absorber la gigue ou un onglet figé.
   - Une entrée en trop est **abandonnée mais acquittée** : la prédiction du client est ramenée à la position du serveur.
   - Une entrée rejouée ou désordonnée est ignorée ; une entrée malformée est comptée comme rejetée.
5. **L'état diffusé** contient, pour chaque personnage : la position (en seizièmes), la direction, le mouvement (arrêt, marche, course) et le numéro de la dernière entrée reçue. Il est diffusé à 20 Hz, soit un patch par pas.
6. **Réconciliation** : à chaque état reçu, le client rejoue depuis la position du serveur les entrées que celui-ci n'a pas encore appliquées. Si le résultat diffère de la prédiction (entrée refusée), l'écart visible s'estompe en environ 80 ms. Au-delà de 2 tuiles, la position est reprise d'un coup.
7. **Interpolation** : les autres joueurs sont montrés **100 ms dans le passé**, entre les deux états qui encadrent ce moment, sans extrapolation.
   - Après une pause, le mouvement repart de la dernière pose connue.
   - Des états retenus par le réseau puis livrés ensemble sont espacés de leur période réelle.
8. **Rendu** :
   - le personnage et la caméra sont posés sur des pixels sources entiers, la caméra restant verrouillée sur le joueur ;
   - le monde est rendu après toutes les mises à jour de l'image, ce qui évite tout décalage d'une image entre le monde et les noms.
9. **Entrées abstraites** : les touches sont liées par leur position physique (`KeyboardEvent.code`), donc ZQSD en AZERTY, WASD en QWERTY, plus les flèches.
   - Les liaisons sont des données, prêtes pour la réaffectation et la manette.
   - Le rappel des commandes affiche les lettres de la disposition du joueur quand le navigateur les fournit.

## Conséquences

- **Mesuré et testé** :
  - aucune correction visible à 200 ms d'aller-retour quand le serveur applique tout (test simulé) ;
  - au plus la rafale, puis 20 pas par seconde, pour un client qui envoie 200 entrées d'un coup, et jamais d'entrée dans la mer ;
  - dans le scénario de bout en bout, à 150 ms et 2 % de perte, le serveur confirme exactement la prédiction et aucun pixel du monde n'est flou en pleine marche.
- **Coût réseau estimé** à quelques dizaines d'octets par patch et par personnage en mouvement, soit moins de 2 Ko/s par client à 8 joueurs, contre un budget de 5 Ko/s. À mesurer au lot 2.6 (`cozy_net_sent_bytes_total`).
- **Les personnages se traversent** : aucune collision entre joueurs, un choix cozy qui évite les blocages et le harcèlement par obstruction. À revoir si un test de jeu le contredit.
- **La carte des collisions dérive du document de l'île.** Quand les récoltes et les placements la modifieront (phase 3), elle devra être mise à jour au même moment côté serveur et côté client, d'après l'état diffusé.
- La position n'est pas sauvegardée : le personnage arrive toujours au point d'arrivée, une zone sûre.
- Le simulateur de réseau (`?net=aller-retour,perte`) n'existe qu'en développement. Il reproduit les retransmissions de TCP, qui ordonne les messages, plutôt qu'une perte pure.

## Options écartées

- **Position déclarée par le client, puis vérifiée** : téléportations et vitesses à détecter a posteriori, règles fragiles. Écartée.
- **Aucune prédiction** (le client attend le serveur) : 150 ms de retard sur chaque touche, contraire au game feel visé (CLAUDE.md §9).
- **Virgule flottante** : la vitesse dérivait avec l'arrondi à chaque pas (mesuré : 0,25 px par seconde de marche), et le personnage s'arrêtait à une fraction de pixel des obstacles.
- **Extrapolation des joueurs distants** : des corrections visibles à chaque arrêt, pour un gain de 100 ms sans enjeu dans un jeu sans combat.
