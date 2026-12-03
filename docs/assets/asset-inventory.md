# Inventaire des assets — analyse

> Statut : audit initial (phase de préproduction), relevé le 2026-11-30.
> Données brutes : [`generated/asset-catalog.md`](generated/asset-catalog.md) et [`generated/asset-manifest.json`](generated/asset-manifest.json), régénérables avec `pnpm assets:audit`. Les commandes du §2 sont celles exécutées pendant l'audit ; l'outil a depuis été porté en TypeScript, et ses tests tournent avec `pnpm test`.
> Licences et provenance : [`../legal/third-party-register.md`](../legal/third-party-register.md).

Ce document distingue trois niveaux de preuve :
- **Mesuré** : obtenu par l'outil d'audit ou par un script de vérification (commandes en §2).
- **Observé** : constaté par inspection visuelle des planches agrandies.
- **Supposé** : hypothèse raisonnable à confirmer (dans le futur visualiseur de sprites ou auprès de l'autrice).

## 1. Synthèse

| Indicateur | Valeur |
|---|---|
| Fichiers | 538 (22,2 Mo) : 478 PNG, 18 sources Aseprite, 15 GIF d'aperçu, 22 WAV, 5 TTF |
| Poids réel des images | ≈ 4,3 Mo ; l'audio représente 81 % du volume (18 Mo) |
| Packs identifiés | Sprout Lands Asset Pack (Premium), Sprout Lands UI Pack (Premium, avec la mise à jour Emoji), contenus « Early Access » (probablement le *Free Gift — sorry pack*) |
| Ressources Solaria | **Aucune** (recherche sur les noms de fichiers et dossiers) |
| Fichiers de licence fournis avec les packs | **Aucun** (ni LICENSE, ni README, ni PDF) |
| Grille de référence | Tuiles 16 × 16 px ; personnage en cellules de 48 × 48 px |
| Palette de référence | 97 couleurs (`Sprout Lands defautlt palette.png`) |
| Doublons | 12 groupes de fichiers identiques octet pour octet, plus 1 paire identique au pixel près |

**Verdict.** La base graphique couvre bien le cœur de la boucle cozy : terrain avec autotiles, eau animée, personnage et outils, cultures, arbres, ressources, mobilier, interface. Cette couverture est suffisante pour un *vertical slice* de qualité.

Quatre lacunes structurantes doivent cependant être traitées avant ou pendant la production :
1. Aucune personnalisation modulaire du personnage.
2. Une identité sonore quasi inexistante.
3. Des polices sans aucun caractère accentué.
4. Un statut de licence incertain pour l'ensemble du dossier « Early Access », y compris l'audio.

## 2. Méthode et vérifications exécutées

| Vérification | Commande ou outil | Résultat |
|---|---|---|
| Inventaire complet | `node tools/asset-audit/audit-assets.mjs` | 538 fichiers, 0 erreur de lecture, sortie déterministe (hash identique sur deux exécutions) |
| Tests de l'outil | `node --test "tools/asset-audit/test/*.test.mjs"` | 12 tests, 12 réussis |
| Exactitude du décodeur PNG | Script ponctuel comparant chaque image décodée avec Pillow 12.3 (hors dépôt) | 478 / 478 images identiques au pixel près |
| Contenu audio réel | Analyse du signal (désormais intégrée à l'outil) | Voir §5.12 |
| Couverture des polices | Lecture de la table `cmap` (intégrée à l'outil) | Voir §5.11 |
| Calques Aseprite du personnage | Emprise des cels par calque (intégrée à l'outil) | Animation de minage présente dans la source, absente du PNG exporté |
| Inspection visuelle | Agrandissement ×2 à ×6 avec grille de ~40 planches clés (aperçus jetables, hors dépôt) | Contenus et grilles décrits en §5 |

**Limites.** Le sens exact de certaines rangées d'animation (impact ou vent pour les arbres, étapes de la pêche) et la cartographie case par case des planches d'objets n'ont pas été validés image par image. Ils le seront dans le visualiseur de sprites prévu en phase 1.

## 3. Identification des packs

| Dossier local | Pack d'origine (probable) | Indices |
|---|---|---|
| `Characters/`, `Animals/`, `Objects/`, `Tilesets/`, `Sprout Lands color pallet/` | **Sprout Lands — Asset Pack, version Premium** | Présence de `Premium Charakter Spritesheet.png` et des animations premium (course, actions d'outils), et des mises à jour décrites sur la page (plantes, vaches, outils, tuiles, poules). Les fichiers « Basic » et « Free » appartiennent au palier gratuit, inclus dans le Premium. |
| `UI Sprites/`, `emojis/`, `fonts/` | **Sprout Lands — UI Pack, version Premium** | Fichier `Teemo premium emote animations…` ; mise à jour « Emoji -UI- Update » ; l'autrice indique que la police figure dans les deux packs. |
| `Early Access/` (Dungeon, halloween, Ocean, Plant update 2, Sprout winter, Village) et `Audio/` | **Sprout Lands — Free Gift « sorry for the delay »** (supposé) | La page annonce des « early-access assets », des « sound effects » et des extras ; ses devlogs (hiver, maisons, donjon, automne/halloween) correspondent aux sous-dossiers. À confirmer : l'archive d'origine n'est pas conservée. |
| `Tests/` | Indéterminé (fichiers d'essai de l'autrice) | Contient un personnage humain en cellules de 32 px, d'une autre échelle et d'un autre style, et des essais 8 directions. |

Aucun numéro de version n'est indiqué dans les fichiers. L'empreinte SHA-256 de chaque fichier (manifeste) sert de **référence de version** pour le registre de provenance. Le registre doit être complété par la preuve d'achat et la date de téléchargement des archives.

## 4. Conventions techniques constatées

| Sujet | Constat | Niveau |
|---|---|---|
| Grille | Toutes les planches de terrain et la grande majorité des objets sont des multiples de 16 px. Grille Aseprite déclarée : 16 × 16 dans les 18 sources. | Mesuré |
| Personnage | Cellules de 48 × 48 px. Le corps occupe x ∈ [17, 30], y ∈ [14, 31] dans la cellule, soit la tuile centrale (16–32) de la grille 3 × 3. | Mesuré |
| Pivot proposé | **(24, 32)** dans la cellule : centre bas de la tuile centrale, au niveau des pieds. Il aligne le personnage sur la grille du monde et sert de clé de tri en profondeur (*y-sort*). | Proposé |
| Directions | 4 directions, dans l'ordre **bas, haut, droite, gauche** pour chaque bloc d'action (vérifié visuellement : la rangée 2 regarde vers la droite). Les deux rangées de profil sont des **miroirs horizontaux exacts** (vérifié sur les rangées 2/3, 6/7 et 10/11). | Mesuré |
| Pivot de l'arbre | (24, 43) dans la cellule de 48 × 48 de `tree_sprites.png` : la base opaque du tronc est sur la rangée 42, entre x = 23 et 24 | Mesuré |
| Cadence | Personnage, arbres, objets animés : **100 ms** par image. Animaux : **120 ms**. Eau : **500 ms** (4 images, boucle de 2 s). Valeurs lues dans les sources Aseprite. | Mesuré |
| Tags Aseprite | Absents des sources du personnage et des animaux : les animations y sont séparées **par calques**. Seuls les monstres d'Halloween ont des tags. Le découpage devra donc être décrit dans nos propres manifestes d'animation. | Mesuré |
| Transparence | Alpha binaire pour les sprites. Les pixels semi-transparents sont réservés aux ombres portées (arbres, maisons, objets) ; les ombres des maisons du Village sont des fichiers séparés. | Mesuré |
| Palette | Les sprites du pack principal sont en général à plus de 95 % dans la palette de 97 couleurs. Les variantes et ajouts ultérieurs en sortent : poule bleue 6,7 %, cerisier 34 %, sol foncé 18–22 %, icônes blanches 0 %. La palette fournie est donc une palette **de base**, pas une palette exhaustive. | Mesuré |
| Autotiles | Disposition 11 × 7 tuiles (176 × 112 px) d'un autotile « blob » de 47 tuiles fondé sur les 8 voisins. Les planches « Bitmask references » documentent la correspondance. | Observé |
| Composition du terrain | La planche « TILE LAYERS » montre la composition prévue par l'autrice : eau → sable (avec liseré clair contre l'eau) → herbe → herbe foncée, en couches superposées. | Observé |

## 5. Inventaire par famille

### 5.1 Terrain et autotiles — `Tilesets/ground tiles/`

| Ressource | Format | Contenu | Usage prévu |
|---|---|---|---|
| `New tiles/Grass_tiles_v2`, `Grass_Tile_Layers(2)`, `Darker_Grass_*` | 176 × 112, blob 47 | Herbe claire ou foncée, avec ou sans liseré, et 12 tuiles de variation (touffes, fleurs, mousse) | Couches d'herbe de l'île |
| `New tiles/Soil_Ground_Tiles`, `Darker_Soil_*` | 176 × 112 | Sable/terre avec liseré clair contre l'eau | Couche de base de l'île (rivage) |
| `New tiles/Stone_Ground_*` | 176 × 112 | Sol pierreux | Zones minérales, chemins |
| `New tiles/*Hill*`, `*Slopes*` | 176 × 112, 96 × 48 | Falaises (bord brun) et escaliers taillés | Relief (à arbitrer : hors périmètre du *slice*) |
| `New tiles/Bush_Tiles` | 176 × 176 | Haies en autotile et remplissage dense | Bordures végétales |
| `New tiles/simpel versions/` | 16 × 16 unitaires | Découpe simplifiée de l'herbe v2 | Référence |
| `Old tiles/` | divers | Ancienne génération (herbe, collines, terre labourée) | **Terre labourée uniquement** (`Tilled_Dirt*` n'a pas d'équivalent dans `New tiles`). **Utilisée au lot 3.4** : `Tilled_Dirt_Wide.png` (`terrain.tilled`, 11 × 7 tuiles de 16 px). Son bloc 3 × 3 aligné sur la grille, ses bandes, sa parcelle isolée et ses coins intérieurs sont assemblés selon les quatre voisins de chaque case (`apps/client/src/world/soil-tiles.ts`). Le *blob* de `Tilled_Dirt.png` est décalé d'une demi-tuile : 26 des 47 configurations seulement s'y alignent, il n'est donc pas utilisé. La terre humide est la même tuile, assombrie par une teinte |
| `Water.png`, `water frames/` | 4 × 16 × 16 | Eau unie à 2 couleurs, 4 images × 500 ms | Océan (insuffisant seul, voir §7) |
| `Bitmask references *`, `TILES PREVIEW*`, `TILE LAYER EXAMPLE` | aperçus | Documentation de l'autrice | Référence, ne pas embarquer |

### 5.2 Personnage et outils — `Characters/`

| Ressource | Format | Contenu |
|---|---|---|
| `Premium Charakter Spritesheet.png` | 384 × 1152 = 8 colonnes × 24 rangées de 48 px | 6 animations × 4 directions × 8 images : rangées 0–3 attente, 4–7 marche, 8–11 course, 12–15 labour, 16–19 coupe, 20–23 arrosage. Dans chaque bloc : face, dos, profil, profil miroir. |
| `Charakter Spritesheet and animations.aseprite` | 432 × 1344 (28 rangées) | Source des animations précédentes, plus **le minage (« Mining », rangées 24–27), absent du PNG**. Un export depuis Aseprite suffit pour l'obtenir. |
| `Basic Charakter Spritesheet.png` / `Basic Charakter Actions.png` | 4 × 4 et 2 × 12 cellules de 48 px | Version gratuite simplifiée (2 images par action) |
| `Tools.png` | 96 × 96, 36 sprites de 16 px | Outils tenus en main (arrosoir, houe, hache…) en plusieurs orientations ; cartographie fine à faire dans le visualiseur |
| `water from wateringcan frames.png` | 432 × 144 | Gouttes de l'arrosoir par direction, 9 images |

Le personnage est un petit chat (« Teemo » dans les noms de fichiers de l'interface), dessiné **d'un seul tenant**. Il n'a ni couche de vêtements, ni coiffure, ni accessoire séparé.

### 5.3 Cultures et objets d'inventaire

| Ressource | Format | Contenu |
|---|---|---|
| `Objects/Farming Plants.png` | 80 × 240 = 5 × 15 tuiles | **14 cultures** identifiées rangée par rangée (2026-11-30) : maïs, carotte, chou-fleur, tomate, aubergine, fleur bleue, laitue, blé, citrouille, panais, rose, betterave, fruit-étoile, concombre. **4 stades** de 16 px chacune (colonnes 0–3), sauf le maïs : 5 stades, dont les deux derniers font deux tuiles de haut (sommets sur la rangée 0). |
| `Objects/Items/Farming Plants items.png` | 32 × 240 | Sachet de graines (colonne 0) et récolte (colonne 1) pour chaque culture, dans le même ordre de rangées que les plants |
| `Early Access/Plant update 2/Farming Plants v2(.png, watered)` | 112 × 528 = 7 × 33 | Génération v2, plus riche, avec une **variante arrosée** |
| `Early Access/Plant update 2/Farming Plants items v2.png` | 80 × 224 | Icônes v2 |
| `Objects/Items/All items.png` / `items-spritesheet.png` | 128 × 240 | Graines, récoltes, outils, bois, planches, pierre, bocaux (lait, confitures), œufs de couleur |
| `Objects/Items/*` (autres) | — | Sous-ensembles, souvent en double (§6) |
| `Objects/Items/fruit and berries items.png` (première rangée) | cases de 16 px | Pomme, orange, poire, pêche. **Utilisées** (lot 4.10) : `icons.fruits/apple` (0, 0) et `icons.fruits/pear` (32, 0), icônes des objets pomme et poire |
| `Objects/Items/item shadow.png` | 16 × 16 | Ombre d'un objet posé (lignes opaques 12–15, alpha 30). **Utilisée** (lot 4.9) : `objects.ground/shadow`, sous les objets tombés au sol, l'icône flottant 2 px au-dessus |

### 5.4 Arbres, végétation et ressources

| Ressource | Format | Contenu |
|---|---|---|
| `Objects/Tree animations/tree_sprites.png` | 576 × 192 = 12 × 4 cellules de 48 px | Rangées de 1, 4, 6 et 12 images. La rangée 0 est exactement `nature.trees/oak` (x 12–35, y 13–43, mesuré le 2026-12-03) ; dans la rangée 1, le houppier s'écrase puis gonfle (cellules 0 et 1), puis revient au repos. **Utilisée** (lot 4.10) : `nature.tree-anim/grow`, 4 images de 100 ms, quand les fruits repoussent. Rangées 2 et 3 (balancement : sens à confirmer) non utilisées |
| `Objects/Tree animations/Fruit animations without tree/no_tree_appel_sprites.png`, `no_tree_pear_sprites.png` | 576 × 240, cellules de 48 px | Les fruits seuls, dans les cellules de l'arbre nu : dessinés sur `tree_sprites.png`, ils donnent exactement les cellules du pommier et du poirier (vérifié cellule par cellule pour les quatre fruits). **Utilisés** (lot 4.10) : `nature.fruit-apple` et `nature.fruit-pear`, rangée 0 (`hanging`, les fruits portés) et rangée 1 (`grow`, les fruits qui repoussent). Pivot (24, 43) comme l'arbre. Les fichiers orange et pêche existent aussi, non utilisés |
| `tree apple/orange/peach/pear sprites` | 576 × 240 | Mêmes animations avec fruits, plus la chute des fruits |
| `tree_fall_animation_sprite_sheet.png` | 832 × 48 = **13 cellules de 64 × 48** (mesuré le 2026-12-02 ; « 32 × 48 » était faux) | Le chêne tombe vers la gauche, son houppier éclate en feuilles, la souche reste. Sa première cellule est exactement `nature.trees/oak` (x 28–51, y 13–43) et sa dernière, la souche moyenne. **Utilisé** (lot 4.9) : `nature.tree-fall/fall`, 100 ms par image, en miroir pour tomber à droite ; pour le chêne, puis pour le pommier et le poirier, dessinés en chêne nu (lot 4.10). La chute composée du jeune arbre la suit image par image (lot 4.11) |
| `Objects/Trees, stumps and bushes.png` | 192 × 112 | Arbres statiques, fruitiers, buissons à baies, grand arbre, troncs, souches. Le pommier et le poirier statiques ne sont **plus utilisés** (lot 4.10) : ces arbres sont dessinés en chêne nu plus leur couche de fruits. Le pommier statique diffère du chêne nu sous sa couche de fruits par **3 pixels**, un reflet par pomme (175, 103, 118 au lieu de 163, 91, 112) ; le poirier statique est identique (mesuré le 2026-12-03). Le jeune arbre debout (`nature.trees/young`), couché (région x 34–63, y 84–95, tombé vers la gauche, mesurée le 2026-12-03, pivot (30, 11) juste après le tronc cassé) et la petite souche sont **utilisés** pour composer sa chute au build : `nature.tree-fall-young/fall`, 13 images de 72 × 48, pivot (48, 43) (lot 4.11) |
| `Objects/Mushrooms, Flowers, Stones.png` | 192 × 80 | Champignons, fleurs (dont tournesol), touffes, rochers petits à grands (3 × 2 tuiles) |
| `Objects/Water Objects.png` | 192 × 32 | Rochers immergés, roseaux, nénuphars, flaques |
| `Early Access/Plant update 2/` | divers | Biomes bouleau, cerisier en fleur et pin (plantes aquatiques incluses), chute d'arbres par essence (avec ou sans tronc), bois et champignons en objets |

### 5.5 Constructions, mobilier et décor

| Ressource | Contenu |
|---|---|
| `Fences.png`, `Chest.png`, `signs.png`, `New tiles/Stone_Ground_Tiles.png` | **Lot 3.6**, objets posés dans le monde. Clôtures : les 4 premières colonnes joignent un poteau à ses voisins (les 16 combinaisons, mesurées sur les pixels des bords), les 4 dernières sont des pièces cassées, non utilisées. Chemin : le sol de pierre des nouvelles tuiles, en *blob* comme le terrain, car les pas japonais de `Stone_Path.png` débordent de leurs cases. Coffre : ouverture en 5 images, avec un temps d'anticipation (écrasé). Panneau : le panneau vierge |
| `Tilesets/Building parts/Wooden_House_Walls/Roof_Tilset` | Maison en bois modulaire (murs, toit, cheminée). **Lot 4.6** (`manifest/house.ts`, régions mesurées le 2026-12-02). Les neuf pièces de murs : les murs latéraux font 5 px, sur le bord intérieur des cellules extérieures. La fenêtre est un trou dans la façade, où le sol posé dessous paraît comme une fenêtre éclairée. Le toit est découpé par rangées (bord, pans en quatre dispositions, faîte, avant-toit), avec sa cheminée. Non utilisés : les pièces de toit en croix (un toit qui tourne) et la seconde cheminée (d'un autre style). L'icône de la maison est la cellule de sa porte fermée : **écart**, à remplacer par une icône originale de maison (phase 9) |
| `door animation sprites`, `Mailbox Animation Frames` (71 images dans la source) | Portes et boîte aux lettres animées. **Lot 4.6** : la porte de la maison, 6 images de 50 ms, jouées dans un sens pour l'ouvrir et dans l'autre pour la fermer. Boîte aux lettres **reportée** (lot 4.5) : son animation n'a de sens qu'avec un courrier (dimension sociale, phase 8) |
| `Basic_Furniture`, `Early Access/.../new Wooden Furniture` | Lits, tables, chaises, horloges, tapis, plantes, tableaux, en plusieurs essences. **Lot 4.5** (`manifest/furniture.ts`, régions mesurées par composantes connexes) : lits aux trois couvertures, tête au nord ou au sud (16 × 32), commode, chaise tournée à droite ou à gauche, fauteuil, tabouret, table, table de chevet, trois lampes, trois plantes en pot, trois petits tapis (16 × 13, à plat). Icônes : celles, détourées, du mobilier en bois de l'Early Access (rangée du chêne, mêmes quatre bruns que `Basic_Furniture`) ; à défaut (lampes, pots, tapis), la cellule du meuble, sans contour : **écart de style** entre icônes, à reprendre par des icônes originales (phase 9). Non utilisés : tableaux et horloges murales (une couche « mur » sur le mur du fond de la maison, reportée au-delà du lot 4.6), horloge de table (posée sur un meuble, couche à prévoir), grands tapis (24 px de large, sans icône de 16 px). Le panier de pique-nique vient de `Plant update 2/piknik/` |
| `Chest.png`, `Early Access/.../Furniture/*_Chest.png` | Coffres avec ouverture animée, en 6 matières (chêne, bouleau, cerisier, pin, argent, or) |
| `Fences`, `Fence gates animation sprites` | Clôtures en autotile, portillons animés (160 × 48). Portillons **reportés** (lot 4.5) : ils s'ouvrent au passage et se raccordent aux clôtures, donc relèvent des enclos de l'élevage (phase 7) |
| `Paths`, `Stone_Path`, `Wooden_Bridge(_v2)` | Chemins en planches ou pierre, ponts |
| `Animal Structures/` | Poulaillers (6 couleurs, 2 tailles), éléments de grange, abreuvoir |
| `Objects/work station.png`, `Water well.png`, `signs*.png`, pique-nique | **Lot 3.5** : l'établi est posé sur l'île (emprise 2 × 1 cases). Les icônes du coffre fermé (`Chest.png`), de la clôture (pièce centrale de `Fences.png`), du pas japonais (`Stone_Path.png`) et du panneau vierge (`signs.png`) servent aux objets fabriqués ; leurs sprites dans le monde arrivent avec le placement (lot 3.6). Établi (artisanat), puits, 24 panneaux de cultures. Puits (32 × 32) **reporté** au lot 4.5 : l'arrosoir n'ayant pas de réserve d'eau, il ne serait qu'un décor ; il prendra son sens avec une réserve à remplir |
| `Objects/Boats.png` | Barque (plusieurs variantes, sillage) : **base visuelle du futur bateau** |
| `Early Access/Village pack/` | Petites maisons (9 couleurs), huttes, maisons en brique, ombres séparées, portes |

### 5.6 Animaux — `Animals/`

| Espèce | Format | Animations (calques des sources) | Remarques |
|---|---|---|---|
| Vache adulte | Cellules de 32 × 32, 8 × 8 | Clignement, queue, marche, coucher/lever, sommeil, manger (2), cœur | **Vue de profil uniquement** (retournement horizontal pour l'autre côté). 5 robes. |
| Veau | Cellules de 32 × 32 | Attente, marche, saut, assis, sommeil, manger, cœur | 5 robes |
| Poule | Cellules de 16 × 16, 8 × 27 | Marche libre, regard, ponte au nid ou dans l'herbe, sommeil, manger, envol/atterrissage, cœur | 5 couleurs (la bleue est hors palette) |
| Poussin, œuf | Cellules de 16 × 16 | Animations de poussin ; œufs animés (éclosion probable) | 5 couleurs |
| Early Access | — | Abeille et ruche, grenouille, souris, araignées, fantôme | Faune d'ambiance ; les araignées ont des animations d'**attaque** et de **blessure** |

### 5.7 Pêche et océan — `Early Access/Ocean Pack/`

- Pêche en 3 orientations : 1536 × 288, cellules de 48 px, rangées de 13, 7, 17, 11, 8 et 32 images (lancer, attente, touche, ferrage, prise : à confirmer).
- Nage : 384 × 384.
- Une trentaine de prises de 16 px (poissons, crustacés, déchets, coffre au trésor).
- Silhouettes de poissons nageant (3 tailles).
- Éclaboussures et cannes à pêche.

### 5.8 Saisons et événements — `Early Access/`

- **Hiver** : tuiles de neige en autotile, glace, sapins enneigés, bonhommes de neige, cadeaux animés, feu de camp et flamme animée (16 images), flocons.
- **Automne / Halloween** : herbe d'automne (4 autotiles), arbres roux et morts, tombes, citrouilles, bougies, nid d'araignée, friandises.
- **Printemps** (de fait) : biome cerisier en fleur.

Les saisons sont donc couvertes **visuellement pour le décor**, mais aucune déclinaison saisonnière n'existe pour les cultures ni pour les tuiles de base en été.

### 5.9 Interface — `UI Sprites/` et `emojis/`

| Ressource | Contenu |
|---|---|
| `ALL UI ASSETS on one sheet.png` | Planche maîtresse 896 × 896 : boutons carrés et ronds en 3 teintes avec état pressé, cadres et panneaux (9-slice), curseurs, interrupteurs, jauges, flèches, PLAY, cœurs, étoiles, pièces, bulles |
| `buttons/` | Boutons carrés 19 × 26, 26 × 19, 26 × 26 et petits ; boutons ronds colorés ; boutons-icônes (cellules de 24 px) |
| `Icons/` | ~80 icônes de 16 px en 4 tons plus blanc et vert (réglages, aide, trophée, couronne, musique, volume, panier, `$`, maison, alimentation…) ; cœurs, étoiles, pièces, humeurs |
| `Dialouge UI/` | Boîtes de dialogue (3 tailles, avec cadre portrait), fonds de portrait, indicateur « continuer » (7 images), émotes animées de Teemo (basique et premium) |
| `Other UI sprites/` | Panneau « Settings », curseurs de glissière, coches et croix (états pressés), sélecteurs de case en coins (6 styles × 4 images), **jauge circulaire de 37 images** (énergie ou progression) |
| `Mouse sprites/` | 12 curseurs de 16 px (flèche, patte de chat, triangle) |
| `emojis/` | ~390 émojis (visages, cœurs, pouces, pièces…), bulles de dialogue en 6 couleurs et 3 tailles, mini-émotes |
| `emojis/emoji style ui/` | Barre d'inventaire avec cases, briques de case, jauges de cœurs, **interface météo** (cadres horloge/météo, 65 grandes et 18 petites icônes météo, thermomètre) |

Il y a assez de matière pour fonder le design system : 9-slices, états survol/pressé/désactivé à dériver, icônes, jauges.

**Absents** : glyphes de touches clavier et de manette (annoncés par l'autrice pour une mise à jour future), interface de carte, arbre de compétences, journal de quêtes. Ces écrans seront composés à partir des 9-slices, avec des icônes originales.

### 5.10 Donjon — `Early Access/Dungeon Pack/`

Murs et sols de grotte orange, rails et wagonnets, interrupteur, accessoires, objets, ennemis (chauves-souris, slime). **Hors périmètre** : le combat et les donjons sont exclus des premières phases (CLAUDE.md §3).

### 5.11 Polices — `fonts/`

5 polices TTF de Cup Nooble, version 1.0 : `5x4`, `5x5`, `7x5`, `7x7` et `8x14`. Elles sont accompagnées de planches PNG et d'aperçus.

| Mesure | Résultat |
|---|---|
| Points de code couverts | 81 par police |
| ASCII imprimable manquant | `` # $ % & @ [ \ ] ^ _ ` { \| } ~ `` |
| Caractères français | **Aucun** : ni `é è à ç ù â ê î ô û ë ï ü ÿ œ æ`, ni majuscules accentuées, ni `« » € ’` |
| Métadonnées | Pas de copyright ni de texte de licence dans la table `name` ; drapeau OS/2 `fsType` = 4 (« preview & print ») |

**Conséquence** : ces polices ne peuvent pas afficher une interface en français. La licence Premium autorise la modification. Deux options : étendre les polices avec les glyphes manquants (création originale dans le même style), ou adopter une police pixel sous licence libre (OFL) à couverture Latin-1 étendue, compatible avec le style. **Décision à prendre avant la phase 3** (voir le registre des décisions). **Décision D-05 (2026-11-30)** : les polices sont complétées en pixel art. Le pipeline compose les capitales accentuées, Œ, Æ, les guillemets et les points de suspension à partir des lettres du pack et de diacritiques originaux ; chaque police passe de 81 à 125 caractères. Épreuve : vue « polices » du visualiseur (`pnpm devtools`).

### 5.12 Audio — `Audio/`

22 WAV en PCM 16 bits, 22 050 Hz, stéréo. Mesures :

| Constat | Détail |
|---|---|
| Durée apparente | 7 967 ms (24 964 ms pour `phone_*`) |
| Son réellement audible (> −50 dBFS) | **62 ms à 1,56 s** (`phone_*` : 6,2 s) ; le reste est du silence de remplissage |
| Canaux | Gauche = droite sur les 22 fichiers (mono stocké en stéréo) |
| Niveaux crêtes | De −13,9 à −28,4 dBFS : volumes non homogènes |
| Métadonnées | Aucune (ni artiste, ni copyright) |
| Nature | Courts sons d'interface ou expressifs : `bing`, `bip`, `blup`, `boo`, `flute`, `phone`, `punch`, `squick` |

Après découpe, conversion en mono, normalisation et compression (Ogg/Opus), l'ensemble tiendrait en quelques dizaines de kilo-octets. Ces fichiers ne fournissent **aucun** des sons centraux du jeu : outils, pas selon la surface, récolte, eau, animaux, ambiance, musique.

**Sons faits par le jeu (lot 3.8)** : en attendant une identité sonore (D-17), le client synthétise ses propres sons (`apps/client/src/audio/synth.ts`, création originale, aucune ressource tierce) : `ambience.surf` (ressac, boucle de 16 s, 24 kHz), `step.{grass,sand,soil,stone,wood}.{1,2,3}` (pas) et `ui.press` (clic des boutons). Ils sont déterministes, testés, et s'écoutent sur le banc d'écoute des outils internes (`/sounds.html`). La surface d'un objet sur lequel on marche vient du contenu (`surface` des objets posés, contenu 0.7.1).

## 6. Anomalies et dette d'assets

| # | Anomalie | Traitement proposé |
|---|---|---|
| A1 | 12 groupes de fichiers en double (ex. `Egg items.png` = `egg-items.png`, `STONE PATH.png` = `Stone_Path.png`, `Water.png` en deux exemplaires) et 1 paire identique au pixel près (`oak tree sprites.png` = `tree_sprites.png`) | Le pipeline référence **une seule** source par identifiant ; aucune suppression dans `assets/` |
| A2 | Noms de fichiers incohérents ou fautifs (`Charakter`, `Dialouge`, `meterials`, `Chikcen`, `chost`, `snomwflakes`, `defautlt`, `animaions`, `appel`, `Herat`, `Seperated`, `HiIls`, `NortWest`, `Selectorst`…) | Identifiants stables propres au projet (ex. `character.player.base`), découplés des chemins bruts par un manifeste de correspondance |
| A3 | Minage présent dans la source Aseprite mais pas dans le PNG | Export Aseprite, sans dessin. **Vérifié le 2026-11-30** avec Aseprite 1.3.18.6 en ligne de commande (`-b --layer "Layer 1" --frame-range 0,0 … --save-as`) : les rangées 0–23 exportées sont identiques au pixel près au PNG Premium, et les rangées 24–27 (minage) contiennent 8 images chacune. Export à automatiser dans le pipeline (lot 1.4). |
| A4 | Audio rempli de silence, stéréo redondante, niveaux hétérogènes | **Traité** par le pipeline (lot 1.4) : bords coupés, mono, crête normalisée et vérifiée après décodage, Opus ; 18 Mo → 266 Ko |
| A5 | Polices sans accents et ASCII incomplet | Voir §5.11 |
| A6 | Deux générations coexistent (`Old tiles` / `New tiles`, cultures v1 / v2, arbres) | Choisir explicitement une génération par famille (§8) |
| A7 | Les variantes et packs tardifs sortent de la palette de base | Établir une **palette maîtresse du projet** à partir des sprites retenus, pour les créations originales |
| A8 | Aucune ombre séparée pour la plupart des sprites, contrairement aux maisons du Village | Convention à fixer : ombres intégrées ou couche d'ombres générée |

## 7. Lacunes au regard de la vision

| Besoin (CLAUDE.md) | Disponible ? | Proposition |
|---|---|---|
| Personnalisation du personnage (tenues, coiffures, chapeaux, accessoires) et cosmétiques | **Non** : sprite unique | Système « paper doll » original : couches dessinées sur les 192 images du sprite Premium, ou ancrage d'accessoires par table de décalages par image. **Gros chantier artistique**, à cadrer tôt. |
| PNJ (marchands, habitants) | Non | Créations originales dans le style du pack |
| Compagnons cosmétiques | Non (les animaux sont du bétail) | Créations originales (obligatoires pour la boutique, CLAUDE.md §7) |
| Eau « vivante » (écume animée sur les rivages, reflets, profondeur) | Partiel : eau unie animée et liseré fixe sur le sable | **En partie traité** (lot 2.2) : vaguelettes d'écume et scintillements originaux, dessinés en code dans le client. Reste la variation de profondeur |
| Cycle jour/nuit, éclairage | Non | Teinte globale par palette et shader, sprites de lumière (bougies et feux existants) |
| Météo (pluie, vent, ombres de nuages) | Flocons et icônes uniquement | Particules et superpositions originales |
| Particules de *game feel* (poussière, feuilles, éclats, éclaboussures) | Partiel (gouttes d'arrosoir, feuilles de chute d'arbre, éclaboussures de pêche) | Petit jeu de particules original |
| Minerais, gemmes, machines de transformation | Pierre seulement ; ruche et bocaux | Créations originales selon les besoins de la phase 7 |
| Icône de pioche | **Absente** du pack (les icônes d'outils se limitent à l'arrosoir, la hache et la houe ; seule l'animation de minage du personnage en tient une) | **Dessinée par le projet** (lot 3.3, redessinée le 2026-12-02 après l'avis du porteur du projet) : une tête en croissant à deux pointes, plantée au milieu du manche comme dans l'animation de minage du pack. Ombrage de la hache et de la houe (contour gris moyen côté lumière, reflet clair dessous, gris foncé côté manche) ; manche sur le motif de celui de la houe. Toutes les couleurs sont prélevées sur l'icône de la houe (`icons.tools/pickaxe`, calque de pixels originaux, ADR 0006) |
| Caisse du marchand | **Absente** du pack (coffres seulement ; les coffres d'Early Access ne sont pas utilisés, licence non confirmée) | **Dessinée par le projet** (lot 6.3) sur la case du coffre fermé, dans ses couleurs : lattes de bois, cerclage doré, pièce au centre |
| Sons (outils, pas, ambiance, musique, météo, animaux) | Quasi aucun | **En partie traité** (lot 3.8) : pas selon la surface, ressac et clic des boutons synthétisés par le jeu, provisoires. Restent la musique, la météo, les animaux et des bruitages enregistrés : production originale ou banque sous licence vérifiée (D-17) |
| Glyphes clavier/manette, carte, quêtes, compétences | Non | Icônes originales sur les 9-slices existants |
| Visuels d'extension d'île (chantier, marqueurs de module) | Non | Créations originales (phase 4) |

## 8. Recommandations d'intégration

### 8.1 Conserver, adapter, reporter, exclure

| Décision | Éléments | Justification |
|---|---|---|
| **Conserver** (*vertical slice*) | Tuiles `New tiles` (herbe, sable/terre, pierre), `Tilled_Dirt*`, eau, personnage Premium, outils, cultures (une génération à choisir), objets, arbres et chute, rochers, fleurs, champignons, établi, coffre, clôtures, chemins, UI Pack, palette | Couvrent la boucle planter/récolter/fabriquer/aménager, avec des licences explicites (Premium) |
| **Adapter** | Audio (traitement), polices (extension ou remplacement), minage (export), doublons (dédoublonnage), cultures v1 → v2 si la licence Early Access est confirmée | Utilisables seulement après transformation |
| **Reporter** | Animaux (phase 7), pêche/océan (phase 7), maisons du Village et mobilier v2 (phase 4), saisons hiver/automne/cerisier, abeilles, grenouilles, souris (vie ambiante), météo et émojis/bulles (phases correspondantes), bateau (phase 8, décor possible avant) | Hors périmètre du *slice* ; licence Early Access à confirmer |
| **Exclure pour l'instant** | `Dungeon Pack` (combat), animations d'attaque et de blessure des araignées, dossier `Tests/` (échelle 32 px incompatible, provenance indéterminée), émojis évoquant des consoles de marques tierces | Hors vision cozy ou risque de propriété intellectuelle |
| **Supprimer** | Rien | CLAUDE.md interdit de supprimer des assets arbitrairement ; les exclusions se font dans le pipeline |

### 8.2 Pipeline d'assets cible (phase 1)

1. Les packs bruts restent **hors Git**, dans `assets/` (voir l'ADR 0002).
2. Un **manifeste source** versionné associe chaque identifiant stable (`tile.grass.light`, `character.player.base`, `crop.carrot`) à un fichier brut, une région, une grille, un pivot, des animations (images, durée, boucle) et une boîte de collision. Chaque entrée renvoie à une ligne du registre de provenance.
3. Le pipeline produit des **atlas de textures** avec 1 à 2 px d'extrusion (pas de saignement entre sprites), sans mipmaps, ainsi qu'un JSON d'atlas. Seuls les sprites effectivement référencés sont empaquetés : aucun pack complet n'est servi au navigateur.
4. Pour l'audio : découpe du silence, mono, normalisation (cible LUFS à définir), encodage Ogg/Opus, avec un repli si un navigateur cible l'exige.
5. Des contrôles automatiques font échouer le build en cas de sprite hors grille, de pivot manquant, de couverture de glyphes insuffisante pour les langues activées ou d'asset sans entrée de provenance.

### 8.3 Règles de rendu (rappel de l'ADR 0005)

- Mise à l'échelle **entière uniquement** (×2, ×3, ×4…), échantillonnage au plus proche voisin, `image-rendering: pixelated`.
- Positions de caméra et de sprites arrondies au pixel d'écran du zoom courant.
- Tri en profondeur par l'ordonnée du pivot. Profil gauche obtenu soit par l'image dessinée, soit par retournement (miroir exact vérifié).
