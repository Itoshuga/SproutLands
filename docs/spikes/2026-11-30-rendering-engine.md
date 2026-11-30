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
- Partie 2 du lot 1.2 : panneau d'inventaire en DOM et en canvas (question T2).
- Le chemin critique d'une vraie scène (culling, découpage du terrain en morceaux, éclairage jour/nuit) sera mesuré en phase 2 avec les mêmes outils.
