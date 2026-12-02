# Budgets de performance — fin de la phase 4, 2026-12-02

> Produite par `pnpm perf` le soir du 2 au 3 décembre : mesure complète sur le commit `ac2aca3`, puis sondes serveur sur `4bfcc8d` (document sauvegardé avec les objets au sol). Poste : celui de la [fin de la phase 3](2026-12-02-end-of-phase-3.md) (Intel Core i7-14700KF, AMD Radeon RX 6950 XT, Windows 11, Node 24.21, PostgreSQL 18 local).
> **Conditions non valables pour une validation.** Stardew Valley (avec SMAPI) tournait pendant toutes les mesures de la soirée : 0,62 cœur relevé pendant les comparaisons, plus le GPU. C'est la situation que décrit le risque R23 : les durées d'image du client sont alors **indicatives**, et seules les comparaisons A/B enchaînées sans délai permettent de conclure. **La mesure de validation reste à refaire sur un poste au repos.**
> Budgets : [architecture cible §15](../architecture/target-architecture.md#15-budgets-de-performance). Mesure précédente : [lot 4.3](2026-12-02-lot-4.3-extension.md).

L'île des sondes est le pire cas prévu (H-09) avec toute la phase 4 :

- 49 modules, 300 ressources, 1 742 cases labourées et 1 500 cultures ;
- 600 objets posés, dont une maison qui contient 8 meubles, et 41 meubles répartis sur l'île (lot 4.8) ;
- **400 objets au sol** (lot 4.9), soit le plafond au-delà duquel ce qu'on abat tombe en piles. La moitié est autour du point d'arrivée, là où la caméra commence ;
- 8 joueurs qui marchent et courent.

Tous ont le sac plein (de blé, qui ne tombe jamais au sol) : 400 objets ne restent au sol que si plus personne n'a de place.

## Résultats : 15 budgets sur 18 tenus, les 3 dépassements faussés par la charge

| Budget | Limite | Lot 4.3 (poste au repos) | Fin de phase 4 (jeu ouvert) |
|---|---|---|---|
| Temps de frame médian (1080p, CPU ×4) | ≤ 16,8 ms | 16,7 ms | 16,7 ms |
| Temps de frame, 99e centile (1080p) | ≤ 20 ms | 16,8 ms | 16,8 ms |
| Logique et rendu par image, 99e centile | ≤ 8 ms | 3,8 ms | **8,8 ms** (médiane 2,1 ms). Même soirée, sans les objets au sol : de 7,0 à 10,4 ms |
| Temps de frame médian / 99e centile (1440p) | ≤ 16,8 / 20 ms | 16,7 / 16,8 ms | 16,7 / 16,8 ms (calcul p99 8,7 ms) |
| Rendu logiciel 720p, 99e centile | ≤ 20 ms | 16,8 ms | **33,4 ms** (89 images au-delà de 20 ms). Même soirée, sans les objets au sol : 33,4 ms aussi |
| Rendu logiciel 1080p, 99e centile | ≤ 34 ms | 33,4 ms (47,7 images/s) | **50 ms** (31,2 images/s). Dernière mesure avant les objets au sol, même soirée : 49,9 ms |
| Pixels apparus sur les bords pendant un déplacement | 0 | 0 | 0 (206 images en mouvement, 36,1 millions de pixels comparés) |
| Saccades de caméra | 0 | 0 | 0 |
| Textures de terrain faites ou refaites en marchant | 0 | 0 | 0 |
| Image la plus longue pendant l'apparition d'une extension | ≤ 20 ms | 16,8 ms | 16,8 ms (calcul p99 8,5 ms) |
| Pixels non dessinés ou en retard sur une île qui vient de s'agrandir | 0 | 0 | 0 (167 images en mouvement) |
| Mémoire client | ≤ 300 Mo | 54,3 Mo | 57,4 Mo (tas gardé 53,4 Mo, textures 4 Mo) |
| Téléchargement avant l'écran titre interactif | ≤ 10 Mo | 0,62 Mo | 0,65 Mo |
| Débit descendant par joueur | ≤ 5 Ko/s | 1,14 Ko/s | 1,13 Ko/s |
| Réveil d'une île, 95e centile | ≤ 1 500 ms | 54 ms | 83 ms |
| Sauvegarde atomique, 95e centile | ≤ 50 ms | 32 ms | 32,5 ms (document de **528 Ko** avec les objets au sol, contre 468 Ko) |
| Île vide déchargée | 0 salle | 0 | 0 |

Les trois dépassements portent sur des durées d'image du client, celles qu'un jeu ouvert fausse (R23). Le rendu logiciel dépasse **avec et sans** les objets au sol, et il dépassait déjà avant leur arrivée. Rien ne montre une régression du code, mais rien ne l'exclut non plus, tant que la mesure n'a pas été refaite sur un poste au repos.

## Ce que la mesure apprend

1. **Le coût de 400 objets au sol.** Trois passages alternés avec et sans les objets au sol, enchaînés sans délai la même soirée :

   | | Calcul médian | Calcul p99 | Images > 20 ms |
   |---|---|---|---|
   | GPU réel, CPU ×4, avec | 2,0 à 2,3 ms | 11,2 à 13,1 ms | 0 ou 1 |
   | GPU réel, CPU ×4, sans | 1,6 à 1,8 ms | 7,0 à 10,4 ms | 0 ou 1 |
   | Rendu logiciel 720p, avec | 9,4 à 10,3 ms | 15,1 à 15,6 ms | 59 à 73 |
   | Rendu logiciel 720p, sans | 8,2 à 8,5 ms | 14,4 à 14,5 ms | 42 à 51 |

   Le pire cas coûte donc environ 0,4 ms par image à CPU ×4, soit 0,1 ms environ sur le vrai processeur : le plafond de 400 objets, dont la moitié dans la vue. C'est réel, mais modeste à côté de la marge des budgets mesurés sur un poste au repos.
2. **Le scénario de la sonde était faux, et il est corrigé.**
   - Les robots et le joueur arrivaient le sac vide parmi 400 objets prêts à être ramassés. Ils les ramassaient en marchant : la mesure mêlait le sol à une frénésie de ramassage (envols, sons, messages), passagère et différente d'un passage à l'autre.
   - Elle gonflait aussi le débit : 1,6 Ko/s au lieu de 1,14.
   - Désormais, tous ont le sac plein, et le débit est revenu à 1,13 Ko/s.
3. **Le client relisait les 400 objets au sol à chaque mise à jour du serveur** (une vingtaine par seconde avec huit joueurs qui marchent), avec leur clé de comparaison. La salle compte désormais les changements du sol (`dropsVersion`), comme elle le fait déjà pour le champ, et le client ne le relit qu'alors. Le message d'arrivée n'envoie plus le sol, que l'état porte déjà.
4. **Essayés sans gain mesurable, puis retirés :**
   - une horloge de respiration par rangée de profondeur. L'idée : bouger une icône fait repacker et renvoyer sa rangée ;
   - la profondeur des objets au sol arrondie à la case, pour réduire les re-tris des personnages qui les croisent.

   Ni l'un ni l'autre n'a fait bouger le coût mesuré au-delà du bruit. Le reste du coût semble réparti entre la boucle des objets au sol (environ 0,1 ms à CPU ×4) et des rangées plus chargées autour du point d'arrivée. Le bruit de la soirée empêche un diagnostic plus fin. À reprendre sur un poste au repos, si la mesure de validation dépasse.
5. **La sauvegarde de l'île maximale pèse 528 Ko avec ses objets au sol**, et tient 32,5 ms au 95e centile.

## Reste à faire

- **Mesure de validation sur un poste au repos**, sans jeu ouvert : `pnpm perf`. Si un budget du client dépasse encore, il faudra séparer les parties de l'île (`-- --without drops`, `-- --without objects`) et comparer avec le code du lot 4.3 (`136a0f5`), mesuré juste avant ou juste après.
- D-11 et R21 restent ouverts : aucun PC modeste n'a été mesuré.

## Reproduire

```sh
pnpm assets:build
pnpm perf                                                              # build/perf/report.md
pnpm --filter @cozy/perf run profile hardware 1920x1080 -- --cpu 4     # profil du client, conditions de la sonde
pnpm --filter @cozy/perf run profile hardware 1920x1080 -- --cpu 4 --without drops
```
