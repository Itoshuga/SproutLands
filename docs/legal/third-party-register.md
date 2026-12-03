# Registre des ressources tierces et des licences

> Statut : **provisoire**. Ce registre documente des constats et des précautions opérationnelles ; **il ne constitue pas un avis juridique**. Les points marqués « validation externe » doivent être confirmés par l'autrice ou par un conseil juridique avant toute exploitation commerciale.
> Dernier relevé des pages de licence : 2026-11-30.

## 1. Règles opérationnelles (applicables dès maintenant)

1. **Aucun pack brut dans Git.** Le dossier `assets/` est ignoré (voir [ADR 0002](../architecture/adr/0002-licensed-raw-assets-out-of-version-control.md)). Les licences interdisent la redistribution « même modifiée ». Pousser les packs sur un dépôt distant, surtout public, serait une redistribution.
2. **Le client web ne reçoit que des atlas construits**, limités aux sprites effectivement utilisés : jamais d'archive, de planche de travail complète, de fichier `.aseprite` ni de listing de fichiers. On ne peut pas empêcher l'extraction d'un asset livré au navigateur ; on évite seulement de distribuer les packs comme produits autonomes.
3. **Chaque asset embarqué a une entrée de provenance** dans le manifeste du pipeline (pack, fichier source, empreinte SHA-256, modifications). Le build échoue sinon (à implémenter en phase 1).
4. **Crédit** : un écran de crédits en jeu et une page de crédits mentionnent « Cup Nooble » (https://cupnooble.itch.io/), comme le demandent les deux licences. L'écran en jeu existe depuis le lot 3.8 (écran titre, « Crédits ») ; la page de crédits du site viendra avec la mise en ligne. Les sons synthétisés par le jeu (lot 3.8) sont des créations originales : aucune entrée de registre.
5. **Les assets au statut « suspendu » ou « à confirmer »** peuvent servir au prototypage interne, mais ne doivent figurer dans aucune version publique, ni démo, ni bande-annonce tant que leur statut n'est pas levé.
6. **Les cosmétiques commerciaux** (boutique) seront des **créations originales du projet**, conformément à CLAUDE.md §7–8, même si la licence Premium autorise l'usage commercial.

## 2. Registre par source

### R-01 — Sprout Lands — Asset Pack (Premium)

| Champ | Valeur |
|---|---|
| Autrice | Cup Nooble |
| Source | https://cupnooble.itch.io/sprout-lands-asset-pack |
| Dossiers locaux | `Characters/`, `Animals/`, `Objects/`, `Tilesets/`, `Sprout Lands color pallet/` |
| Version | Non numérotée (page « In development »). Empreinte : SHA-256 de chaque fichier dans `docs/assets/generated/asset-manifest.json` |
| Palier | Premium (prix minimal 3,99 USD), déduit de la présence des fichiers premium |
| Preuve d'achat | **Détenue** par le porteur du projet : facture itch.io dans sa messagerie (déclaration du 2026-11-30). À copier dans le stockage privé avec l'archive `.zip` d'origine. **Ne jamais la publier dans le dépôt** (données personnelles). |
| Modifications | Icône de la pioche (lot 3.3, redessinée le 2026-12-02) : dessinée par le projet sur l'icône de la houe, avec ses seules couleurs ; le manche reprend le motif de celui de la houe, la tête en croissant est originale (`tools/asset-pipeline/src/manifest/farming.ts`). La licence Premium permet la modification. Seule la grille de pixels du projet est dans le dépôt ; les couleurs sont prélevées dans le pack au build La chute de l'arbre (lot 4.9) est aussi affichée en miroir pour tomber à droite : transformation au rendu, fichier inchangé. La chute du jeune arbre (lot 4.11) est **composée au build** à partir des pixels du pack : ses sprites debout, couché et sa petite souche (`Objects/Trees, stumps and bushes.png`), tournés par RotSprite, avec les arcs de mouvement, les trous et les feuilles de la chute du chêne (`tree_fall_animation_sprite_sheet.png`), sans aucune couleur ajoutée ; elle est affichée en miroir pour tomber à droite. Ces images dérivées n'existent que dans l'atlas construit, hors du dépôt (provenance : les deux fichiers, `alsoFrom` dans `atlas.json`). Le pommier et le poirier sont l'arbre nu sous la couche de fruits du pack, superposés au rendu. La caisse du marchand (lot 6.3) est **entièrement dessinée par le projet** sur la case du coffre fermé (`Tilesets/Building parts/Chest.png`), avec ses seules couleurs (`tools/asset-pipeline/src/manifest/objects.ts`, `objects.crate`) ; même régime que la pioche. Aucun fichier n'est modifié. |
| Statut | **Autorisé (usage commercial)** |

Licence citée (Premium) :
> « Premium version license (paying at least $3.99): This asset pack can be used in any commercial or non-commercial project, you may modify the assets as you wish. This asset pack can't be resold or redistributed even if modified »
> « Please Credit : Cup Nooble or use (this link) »

Licence de la version gratuite (pour mémoire) :
> « This asset pack can be used in any non-commercial project, you may modify the asset as you wish. This asset pack can't be used in any commercial project, resold/redistributed, even if modified »

Point d'attention : les fichiers du palier gratuit (`Basic Charakter*`, `Free Chicken Sprites.png`, `Free Cow Sprites.png`) sont couverts par la licence Premium **s'ils proviennent de l'archive Premium**. S'ils ont été obtenus par le téléchargement gratuit, la licence non commerciale s'applique. À vérifier avec les archives d'origine.

### R-02 — Sprout Lands — UI Pack (Premium)

| Champ | Valeur |
|---|---|
| Autrice | Cup Nooble |
| Source | https://cupnooble.itch.io/sprout-lands-ui-pack |
| Dossiers locaux | `UI Sprites/`, `emojis/` (mise à jour « Emoji -UI- Update » du 2024-08-02), `fonts/` (l'autrice indique que la police figure dans les deux packs) |
| Version | Non numérotée ; empreinte SHA-256 par fichier |
| Palier | Premium (prix minimal 3,99 USD), déduit de `Teemo premium emote animations…` |
| Preuve d'achat | **Détenue** par le porteur du projet (facture itch.io, déclaration du 2026-11-30), même règle de conservation privée que R-01 |
| Modifications | Polices complétées par composition (D-05) : capitales accentuées, Œ, Æ, guillemets et points de suspension, faits de lettres du pack et de diacritiques originaux. La licence Premium permet la modification ; la diffusion des polices modifiées dans le jeu est demandée par écrit à l'autrice ([demande](licence-request-cup-nooble.md), question 4) |
| Statut | **Autorisé (usage commercial)** |

Licence citée (Premium) :
> « This asset pack can be used in any commercial or non-commercial project, you may modify the assets as you wish. This asset pack can't be resold or redistributed even if modified. And credit to the artist is greatly appreciated ^^ »

Points d'attention :
- Les polices TTF ne contiennent ni copyright ni licence dans leurs métadonnées, et déclarent un `fsType` « preview & print ». Il faudra confirmer avec l'autrice que leur diffusion sous forme de police web (WOFF2) dans le jeu est couverte.
- Certains émojis évoquent des consoles de marques tierces. Ils sont exclus par précaution (propriété intellectuelle de tiers).

### R-03 — Contenus « Early Access » et audio (probablement le *Free Gift « sorry for the delay »*)

| Champ | Valeur |
|---|---|
| Autrice | Cup Nooble |
| Source probable | https://cupnooble.itch.io/sorry-package (archive `Sprout Sorry pack.zip`). La page Patreon n'a pas pu être lue. |
| Dossiers locaux | `Early Access/` (Dungeon Pack, halloween, Ocean Pack, Plant update 2, Sprout winter, Village pack), `Audio/` (supposé : la page annonce des « sound effects ») |
| Version | Contenu évolutif : la page précise que des assets « will be added, changed, and some removed over time » |
| Licence | **Aucune licence formelle sur la page.** Seuls des commentaires de l'autrice existent : « yes it can ^.^ ! » et « yes, you can use the sorry pack in a commercial game ^^ ! » |
| Statut | **Autorisé sur décision du porteur du projet** (D-16, 2026-12-01) : utilisable dans les builds publiés, statut `owner-approved` du pipeline. La confirmation écrite reste demandée ; chaque build rappelle qu'elle manque. |
| Usages dans le jeu | Les sons d'`Audio/` (lot 3.8). **Lot 4.5** : les icônes du mobilier en bois (`Plant update 2/Furniture/new Wooden Furniture items.png`, rangée du chêne : lits, commode, chaise, fauteuil, tabouret, tables) et le panier de pique-nique (`Plant update 2/piknik/Piknik basket.png`). Le reste du mobilier vient de R-01. Si la confirmation écrite était refusée, ces icônes se remplaceraient par la cellule du meuble dans `Basic_Furniture` (R-01), comme pour les lampes ; seul le panier disparaîtrait |

Actions requises (validation externe) :
1. Confirmer l'origine exacte de ces dossiers : Patreon, sorry pack ou autre.
2. Obtenir de l'autrice une **confirmation écrite** couvrant l'usage commercial dans un jeu web free-to-play avec achats cosmétiques. L'archiver (courriel ou capture datée) dans un stockage privé.
3. Archiver une copie datée des commentaires publics cités.
4. Confirmer l'origine des 22 fichiers audio, qui ne portent aucune métadonnée.

### R-04 — Dossier `Tests/`

| Champ | Valeur |
|---|---|
| Contenu | Essais de personnage 8 directions ; `free_character_spritesheet_by-cupnooble.png` (personnage humain, cellules de 32 px) |
| Origine | Indéterminée |
| Statut | **Exclu** : provenance non établie et échelle incompatible |

### R-05 — Dépendances logicielles

Licences acceptées sans revue : MIT, ISC, BSD, Apache-2.0, BlueOak-1.0.0, OFL (polices). Toute autre licence passe par une revue consignée ici. Les versions exactes sont fixées par `pnpm-lock.yaml`.

**Outillage de développement** (jamais livré aux joueurs ; relevé du 2026-11-30) :

| Paquet | Version | Licence | Usage |
|---|---|---|---|
| typescript | 6.0.3 | Apache-2.0 | Typage |
| eslint, @eslint/js | 10.15.0, 10.0.1 | MIT | Lint |
| typescript-eslint | 8.74.0 | MIT | Lint typé |
| prettier, eslint-config-prettier | 3.10.1, 10.1.8 | MIT | Formatage |
| vitest | 5.1.1 | MIT | Tests |
| @types/node | 24.19.2 | MIT | Types Node.js |

Dépendances transitives (`pnpm licenses list`) : 97 MIT, 14 Apache-2.0, 6 BSD-2-Clause, 2 BSD-3-Clause, 6 ISC, 2 BlueOak-1.0.0, **2 MPL-2.0** (`lightningcss` et son binaire Windows, tirés par l'outillage de Vitest).

Revue MPL-2.0 : copyleft faible au niveau du fichier, qui ne s'applique qu'en cas de distribution du composant. Il est utilisé uniquement comme outil de développement, sans modification ni distribution : **accepté**. À réexaminer si `lightningcss` se retrouvait dans le bundle livré au navigateur.

**Essai de rendu** (`spikes/rendering`, jamais livré) : phaser 4.2.1 (MIT), pixi.js 8.23.0 (MIT), vite 8.3.8 (MIT), playwright 1.65.1 (Apache-2.0). Toutes les dépendances transitives du workspace (`pnpm licenses list --recursive`, 2026-11-30) sont sous licence permissive, sauf `lightningcss` (MPL-2.0, déjà revue). Les « agent skills » proposés par phaser et pixi.js à l'installation n'ont **pas** été approuvés : contenus tiers non vérifiés, inutiles au fonctionnement.

**Service tiers traitant des données personnelles** : Brevo (Sendinblue SAS, France ; données hébergées dans l'UE), sous-traitant au sens du RGPD pour l'envoi des liens de connexion (décision D-14). Données transmises : adresse e-mail du destinataire et contenu du message, rien d'autre. À faire avant l'ouverture publique : vérifier l'accord de sous-traitance (DPA) prévu par les conditions de Brevo, citer Brevo dans la politique de confidentialité, désactiver le suivi des clics et des ouvertures. Le suivi des clics ferait aussi passer le lien de connexion, qui vaut identifiant, par les serveurs de redirection de Brevo.

**Outil de construction** : ffmpeg 9.1 (build gyan.dev, GPL v3), exécuté sur le poste de développement pour encoder l'audio ; il n'est ni livré ni lié au jeu, et les fichiers qu'il produit ne relèvent pas de sa licence. Encodeur Opus : libopus (BSD).

**Outils internes** (`tools/devtools` et `tools/perf`, jamais livrés) : vite 8.3.8 (MIT) et playwright 1.65.1 (Apache-2.0), mêmes versions que l'essai de rendu ; `tools/perf` utilise aussi kysely (voir plus haut). `@cozy/telemetry`, livré au client et au serveur, n'a aucune dépendance.

**Essai du serveur d'île** (`spikes/island-room`, jamais livré) : pg 8.23.1 (MIT), ws 8.23 (MIT), @types/pg et @types/ws (MIT), @colyseus/core 0.18.29, @colyseus/ws-transport 0.18.5, @colyseus/schema 5.0, @colyseus/sdk 0.18.10 (tous MIT). Le méta-paquet `colyseus` est écarté (dépendance tirée depuis GitHub). Le script natif de msgpackr-extract (MIT) est refusé ; son repli en JavaScript est utilisé. Image Docker de développement `postgres:18-alpine` (licence PostgreSQL, permissive).

**Dépendances d'exécution** (livrées aux joueurs ou au serveur) : zod 4.6.7 (MIT, sans dépendance), utilisé par `@cozy/content` (ADR 0010) ; kysely 0.28.20 (MIT, sans dépendance) et pg 8.23.1 (MIT), utilisés par `@cozy/persistence` côté serveur ; better-auth 1.7.27 (MIT), utilisé par `@cozy/auth` côté serveur, avec 33 dépendances transitives sous licence MIT ou ISC (`pnpm licenses list`, 2026-11-30). Better Auth tire aussi des adaptateurs inutilisés (Mongo, Prisma, Drizzle) et un module de télémétrie, **désactivée** dans notre configuration. pixi.js (MIT) et les paquets Colyseus (MIT) s'y ajouteront avec le client et le serveur (ADR 0007 et 0009).

## 3. Questions nécessitant une validation externe

| # | Question | Pourquoi | Bloque |
|---|---|---|---|
| L1 | ~~Le dépôt GitHub distant est-il privé ?~~ **Réglé** : il est public (2026-11-30) | Les packs ne doivent jamais y être poussés (ADR 0002, définitif) ; les builds qui en ont besoin restent locaux ou privés | — |
| L2 | ~~Preuves d'achat des packs Premium~~ **Réglé** : factures itch.io détenues (2026-11-30) | Seule la version Premium autorise l'usage commercial | — |
| L3 | Licence écrite pour les contenus Early Access et l'audio | Aucune licence formelle publiée ; [demande rédigée](licence-request-cup-nooble.md), à envoyer. Restriction levée par le porteur du projet (D-16) | Plus rien : la confirmation reste souhaitée pour réduire le risque R2 |
| L4 | Un jeu **navigateur** free-to-play avec achats cosmétiques est-il couvert, y compris la diffusion des polices en WOFF2 ? | Les assets sont livrés au client ; la licence ne mentionne pas explicitement le web | Lancement public |
| L5 | Peut-on vendre des cosmétiques **dérivés** des sprites du pack (recoloration, accessoire) ? | Risque d'être assimilé à une revente d'asset modifié | Boutique ; d'ici là, cosmétiques payants 100 % originaux |
| L6 | Obligations de crédit exactes | « Please credit » : format et emplacement à confirmer. En place : « Graphismes, polices et bruitages : Sprout Lands, par Cup Nooble (cupnooble.itch.io) » sur l'écran de crédits | Lancement |
| L7 | ~~Avis de licence des bibliothèques livrées au navigateur~~ **Réglé** (D-19, 2026-12-02) : le build joint `licenses.md` (13 bibliothèques, MIT, ISC et BSD), cité par les crédits et vérifié par le contrôle du *bundle* | La licence MIT demande que son avis accompagne les copies du logiciel | — |
