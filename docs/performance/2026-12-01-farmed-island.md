# Budgets de performance — île maximale cultivée, 2026-12-01

> Produite par `pnpm perf` (lot 3.4, cultures). Commit de base `dd28f9f`, avec les changements du lot.
> Poste : Intel Core i7-14700KF (28 fils), 32 Go, AMD Radeon RX 6950 XT, Windows 11, Node 24.21, PostgreSQL 18 local (Docker).
> Budgets : [architecture cible §15](../architecture/target-architecture.md#15-budgets-de-performance).
> Mesure précédente, avant les cultures : [2026-12-01, vrai client et vrai serveur](2026-12-01-real-client-and-server.md).

L'île maximale des sondes (hypothèse H-09 au format réel) porte désormais **ses champs** : 1 742 cases labourées en rectangles, dont la moitié arrosée, et **1 500 cultures** à tous les stades. Les cultures arrosées continuent de pousser et de changer de stade pendant la mesure. C'est le pire cas prévu : environ 30 % de la terre de 49 modules.

## Résultats : 14 budgets sur 14 respectés

| Budget | Limite | Avant les cultures | Cultures, première version | Mesure finale |
|---|---|---|---|---|
| Temps de frame médian (1080p) | ≤ 16,8 ms | 16,7 ms | 16,7 ms | 16,7 ms |
| Temps de frame, 99e centile (1080p) | ≤ 20 ms | 16,8 ms | 16,8 ms | 16,8 ms |
| **Logique et rendu par image, 99e centile** | ≤ 8 ms | 3,0 ms | **8,1 ms, dépassé** | **5,5 ms** (médiane 3,3 ms) |
| Temps de frame médian (1440p) | ≤ 16,8 ms | 16,7 ms | 16,7 ms | 16,7 ms |
| Temps de frame, 99e centile (1440p) | ≤ 20 ms | 16,8 ms | 16,8 ms (calcul 8,7 ms) | 16,8 ms (calcul 5,3 ms) |
| Rendu logiciel 720p, 99e centile | ≤ 20 ms | 16,8 ms | 16,8 ms | 16,8 ms |
| Rendu logiciel 1080p, 99e centile | ≤ 34 ms | 33,4 ms | 33,4 ms | 33,4 ms (51 images par seconde) |
| Pixels apparus sur les bords pendant un déplacement | 0 | 0 | 0 | **0** (282 images en mouvement) |
| Mémoire client | ≤ 300 Mo | 50 Mo | 75 Mo | 97 Mo (tas JS de développement 93 Mo + atlas 4 Mo) |
| Téléchargement initial | ≤ 10 Mo | 0,31 Mo | 0,59 Mo | 0,59 Mo (38 fichiers) |
| Débit descendant par joueur | ≤ 5 Ko/s | 1,05 Ko/s | 1,23 Ko/s | 1,28 Ko/s |
| Réveil d'une île, 95e centile | ≤ 1 500 ms | 39 ms | 54 ms | 49 ms |
| Sauvegarde atomique, 95e centile | ≤ 50 ms | 37 ms | 25 ms | non mesurée de nouveau (document H-09 inchangé, 468 Ko) |
| Île vide déchargée | 0 salle | 0 | 0 | 0 |

Toutes les mesures sont à CPU ×4 pour le client avec GPU matériel, comme à la mesure précédente.

## Ce que la mesure apprend

1. **La terre labourée coûtait trop cher par image : elle est désormais dessinée une fois par module.**
   - Première version : chaque case labourée était un sprite, plus un pour ses mottes, soit environ 3 400 sprites à parcourir à chaque image. Le profil CPU (8,5 s à CPU ×4, environ 510 images) le montre : 1,9 s de rendu, dont environ 1,3 s de parcours de la scène par PixiJS (transformations, collecte, lots), et 0,31 s de tri de visibilité. La synchronisation du champ, une fois par seconde, est négligeable.
   - Correction, la même que pour le terrain en phase 2 : la terre de chaque module est dessinée dans une texture en cache, redessinée seulement quand la terre de ce module change, ou le bord d'un voisin. Le tri de visibilité se fait par module. Un module redessiné est montré pendant une image quel que soit l'endroit où il se trouve, pour que sa texture soit prête avant d'entrer dans le champ.
   - Résultat : rendu 1,27 s au lieu de 1,9 s sur le même profil, et 5,5 ms au p99 au lieu de 8,1 ms. Les 1 500 cultures restent des sprites : elles sont triées en profondeur avec les personnages, qui passent devant ou derrière.
2. **L'arrivée sur une île cultivée ne transporte plus le champ deux fois.**
   - Le document de l'île maximale pèse 217 Ko avec ses champs, contre 29 Ko sans eux : 54 Ko de terre labourée et 134 Ko de cultures, avec des identifiants courts de test (les vrais sont des UUID). Il était envoyé en entier à l'arrivée, alors que l'état de la salle montre déjà le champ.
   - Le message d'arrivée part désormais sans le champ.
   - Dans l'état, le champ est indexé par case (`"x,y"`) : ni identifiant, ni coordonnées en double. Une case labourée n'est qu'un booléen (humide ou non). L'état complet de l'île maximale passe d'environ 128 Ko à environ 96 Ko, d'après le tampon que réclame l'encodeur de Colyseus.
   - Pour un état aussi gros, l'encodeur agrandit seul son tampon, réglé par défaut à 16 Ko, et l'écrit une fois dans le journal par salle concernée. Le tampon n'est pas relevé par défaut : il serait réservé dans chaque salle active, à 128 Ko chacune.
3. **Le serveur compte la croissance sans coût notable.** Chaque seconde, la salle recalcule le stade des 1 500 cultures, avec la terre indexée par case. Un numéro de version du champ n'avance que si quelque chose a changé, et le client ne relit le champ que dans ce cas. Le débit par joueur passe de 1,05 à 1,28 Ko/s, pour 5 permis.
4. **Le téléchargement initial a augmenté avec les sons, pas avec les cultures.** La table de sons du lot 3.1 charge `audio.json` et ses 22 sons au démarrage, en arrière-plan : c'est la différence entre 15 et 38 fichiers. Cela reste loin du budget (0,59 Mo pour 10).
5. **La mémoire du client augmente, dans le budget.** 97 Mo au lieu de 50 Mo en build de développement. Le champ existe en plusieurs exemplaires : l'état décodé, la vue du client et les données de prédiction, reconstruites quand le champ change. À surveiller si l'île maximale grandit (H-09).
6. **Une mesure ne doit plus pouvoir être faussée par une modification du code.** Une première exécution a échoué : le code avait été modifié pendant la mesure, et le serveur de développement de Vite avait rechargé la page sous test. La sonde et le test de bout en bout servent désormais le code tel qu'il était au départ, sans surveillance des fichiers ni rechargement.

## Méthode

Celle de la [mesure précédente](2026-12-01-real-client-and-server.md#méthode). L'île maximale des sondes (`tools/perf/src/max-island.ts`) reçoit en plus des champs rectangulaires de 3 à 7 cases sur 2 à 5, semés à 85 %, et arrosés pour toute la durée de la mesure dans un champ sur deux. Le profil CPU a été pris par un script ponctuel, non conservé, dans les mêmes conditions que la sonde `client` : Chromium, GPU matériel, CPU ×4, 1080p, 7 bots, 5 s de préchauffage puis 8 s de profil par le protocole DevTools.
