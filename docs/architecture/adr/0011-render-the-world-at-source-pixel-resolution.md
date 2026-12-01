# ADR 0011 — Rendre le monde à la résolution des pixels sources

- Statut : **Accepté** le 2026-11-30, sur mesure ([suivi de l'essai de rendu](../../spikes/2026-11-30-rendering-engine.md#suivi--rendu-en-basse-résolution-décision-d-11)).
- Date : 2026-11-30
- Complète : [ADR 0005](0005-pixel-perfect-rendering-conventions.md) (conventions pixel-perfect) et [ADR 0007](0007-pixijs-for-world-rendering.md) (PixiJS).

## Contexte

La cible est de 60 images par seconde en 1080p sur un PC bureautique à GPU intégré (D-03). Aucune machine de ce type n'est disponible (D-11). Le poste de développement est donc mesuré avec deux substituts pessimistes : le CPU ralenti ×4 et le **rendu GPU logiciel** (SwiftShader).

Mesure sur l'essai PixiJS (île 10 × 10, eau animée, 100 entités, zoom ×4, 1920 × 1080) :

| Configuration | Médiane | 99e centile | Images > 20 ms | Calcul JS (p99) |
|---|---|---|---|---|
| GPU réel, CPU ×4, pleine résolution | 16,7 ms | 16,8 ms | 0 | 4,1 ms |
| GPU logiciel, pleine résolution | **33,3 ms** | **66,6 ms** | 252 | 1,7 ms |
| GPU logiciel, résolution des pixels sources | 16,7 ms | 16,8 ms | 0 | 1,3 ms |

En rendu logiciel, le JavaScript ne pèse presque rien : le coût vient du **remplissage**. Chaque couche (eau, terrains, décor, entités) recouvre les 2 millions de pixels de l'écran, alors que l'image ne contient que 480 × 270 pixels sources distincts au zoom ×4. Un GPU intégré, limité en bande passante mémoire, souffre du même surdessin, dans une moindre mesure.

## Décision

1. **Le monde est rendu dans une cible hors écran d'un pixel par pixel source** (ex. 480 × 270 au zoom ×4 en 1080p), puis agrandi une seule fois par le facteur de zoom **entier**, en plus proche voisin. Le surdessin coûte ainsi zoom² fois moins (16 fois au zoom ×4).
2. **L'interface est composée à la résolution de l'écran**, au-dessus du monde agrandi. Elle a sa propre échelle entière (ADR 0008) ; le texte reste net.
3. Tout ce qui appartient au monde respecte la grille des pixels sources : ni rotation lissée, ni demi-pixel, ni texte dans le monde. Les noms des joueurs et les bulles sont des éléments d'interface ancrés à une position du monde.
4. La taille de la cible vaut `ceil(écran / zoom)`. Le surplus d'au plus `zoom − 1` pixels écran est rogné au centre.

## Conséquences

- **Mesure sur le vrai client (lot 2.6)** :
  - Le jeu agrandit le monde **dans WebGL**, et non en CSS comme l'essai, pour garder l'interface à sa propre échelle (ADR 0008). Cette passe plein écran coûte environ 10 ms à SwiftShader en 1080p : le rendu logiciel tombe à 30 images par seconde, alors que le calcul ne prend que 1,7 ms par image.
  - Un GPU intégré fait cette passe en une fraction de milliseconde, mais aucune machine ne permet de le vérifier. **Décision D-15 (option A)** : l'architecture est conservée. Le rendu logiciel a ses propres budgets (60 images par seconde en 720p, au moins 30 en 1080p), et l'objectif matériel reste 60 images par seconde en 1080p comme en 1440p ([mesure](../../performance/2026-12-01-real-client-and-server.md)).
- **Apparitions sur les bords (corrigé après le lot 2.6)** :
  - En cause : les tuiles d'océan, comptées d'après la position de la vue au moment où la caméra changeait de case, et non d'après sa taille. Dans la même case, une bande de 1 à 15 pixels restait vide à droite et en bas : le monde semblait « se dessiner » pendant la marche.
  - Désormais, trois zones de vue (visible, dessinée, préparée) garantissent que tout ce qui peut toucher un pixel visible est déjà dans la scène.
  - Un contrôle image par image (`__cozyContinuity`) le vérifie : aucun pixel vide, et rien qui change à une même position du monde d'une image à l'autre.
- **Régression trouvée au lot 2.5** : dans le jeu, la cible du monde était créée avant que les assets ne règlent l'échantillonnage par défaut sur le plus proche voisin. L'agrandissement était donc lissé, et 44 % des pixels sources couvraient un bloc non uniforme. La cible demande désormais elle-même l'échantillonnage au plus proche. Le scénario de bout en bout compte les blocs non uniformes en pleine marche et doit en trouver 0.

- L'image est identique à celle du rendu pleine résolution : 0 bloc 4 × 4 non uniforme dans les deux cas, puisque la caméra et les sprites sont déjà calés sur les pixels sources (ADR 0005).
- `pnpm perf` mesure désormais cette configuration, sur le GPU réel et en rendu logiciel (budget « temps de frame p99, GPU logiciel ≤ 20 ms »).
- **Fluidité de la caméra** : elle avance par pas d'un pixel source (4 pixels écran au zoom ×4), ce qui peut paraître saccadé à faible vitesse. Une parade connue sera évaluée en phase 2 avec le ressenti de jeu : rendre une marge d'un pixel source, puis décaler l'image agrandie de la partie fractionnaire de la caméra, arrondie au pixel écran. Le monde reste pixel-perfect et la caméra glisse au pixel écran.
- L'essai a agrandi le canvas par CSS. Le client de la phase 2 utilisera une texture de rendu PixiJS et un sprite agrandi dans le même contexte WebGL, ce qui permet de composer l'interface par-dessus. Le coût de cette variante, une passe plein écran de plus, sera mesuré par la même sonde.
- Les effets plein écran éventuels (lumière du cycle jour/nuit, météo) s'appliquent de préférence à la cible basse résolution, sauf exception mesurée.

## Alternatives écartées

| Option | Raison du rejet |
|---|---|
| Pleine résolution, et réduire le surdessin couche par couche | Gain partiel, discipline fragile ; le coût reste proportionnel au nombre de pixels écran |
| Abaisser la résolution du navigateur (`devicePixelRatio`, résolution du renderer) | Mise à l'échelle non entière, flou, contraire à l'ADR 0005 |
| Attendre une machine réelle pour décider | Pas de machine disponible (D-11) ; le risque serait découvert trop tard |
