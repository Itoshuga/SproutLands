# Budgets de performance — fin de la phase 3, 2026-12-02

> Produite par `pnpm perf` (lot 3.9), commit de base `96d3936` avec les changements du lot, puis comparée au code de fin de phase 2 (`0c9e52f`) **mesuré le même soir sur la même machine**.
> Poste : Intel Core i7-14700KF (28 fils), 32 Go, AMD Radeon RX 6950 XT, Windows 11, Node 24.21, PostgreSQL 18 local (Docker).
> Conditions de la mesure finale : aucun jeu ouvert ; Discord actif (environ un cœur sur 28, sans doute un appel). Les campagnes précédentes de la soirée, faites avec un jeu ouvert à la demande du porteur du projet, sont **indicatives** et ne servent qu'à la comparaison A/B ci-dessous.
> Budgets : [architecture cible §15](../architecture/target-architecture.md#15-budgets-de-performance). Mesure précédente : [île cultivée, 2026-12-01](2026-12-01-farmed-island.md).

L'île des sondes est le pire cas prévu (hypothèse H-09 au format réel) : 49 modules, 300 ressources, 1 742 cases labourées et 1 500 cultures, 600 objets posés (clôtures, chemins, panneaux, coffres), 8 joueurs qui marchent et courent. Ces chiffres valent sur le poste de développement : aucun PC bureautique n'est disponible (D-11, R21).

## Résultats : 16 budgets sur 16 respectés

| Budget | Limite | Fin de phase 2 (`0c9e52f`, même soir) | Fin de phase 3 |
|---|---|---|---|
| Temps de frame médian (1080p, CPU ×4) | ≤ 16,8 ms | 16,7 ms | 16,7 ms |
| Temps de frame, 99e centile (1080p) | ≤ 20 ms | 16,8 ms | 16,8 ms |
| Logique et rendu par image, 99e centile | ≤ 8 ms | 4,8 ms | **3,8 ms** (médiane 1,8 ms) |
| Temps de frame médian / 99e centile (1440p) | ≤ 16,8 / 20 ms | 16,7 / 16,8 ms | 16,7 / 16,8 ms |
| Rendu logiciel 720p, 99e centile | ≤ 20 ms | 16,8 ms (calcul p99 11,5 ms) | 16,8 ms (calcul p99 1,0 ms) |
| Rendu logiciel 1080p, 99e centile | ≤ 34 ms | 33,4 ms (34,8 images/s) | 33,4 ms (**49,4 images/s**) |
| Pixels apparus sur les bords pendant un déplacement | 0 | 0 | **0** (231 images en mouvement, 36,1 millions de pixels comparés) |
| Saccades de caméra (nouveau, lot 3.9) | 0 | — | **0** (pas maximal 2 px, aucun recul, aucun saut) |
| Textures de terrain faites ou refaites en marchant (nouveau) | 0 | — | **0** |
| Mémoire client | ≤ 300 Mo | 50 Mo | 57 Mo |
| Téléchargement avant l'écran titre interactif | ≤ 10 Mo | 0,33 Mo (jusqu'à la connexion) | 0,62 Mo (sons compris) |
| Débit descendant par joueur | ≤ 5 Ko/s | 1,05 Ko/s | 1,2 Ko/s |
| Réveil d'une île, 95e centile | ≤ 1 500 ms | 39 ms | 73 ms |
| Sauvegarde atomique, 95e centile | ≤ 50 ms | 37 ms | 42 ms (document de 480 Ko, 8 inventaires) |
| Île vide déchargée | 0 salle | 0 | 0 |

La phase 2 mesurait une île sans cultures ni objets : à charge égale, le client de fin de phase 3 ferait mieux encore.

## Ce que la mesure apprend

1. **Une régression réelle a été trouvée, puis corrigée.**
   - Première campagne de la soirée : le calcul par image dépassait son budget (p99 de 8,3 à 14,5 ms selon les passages), et le rendu logiciel manquait ses deux budgets.
   - Pour séparer la charge de la machine du code, le client de fin de phase 2 a été mesuré dans les mêmes conditions : il tenait ses budgets logiciels. La régression venait donc du code ou du contenu ajoutés depuis.
   - L'île de test avec et sans ses parties (`pnpm --filter @cozy/perf profile --without crops,objects`) a désigné les cultures. Le profil a désigné PixiJS : le tri, la collecte, le remplissage et l'envoi des sommets d'un groupe de rendu entier.
2. **La cause : un groupe trié unique, reconstruit à chaque image.**
   - PixiJS refait tous les lots d'un groupe trié dès qu'une profondeur ou une visibilité y change. Les 9 personnages qui marchent partageaient ce groupe avec 1 500 cultures et 600 objets : tout était refait à chaque image. En phase 2, ce groupe ne contenait que 300 ressources.
   - La caméra, en déplaçant la racine du monde, faisait aussi recalculer la transformation de chaque tuile et de chaque objet.
3. **La correction** (`apps/client/src/world/depth.ts`) :
   - la racine du monde est un groupe de rendu : déplacer la caméra revient à changer une matrice ;
   - les objets du monde sont rangés par rangées de 32 pixels, chacune un groupe de rendu trié. Les rangées dessinées de haut en bas donnent exactement l'ordre des profondeurs, et un changement ne refait qu'une rangée. Les rangées sont élaguées entières ;
   - la profondeur d'un personnage n'est réécrite que lorsqu'il passe devant ou derrière un voisin.
4. **Essayé sans gain, puis retiré** : n'afficher que les objets proches de la vue (chaque entrée ou sortie de la vue refaisait les lots), et la règle du voisin seule (avec 9 personnages, l'un d'eux change de rang à presque chaque image).
5. **Les mesures avec une application lourde ouverte ne valent rien pour valider.** Un jeu ouvert faisait varier le calcul médian de 4,6 à 9 ms d'une campagne à l'autre, sans rapport avec le code (R23). Seule la comparaison A/B, enchaînée sans délai, a permis de conclure.
6. **Plus d'appels de dessin, sans coût mesurable** : environ 20 par image au lieu de 4 (une rangée visible, un appel), ce qui ne coûte rien sur matériel et laisse le rendu logiciel bien au-dessus de ses budgets.

## Reproduire

```sh
pnpm assets:build
pnpm perf                                                   # build/perf/report.md
pnpm --filter @cozy/perf run profile hardware 1920x1080 -- --cpu 4 # profil du client, conditions de la sonde
pnpm --filter @cozy/perf run profile software 1920x1080 -- --without crops,objects
# les options après « -- » : pnpm prend « --cpu » pour l'une des siennes (corrigé le 2026-12-03)
```
