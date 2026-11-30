# ADR 0005 — Conventions de rendu pixel-perfect

- Statut : **Accepté** le 2026-11-30 : 0 bloc écran non uniforme du zoom ×2 au ×6 dans Phaser et PixiJS, caméra en dérive inférieure au pixel ([rapport d'essai](../../spikes/2026-11-30-rendering-engine.md)). Règle confirmée par l'essai : toute position rendue (caméra, sprites, décor) est arrondie au pixel source, et un seul objet oublié se voit.
- Date : 2026-11-30

## Contexte

L'audit des assets (`docs/assets/asset-inventory.md` §4) établit :
- une grille de 16 px ;
- des cellules de personnage de 48 × 48 px, avec le corps sur la tuile centrale ;
- un alpha binaire, sauf pour les ombres ;
- des animations à 100 ms (120 ms pour les animaux, 500 ms pour l'eau).

CLAUDE.md §8 exige un pixel art net, sans flou ni déformation, sur toutes les tailles d'écran.

## Décision proposée

| Sujet | Convention |
|---|---|
| Unité du monde | 1 unité = 1 pixel source ; 1 tuile = 16 unités ; un module d'île = 10 × 10 tuiles = 160 × 160 unités |
| Mise à l'échelle | Facteur **entier** uniquement : `zoom = max(2, floor(min(largeur / 480, hauteur / 270)))`. On **agrandit la zone visible** plutôt que d'ajouter des bandes noires. Pas de zoom fractionnaire en jeu. |
| Échantillonnage | Plus proche voisin, sans mipmaps, anticrénelage désactivé, `image-rendering: pixelated` sur le canvas |
| Arrondis | Positions de caméra et de sprites arrondies au pixel source au moment du rendu ; la simulation garde des positions continues |
| Atlas | Extrusion de 1 à 2 px autour de chaque sprite, aucun redimensionnement à l'empaquetage |
| Pivot du personnage | (24, 32) dans la cellule de 48 × 48 (pieds, centre de la tuile centrale) |
| Pivot des objets | Centre bas de l'emprise au sol, déclaré dans le manifeste d'assets |
| Profondeur | Couches fixes (terrain → décor au sol → entités triées par Y du pivot → effets → HUD de monde) |
| Animation | Durées issues des manifestes (sources Aseprite), indépendantes du taux d'images ; aucune animation liée au nombre de frames rendues |
| Interface | Échelle d'interface entière, réglable indépendamment du zoom du monde ; 9-slices à échelle entière |
| Polices | Taille de rendu multiple de la grille de conception de la police ; pas de lissage |

## Conséquences

- Selon la taille de fenêtre, le joueur voit plus ou moins de monde. Le game design ne doit donc pas dépendre d'un cadrage exact : il faut garantir un champ de vision minimal (environ 30 × 17 tuiles à 1080p, zoom ×4).
- Des tests visuels automatiques (captures Playwright à plusieurs résolutions) vérifieront l'absence de flou et de saignement entre sprites.

## Alternatives écartées

- **Zoom fractionnaire avec lissage** : déforme les pixels et produit un scintillement à la caméra.
- **Rendu dans un tampon basse résolution fixe puis agrandi** : simple, mais rend le HUD flou ou impose de le rendre à part, et fige le champ de vision. À réévaluer pendant le spike.
