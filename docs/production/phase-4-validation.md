# Validation de la phase 4 — Construction et extensions (lot 4.8)

> **Phase validée par le porteur du projet le 2026-12-03 (D-22)** ; la mesure des performances sur un poste au repos est reportée et reste une dette. État au 2026-12-03 : **travaux techniques de la phase 4 clos**, sauf la mesure de validation des performances, faussée par un jeu ouvert et à refaire sur un poste au repos ; décisions de fin de phase et validations humaines en attente. Chaque critère d'acceptation de la [roadmap](roadmap.md#phase-4--construction-et-extensions) est relié à ce qui le prouve. On distingue ce qui a été **vérifié par un test exécuté**, ce qui a été **mesuré**, et ce qui **reste à faire** (avec qui le fait).

## Critères de la phase

| # | Critère | État | Preuves |
|---|---|---|---|
| 1 | Raccords testés automatiquement pour chaque gabarit et chaque côté | **Vérifié** | `pnpm content:check` et `packages/content/test/validate.test.ts` : les cinq gabarits sont joints à l'île sur chacun de leurs côtés, et un gabarit qui ne peut pas faire face à la mer est signalé. Dans `shared/test/extension.test.ts` : un module joint à deux voisins à la fois, l'île valide à chaque étape. Contrôle de continuité à l'écran : 0 pixel en retard sur une île qui vient de s'agrandir ([mesure](../performance/2026-12-02-end-of-phase-4.md)) |
| 2 | 8 joueurs construisant simultanément sans conflit ni perte | **Vérifié** | `apps/server/test/phase-4.test.ts`, sur de vrais processus serveur et le vrai SDK. Huit membres marchent jusqu'au terrain de la maison d'une île à quatre modules. Deux se disputent l'unique maison : une seule est posée, l'autre est refusée (`limit`). Tous la meublent à la fois, puis envoient chacun 30 demandes au hasard (poser, déplacer, reprendre, en renvoyer). Sur un passage : 67 poses, 35 déplacements, 51 reprises, 66 conflits (place prise ou objet parti) et 13 renvois reconnus. Ensuite, chaque objet du jeu est dans un sac, posé ou dans un coffre, une seule fois. L'île sauvegardée est valide et identique à ce que les joueurs voyaient, et chaque sac est celui que son joueur voyait. Au niveau des règles : déplacement atomique, premier arrivé servi, maison partagée par huit joueurs dedans et dehors (`build.test.ts`, `island-core.test.ts`) |
| 3 | Extension refusée hors règles (test) | **Vérifié** | `shared/test/extension.test.ts` (adjacence, rayon, ponton) ; `island-core.test.ts` : deux demandes simultanées au même endroit (une seule appliquée), un joueur qui n'a pas le droit refusé, une extension renvoyée appliquée une fois, même après un crash |
| 4 | Sauvegarde et restauration d'une île étendue | **Vérifié** | `phase-4.test.ts` part d'une île à deux modules, meublée, avec un coffre plein. Le jeu fait un point de restauration au réveil de l'île, et le support en fait un. L'île est encore agrandie, puis son serveur est tué. La restauration est refusée tant que le bail du serveur mort tient, et faite dès qu'il expire. Un nouveau serveur réveille l'île telle qu'au point : modules, objets, contenu du coffre. Le registre suit, l'extension défaite attend dans l'audit avec qui l'a payée et combien, et les sacs ne sont pas touchés. Commande du support essayée de bout en bout sur une base jetable : liste, aperçu, confirmation, point « avant restauration » |
| 5 | Budgets de performance tenus | **Mesuré dans des conditions non valables** ; mesure de validation **à refaire** | [Mesure de fin de phase](../performance/2026-12-02-end-of-phase-4.md) sur l'île maximale meublée, avec sa maison et 400 objets au sol : 15 budgets sur 18 tenus. Les trois dépassements sont des durées d'image du client. Un jeu tournait pendant la mesure (R23), et le rendu logiciel dépasse avec comme sans les objets au sol. Le coût des objets au sol est mesuré à part (A/B) : environ 0,4 ms par image à CPU ×4. Pas de PC modeste (D-11) |

## Critères des lots

| Lot | Critère | État |
|---|---|---|
| 4.1 | Raccords, refus hors règles, aperçu de chaque gabarit | **Vérifié** (tests ; aperçu dans `pnpm devtools`) |
| 4.2 | Une extension appliquée une fois malgré deux demandes, un renvoi ou un crash ; coût prélevé une fois ; registre et document d'accord | **Vérifié** (tests ; le serveur refuse d'ouvrir une île dont le registre et le document divergent) |
| 4.3 | Raccords à l'écran, aucune image au-delà des budgets pendant l'apparition, test de bout en bout | **Vérifié et mesuré** |
| 4.4 | Déplacement atomique (tests concurrents) ; tout au clavier comme à la souris | **Vérifié** (tests ; bout en bout au clavier) |
| 4.5 | Icône, aperçu, collision et recette pour chaque objet | **Vérifié** (validation du contenu, captures) |
| 4.6 | Entrer et sortir sans perte de position ni de connexion ; mobilier conservé ; 8 joueurs dedans et dehors | **Vérifié** (tests, bout en bout, captures 17 et 18) |
| 4.7 | Un membre privé d'une permission refusé à chaud ; registre consultable | **Vérifié** (tests, bout en bout, captures 9c et 19) |
| 4.9 | Objets au sol (demande du porteur du projet) : jamais à deux joueurs, jamais perdus ni dupliqués, même après un crash ; sac plein sans perte | **Vérifié** : `shared/test/drops.test.ts` (chute loin du joueur, jamais dans l'eau, priorité, sac plein, conservation) ; `island-core.test.ts` sur PostgreSQL (ramassage disputé, visiteur, sac plein, crash avant la sauvegarde) ; `game-server.test.ts` avec le vrai SDK ; bout en bout à effets complets (captures 5e-falling et 5e-fallen) |

## Trouvé et corrigé pendant la validation

- **Aucun point de restauration périodique n'était fait.** La procédure du support en comptait, mais seul un point fait à la main permettait de restaurer une île vandalisée. Désormais, chaque île a un point à son réveil, puis un par jour au plus pendant une longue session. Les sept plus récents sont gardés (H-22).
- **Pas de commande pour restaurer.** La procédure demandait d'appeler une fonction depuis du code. `pnpm island:restore` liste les points, montre ce que ferait la restauration et ne l'applique qu'avec `--confirm`.
- **Un identifiant de point mal formé** atteignait la base et y provoquait une erreur SQL. Il est maintenant refusé avant.
- **Le type des dates par défaut de la base** était faux (un type de colonne enveloppé dans un autre) : lues, elles n'avaient pas de méthodes de date. Corrigé.

## Validations humaines en attente

Ces points demandent un jugement humain. Ils restent **en attente** tant que personne ne les a faits, quel que soit l'état des tests.

| Validation | Par qui | Comment |
|---|---|---|
| Fonctionnalités de la phase, une à une | Porteur du projet | Depuis un compte neuf : fabriquer et poser des objets, les déplacer et les reprendre en mode construction (C), au clavier puis à la souris. Agrandir l'île (menu, « Agrandir l'île »), fabriquer et poser la maison, y entrer, la meubler. Inviter un ami, le rendre membre, lui retirer une permission, lire le registre |
| Rendu de la maison, du toit qui s'efface et de l'apparition d'une extension | Porteur du projet | En jeu ; captures 17, 18 et 19 du test de bout en bout |
| Sensation des objets au sol (lot 4.9) : chute du chêne, rebonds, envol, sons | Porteur du projet | Abattre un chêne de chaque côté, casser un rocher à la pioche, ramasser à deux ; captures 5e-falling et 5e-fallen |
| Chute du jeune arbre (lot 4.11, H-26) | Porteur du projet | L'abattre de chaque côté et comparer sa chute à celle du chêne ; captures 5i-falling et 5i-fallen |
| Arbres qui tombent et fruits (lot 4.10) | Porteur du projet | Abattre le jeune arbre et le pommier de chaque côté ; un coup sur le pommier, ses trois pommes au sol ; attendre leur repousse (30 min) ; captures 5i et 5j |
| Valeurs d'équilibrage H-15, H-18, H-19, H-20, H-23, H-24, H-25 (validées comme provisoires, D-21) | *Playtests* | Coûts des extensions, de la maison, du mobilier et de la pioche ; portée de construction ; portée, délais et priorité du ramassage ; fruits par arbre et leur repousse |
| Mesure de validation des budgets sur un poste au repos | Porteur du projet (fermer les jeux), puis `pnpm perf` | Sans application lourde ouverte ; si un budget du client dépasse, comparer avec le code du lot 4.3 |
| Performances sur un PC modeste (D-11, R21) | Testeurs équipés | `pnpm perf` ou partie de test, à organiser |
| ~~Décisions de fin de phase (H-15 à H-26)~~ | Porteur du projet | **Faites** le 2026-12-03 (D-21) ; H-21 et H-24 mis en œuvre |

## Ce que les tests ne couvrent pas encore

- La **compensation** d'une extension défaite par une restauration reste une opération manuelle : l'audit dit qui a payé quoi, mais aucun outil ne rend ces objets au joueur. Elle viendra avec les outils d'économie (phase 6).
- Les **robots** de la validation construisent sans les gestes du vrai client (aperçu, pointeur). Le test de bout en bout couvre un joueur réel, pas huit.
