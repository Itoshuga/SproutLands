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

- **Calques de pixels originaux** (lot 3.3, `src/overlay.ts`). Quand le pack n'a pas une petite pièce que ses propres éléments forment presque, le projet la dessine : une grille de lettres, un pixel par lettre, chaque lettre étant une couleur prélevée dans le sprite de base. Le résultat garde ainsi exactement la palette du pack. Seule la grille, création du projet, est versionnée ; les pixels du pack sont combinés au build. Premier usage : la pioche, dessinée sur l'icône de la houe avec ses couleurs (sa tête au lot 3.3, l'icône entière depuis le 2026-12-02).

- Un identifiant de sprite renommé ou supprimé est une modification visible et revue dans le manifeste.
- Le build complet n'est possible qu'avec les packs en local (poste de développement ou environnement privé). La CI publique teste le pipeline uniquement sur des packs synthétiques.
- L'atlas v0 faisait 1024 × 512 px (404 images de sprites, 342 uniques) ; le contenu du lot 1.5 le porte à 1024 × 1024 (600 images). Le rognage des cellules vides du personnage pourrait le réduire environ de moitié : optimisation reportée, à décider sur mesure.
- **Audio** (lot 1.4, ffmpeg installé : décision D-13). Les sons déclarés (`manifest/audio.ts`) passent les mêmes contrôles que les images : provenance, licence et SHA-256 comparée à l'audit. Ils sont ensuite traités :
  1. silence coupé **aux deux bords seulement** (le flux est inversé pour couper la fin), si bien qu'une pause interne est conservée ;
  2. passage en mono, dans un fichier intermédiaire en virgule flottante, qui sert à la fois à la mesure et à l'encodage : ffmpeg négociait une conversion stéréo-mono différente selon la chaîne de filtres, d'où 3 dB d'écart ;
  3. normalisation de la crête à −3 dBFS, puis vérification après décodage : la crête décodée doit rester sous −1 dBFS, sinon le gain baisse et l'encodage recommence (Opus dépasse la crête de façon imprévisible sur les transitoires très courts) ; le son est refusé au-delà de 5 essais ;
  4. encodage **Opus dans Ogg** à 64 kbit/s, avec une sortie reproductible octet pour octet, et un cache adressé par contenu.

  Chrome, Edge et Firefox, les navigateurs cibles, lisent Opus nativement ; un repli AAC sera ajouté si une cible l'exige. La normalisation porte sur la crête et non sur la sonie (LUFS), mesure peu fiable pour des sons de moins de 400 ms ; le volume relatif de chaque son se règle au mixage (`gainDb`, catégories de volume). Résultat sur les 22 sons du pack : 18 Mo de WAV deviennent 266 Ko d'Opus. Ces sons sont réservés au prototypage tant que la licence n'est pas confirmée (D-06) : la construction en mode publication les refuse.
- Reste à faire : découper l'atlas en plusieurs textures quand le contenu dépassera 2048 px.

- **Polices bitmap** (lot 1.4, décision D-05 ; format d'atlas version 2) : les planches de lettres du pack sont déclarées dans `manifest/fonts.ts` (grille, épaisseur du trait, ordre des caractères). Le pipeline découpe chaque glyphe selon la couleur de l'encre, le rogne à ses colonnes d'encre et l'écrit en blanc, pour que le jeu le teinte. Il **compose** les caractères du français à partir des lettres du pack et de diacritiques originaux, définis en code en deux graisses : capitales accentuées, Œ, Æ, guillemets et points de suspension. Les polices du pack n'ont que des capitales : les minuscules accentuées et les signes typographiques (’ “ ” – ×) réutilisent des glyphes existants. La section `fonts` de l'atlas donne, pour chaque caractère, son image et son avance, ainsi que la hauteur, la ligne de base et l'interligne.
- **Contrôle des glyphes** : les caractères qu'une police sait dessiner se déduisent de sa déclaration et des tables de composition, sans pixel. `pnpm content:check` vérifie donc, aussi en CI, que chaque texte traduit tient dans chaque police du jeu. Le symbole € n'est pas composé : le premier texte qui l'emploiera fera échouer le contrôle (boutique, phase commerciale).

## Alternatives écartées

- **TexturePacker ou outil commercial** : licence supplémentaire, pas de contrôle de provenance ni d'intégrité, résultat moins déterministe.
- **Manifeste en JSON avec génération de types** : étape de génération supplémentaire, alors que Node exécute le TypeScript directement.
- **Bibliothèques d'image natives (sharp)** : dépendance binaire lourde, injustifiée pour des recadrages au pixel près.
