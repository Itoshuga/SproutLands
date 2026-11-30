# ADR 0007 — PixiJS 8 pour le rendu du monde

- Statut : Accepté. Remplace la brique « rendu client : Phaser » de l'ADR 0003 ; le reste de l'ADR 0003 est inchangé. Le porteur du projet peut s'y opposer : aucun code de jeu n'en dépend encore.
- Date : 2026-11-30
- Preuves : [rapport d'essai du 2026-11-30](../../spikes/2026-11-30-rendering-engine.md)

## Contexte

L'ADR 0003 proposait Phaser sous réserve d'un essai mesuré (question T1). L'essai a rendu la même scène avec Phaser 4.2.1 et PixiJS 8.23.0, en appliquant les conventions de l'ADR 0005.

## Décision

Le rendu du monde utilise **PixiJS 8** (WebGL, version figée par le lockfile). Le jeu fournit ses propres couches autour du moteur :
- caméra à zoom entier et à arrondi au pixel source ;
- lecture des animations à partir de l'atlas `cozy-atlas` ;
- tri en profondeur par l'ordonnée du pivot ;
- découpage du terrain ;
- entrées, audio, simulation et réseau, déjà prévus comme modules indépendants du moteur.

PixiJS reste confiné à une couche d'adaptation `render/` du client : aucune règle de jeu ni aucun état ne doit en dépendre.

## Justification (mesures)

- **Netteté** : 0 bloc non uniforme de ×2 à ×6, à égalité avec Phaser.
- **CPU** : travail par image équivalent, environ 1 ms à CPU ×4 avec 100 entités.
- **GPU** : 1 appel de dessin par image, comme Phaser.
- **Mémoire** : tas JS d'environ 20 Mo, contre 36 à 56 Mo pour Phaser.
- **Téléchargement** : environ 178 Ko compressés, contre 358 Ko pour Phaser. Le budget de chargement initial (≤ 10 Mo) et la cible bureautique favorisent la solution légère.
- **Adéquation à l'architecture** : PixiJS ne fait que le rendu. Les fonctions intégrées de Phaser (scènes, physique, tilemaps, son, entrées) seraient inutilisées ou en double avec nos modules.

## Conséquences

- Nous écrivons et testons nous-mêmes la caméra, le lecteur d'animations et la gestion du terrain. Leur version d'essai tient en une centaine de lignes.
- Règle de performance issue de l'essai : aucun changement d'animation ni aucune image ne doit allouer de mémoire en régime établi.
- Le son n'étant pas fourni par PixiJS, un module audio propre (Web Audio) est à prévoir.
- À revoir si la validation sur machine bureautique (D-11) contredit les mesures.

## Alternatives

- **Phaser 4** : viable et mesuré à égalité sur le CPU et la netteté, mais deux fois plus lourd et redondant avec notre architecture.
- **Moteur WebGL maison** : contrôle total, mais coût de développement et de maintenance injustifié face à PixiJS.
