# Essai de rendu — Phaser 4 et PixiJS 8 (lot 1.2, partie « monde »)

> Date : 2026-11-30. Code : [`spikes/rendering`](../../spikes/rendering/), jetable. Décision : [ADR 0007](../architecture/adr/0007-pixijs-for-world-rendering.md).
> Reproduire : `pnpm assets:build`, puis `pnpm --filter @cozy/spike-rendering measure`. Les résultats et les captures sont écrits dans `build/spikes/rendering/` (hors Git, car ils contiennent des pixels sous licence).

## 1. Question

Quel moteur retenir pour le rendu du monde, et les conventions pixel-perfect de l'ADR 0005 tiennent-elles ? Question T1 de l'architecture cible. La comparaison entre interface DOM et canvas (T2) fera l'objet d'une seconde partie.

## 2. Protocole

- **Scène identique** pour les deux moteurs (`src/plan.ts`) :
  - module de départ 10 × 10 composé de sable, herbe et herbe foncée, avec l'autotile blob-47 de l'atlas ;
  - océan animé de 64 × 40 tuiles ;
  - 4 arbres et 100 personnages animés qui se déplacent, triés en profondeur ;
  - caméra en dérive lente, à vitesse inférieure au pixel par image.
- **Conventions de l'ADR 0005** : zoom entier, échantillonnage au plus proche voisin, positions de caméra et de sprites arrondies au **pixel source**.
- **Environnement** : Chromium (Playwright 1.65.1) en 1920 × 1080, GPU réel via ANGLE/Direct3D 11. Le GPU est une **Radeon RX 6950 XT, très au-dessus de la cible bureautique**.
- **Mesures** :
  - intervalle entre images, plafonné à 60 Hz par le rafraîchissement ;
  - **travail CPU par image**, mesuré dans la boucle de chaque moteur (simulation et soumission du rendu) ;
  - appels de dessin WebGL par image ;
  - tas JS précis (`--enable-precise-memory-info`) ;
  - CPU normal, puis **ralenti ×4** ; stress à 1000 entités.
- **Netteté** : part des blocs écran de k × k pixels qui ne sont pas d'une seule couleur, aux zooms ×2 à ×6. Une valeur de 0 signifie un rendu au pixel près.
- **Justesse** : revue visuelle des captures au zoom ×4. La mesure de netteté ne détecte pas une erreur de composition.

## 3. Résultats

Exécution finale (après les correctifs du §4). Travail CPU en ms, valeurs médiane / 99e centile / maximum.

| Mesure | Phaser 4.2.1 | PixiJS 8.23.0 |
|---|---|---|
| 100 entités, CPU ×1 | 0,5 / 1,8 / 2,1 | 0,5 / 1,9 / 2,5 |
| 100 entités, CPU ×4 | 1,1 / 4,6 / 7,7 | 1,0 / 6,2 / 13,7 |
| 1000 entités, CPU ×4 | 1,7 / 7,8 / 12,2 | 1,6 / 6,9 / 36,6 |
| Images > 20 ms (10 s, 600 images) | 0 / 0 / 0 | 0 / 0 / 1 (stress) |
| Appels de dessin par image | **1** | **1** |
| Tas JS (Mo) | 36 à 56 | **20 à 22** |
| Bundle de production (gzip) | 358 Ko (1,37 Mo brut) | **≈ 178 Ko** (dont 75 Ko au chargement initial) |
| Blocs non uniformes, ×2 à ×6 | **0** | **0** |
| Erreurs de page | 0 | 0 |

**Variabilité.** Sur trois exécutions, les médianes sont stables (±0,2 ms), mais les maxima varient fortement : de 8 à 26 ms pour Phaser, de 8 à 37 ms pour PixiJS. Ces pics isolés viennent du poste (processus concurrents, ramasse-miettes), dans un sens comme dans l'autre. Ils ne départagent pas les moteurs et doivent être remesurés sur la machine bureautique (D-11).

## 4. Défauts trouvés pendant l'essai, et ce qu'ils valident

| Défaut | Détection | Correction | Enseignement |
|---|---|---|---|
| 3 arbres à des positions fractionnaires | La mesure de netteté : environ 730 blocs mixtes, **constants quel que soit le zoom**, dans les deux moteurs | Arrondi au pixel source | Le test de netteté détecte tout objet non aligné : il sera conservé dans la CI visuelle |
| Allocation d'un tableau de textures à chaque changement d'animation (version PixiJS) | Pics de 28 ms à 1000 entités | Cache des animations | Règle : aucun changement d'animation ne doit allouer de mémoire |
| Fond noir autour de l'île | Revue visuelle | L'eau est dessinée sous toutes les cases | Le sable se pose **sur** l'eau, comme dans l'exemple de l'autrice. Les captures doivent être relues : une métrique ne remplace pas l'œil. |

L'**autotile** est juste dans les deux moteurs : rivages arrondis avec écume, coins rentrants de l'herbe, superposition des trois couches.

## 5. Conclusions

1. **Conventions pixel-perfect validées** : 0 bloc non uniforme de ×2 à ×6, avec une caméra en dérive inférieure au pixel. L'ADR 0005 passe au statut « Accepté ».
2. **Performance CPU équivalente**, et très en dessous du budget de 8 ms : 1 ms environ à CPU ×4 avec 100 entités, moins de 8 ms au 99e centile avec 1000 entités.
3. **Charge GPU minimale** : un seul appel de dessin par image grâce à l'atlas unique. C'est le meilleur indicateur disponible pour un GPU intégré, en attendant la machine réelle.
4. **PixiJS est deux fois plus léger** en mémoire comme en téléchargement. Son périmètre, le rendu seul, correspond à l'architecture retenue : simulation, réseau, entrées, audio et interface sont nos propres modules. Les atouts propres à Phaser (scènes, physique, tilemaps, gestion des entrées et du son) seraient pour l'essentiel inutilisés ou feraient doublon.
5. **Décision** : **PixiJS 8** pour le rendu du monde ([ADR 0007](../architecture/adr/0007-pixijs-for-world-rendering.md)).

## 6. Limites et suites

- Le GPU du poste n'est pas représentatif : il faudra valider sur une **machine bureautique réelle** (décision D-11) avant la fin de la phase 2.
- Le temps GPU n'est pas mesuré (les requêtes de chronométrage sont indisponibles dans les navigateurs).
- Le chemin critique d'une vraie scène (culling, découpage du terrain en morceaux, éclairage jour/nuit) sera mesuré en phase 2 avec les mêmes outils.

---

# Partie 2 — Interface : HTML/CSS ou canvas PixiJS (question T2)

> Reproduire : `pnpm assets:build`, puis `pnpm --filter @cozy/spike-rendering measure:ui`. Code : `spikes/rendering/src/ui-*.ts`. Décision : [ADR 0008](../architecture/adr/0008-game-ui-rendered-in-canvas.md).

## Protocole

- **Panneau d'inventaire identique** (`ui-model.ts`), affiché au-dessus de l'île animée à l'échelle d'interface ×3 :
  - panneau en 9-slice (UI Pack) ;
  - 6 × 4 cases, avec un état normal et un état sélectionné ;
  - icônes d'objets ;
  - titre en police pixel Sprout Lands (`pixelFont-7-8x14`).
- **Version DOM** : de vrais boutons, une tabulation itinérante (un seul arrêt de tabulation pour toute la grille), des libellés ARIA, un `border-image` pour le panneau, les sprites en `background` de l'atlas, et `image-rendering: pixelated`.
- **Version canvas** : un `NineSliceSprite`, des sprites et un `Text` PixiJS, avec une gestion de la sélection écrite par nous.
- **Mesures** :
  - navigation au clavier (3 × droite puis 1 × bas) ;
  - coût du fil principal par image, d'après les métriques de performance de Chrome, avec le CPU ralenti ×4 pendant 10 changements de sélection par seconde ;
  - netteté du panneau et du titre à l'échelle ×3 ;
  - revue visuelle des captures.

## Résultats (deux exécutions identiques à 0,01 ms près)

| Mesure | Sans panneau | DOM | Canvas |
|---|---|---|---|
| Fil principal par image (ms), CPU ×4 | 2,97 | 3,26 (+0,28, dont 0,07 de style, 0 de mise en page) | 3,40 (+0,42) |
| Images > 20 ms | 0 | 0 | 0 |
| Navigation au clavier | — | OK (case 9, focus natif « Emplacement 10 : objet ») | OK (case 9) |
| Boutons exposés aux technologies d'assistance | — | **24** | **0** |
| Blocs non uniformes, panneau | — | **3,0 %** | **0,01 %** |
| Blocs non uniformes, titre | — | **13,4 %** (texte décalé d'une fraction de pixel) | **0 %** |

**Revue visuelle** : la version DOM présente des **pixels clairs parasites aux coins de chaque case**, probablement dus à l'échantillonnage CSS des fonds tirés de l'atlas. Son titre est légèrement décalé. La version canvas est nette, sans artefact.

## Conclusions

1. **La performance ne départage pas** : les deux approches coûtent moins de 0,5 ms par image, même avec le CPU ralenti ×4.
2. **Le canvas est fidèle par construction** : il partage l'atlas, l'extrusion, l'échelle entière et l'arrondi au pixel du monde. En DOM, chaque élément demande des contournements (image séparée par sprite, ajustement fin de la ligne de base du texte), fragiles selon le navigateur et le moteur de rendu des polices du système.
3. **Le DOM apporte gratuitement l'accessibilité** (boutons sémantiques, focus natif) et la saisie de texte, que le canvas n'offre pas.
4. **Décision** ([ADR 0008](../architecture/adr/0008-game-ui-rendered-in-canvas.md)) : les interfaces de jeu en pixel art sont **rendues dans le canvas**. Elles s'accompagnent d'un **gestionnaire de focus unique** pour le clavier et la manette, d'une **couche sémantique DOM invisible** pour les technologies d'assistance, et de **champs DOM natifs** pour la saisie de texte (chat, nommage, connexion).

---

## Suivi — rendu en basse résolution (décision D-11)

> Reproduire : `pnpm assets:build`, puis `pnpm --filter @cozy/spike-rendering measure:lowres`. Décision : [ADR 0011](../architecture/adr/0011-render-the-world-at-source-pixel-resolution.md).

Faute de PC bureautique (D-11), la scène PixiJS a été mesurée avec un second substitut pessimiste : le **rendu WebGL logiciel** (SwiftShader), qui dessine sur le CPU. Le mode `lowres=1` rend le monde à un pixel par pixel source (480 × 270 au zoom ×4), puis le navigateur l'agrandit par 4 en plus proche voisin.

| Configuration (1920 × 1080, zoom ×4, 100 entités) | Médiane | 99e centile | Images > 20 ms | Calcul JS (p99) | Blocs 4 × 4 non uniformes |
|---|---|---|---|---|---|
| GPU réel (RX 6950 XT), CPU ×4, pleine résolution | 16,7 ms | 16,8 ms | 0 | 4,1 ms | 0 |
| GPU réel, CPU ×4, basse résolution | 16,7 ms | 16,8 ms | 0 | 4,3 ms | 0 |
| GPU logiciel, pleine résolution | 33,3 ms | 66,6 ms | 252 | 1,7 ms | 0 |
| GPU logiciel, basse résolution | 16,7 ms | 16,8 ms | 0 | 1,3 ms | 0 |

**Lecture** : en rendu logiciel, le coût vient du remplissage des pixels écran (eau, terrains et entités superposés), pas du JavaScript. Rendre le monde à la résolution des pixels sources divise ce remplissage par 16 et rétablit 60 images par seconde stables, avec une image identique. La règle est adoptée par l'[ADR 0011](../architecture/adr/0011-render-the-world-at-source-pixel-resolution.md).
