# ADR 0006 — Pipeline d'assets : manifeste typé, contrôles de provenance et atlas déterministe

- Statut : Accepté (v0 implémentée dans `tools/asset-pipeline`, lot 1.4)
- Date : 2026-11-30

## Contexte

- Les packs sous licence restent hors du dépôt public (ADR 0002). Le jeu doit pourtant référencer leurs sprites par des identifiants stables, indépendants des noms de fichiers incohérents des packs (inventaire, anomalie A2).
- Le navigateur ne doit recevoir que les sprites utilisés, jamais des planches ou des sources complètes.
- Le statut de licence diffère selon le pack : commercial, prototype seulement ou exclu.
- Certaines animations n'existent que dans les sources Aseprite (minage).
- Le rendu pixel-perfect (ADR 0005) exige de neutraliser le saignement entre sprites voisins.

## Décision

1. **Manifeste en TypeScript versionné** (`tools/asset-pipeline/src/manifest/`). Il contient des coordonnées, des pivots et des durées, jamais de pixels. Il déclare trois sortes d'entrées : planche à cellules avec animations par rangée, tileset découpé en tuiles, ou sprites positionnés un à un. Les identifiants suivent le motif `famille.nom`.
2. **Provenance obligatoire** : chaque entrée référence un pack de `sources.ts`, qui reflète le registre des ressources tierces.
   - Un pack `excluded` fait toujours échouer le build.
   - Un pack `prototype-only` le fait échouer en mode `release` et produit un avertissement en mode `dev`.
3. **Intégrité** : chaque fichier source doit avoir l'empreinte SHA-256 consignée par l'audit (`docs/assets/generated/asset-manifest.json`). Un pack modifié localement doit donc être ré-audité avant de pouvoir être construit.
4. **Validation contre les images réelles** : chaque région doit être dans l'image et contenir des pixels visibles. Tous les problèmes sont rapportés en une seule fois.
5. **Sources Aseprite** : export en ligne de commande d'un calque et d'une image, avec un cache adressé par contenu. Le chemin de l'exécutable est lu dans `ASEPRITE_PATH` (fichier `.env` non versionné).
6. **Atlas** : images identiques stockées une seule fois, empaquetage en étagères déterministe, taille en puissance de deux (2048 maximum), **1 px d'extrusion** autour de chaque sprite. PNG déterministe nommé par son contenu (`atlas-<hash>.png`), avec un `atlas.json` au format `cozy-atlas` v1 (`src/atlas-format.ts`). Les sorties vont dans `build/assets/`, qui est ignoré par Git.

## Conséquences

- Un identifiant de sprite renommé ou supprimé est une modification visible et revue dans le manifeste.
- Le build complet n'est possible qu'avec les packs en local (poste de développement ou environnement privé). La CI publique teste le pipeline uniquement sur des packs synthétiques.
- L'atlas v0 faisait 1024 × 512 px (404 images de sprites, 342 uniques) ; le contenu du lot 1.5 le porte à 1024 × 1024 (600 images). Le rognage des cellules vides du personnage pourrait le réduire environ de moitié : optimisation reportée, à décider sur mesure.
- Restent à faire, pour une version ultérieure du lot 1.4 :
  - traitement audio (découpe, mono, normalisation, encodage), qui demande un encodeur à choisir et dépend de la licence de l'audio ;
  - découpage en plusieurs atlas quand le contenu dépassera 2048 px.

- **Polices bitmap** (lot 1.4, décision D-05 ; format d'atlas version 2) : les planches de lettres du pack sont déclarées dans `manifest/fonts.ts` (grille, épaisseur du trait, ordre des caractères). Le pipeline découpe chaque glyphe selon la couleur de l'encre, le rogne à ses colonnes d'encre et l'écrit en blanc, pour que le jeu le teinte. Il **compose** les caractères du français à partir des lettres du pack et de diacritiques originaux, définis en code en deux graisses : capitales accentuées, Œ, Æ, guillemets et points de suspension. Les polices du pack n'ont que des capitales : les minuscules accentuées et les signes typographiques (’ “ ” – ×) réutilisent des glyphes existants. La section `fonts` de l'atlas donne, pour chaque caractère, son image et son avance, ainsi que la hauteur, la ligne de base et l'interligne.
- **Contrôle des glyphes** : les caractères qu'une police sait dessiner se déduisent de sa déclaration et des tables de composition, sans pixel. `pnpm content:check` vérifie donc, aussi en CI, que chaque texte traduit tient dans chaque police du jeu. Le symbole € n'est pas composé : le premier texte qui l'emploiera fera échouer le contrôle (boutique, phase commerciale).

## Alternatives écartées

- **TexturePacker ou outil commercial** : licence supplémentaire, pas de contrôle de provenance ni d'intégrité, résultat moins déterministe.
- **Manifeste en JSON avec génération de types** : étape de génération supplémentaire, alors que Node exécute le TypeScript directement.
- **Bibliothèques d'image natives (sharp)** : dépendance binaire lourde, injustifiée pour des recadrages au pixel près.
