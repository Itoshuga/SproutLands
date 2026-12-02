# Architecture cible

> Statut : **proposition** (préproduction, 2026-11-30). Rien n'est encore implémenté. Les choix technologiques seront confirmés ou corrigés par les spikes mesurés de la phase 1 ; chaque confirmation donnera lieu à un ADR « Accepté ».
> Décisions liées : [ADR 0003 — stack](adr/0003-typescript-monorepo-and-proposed-stack.md), [ADR 0004 — autorité et persistance](adr/0004-authoritative-island-rooms-and-durable-checkpoints.md), [ADR 0005 — rendu](adr/0005-pixel-perfect-rendering-conventions.md). Modèle de données : [data-model.md](data-model.md).

## 1. Principes directeurs

1. **Le serveur fait autorité** sur tout ce qui modifie le monde, l'inventaire, la progression ou l'économie. Le client prédit l'*animation*, jamais le *résultat*.
2. **Une île active = une salle (room) unique**, seule autorisée à écrire l'état de cette île : un seul écrivain, garanti par un bail avec jeton de clôture (*fencing*).
3. **Pas de simulation des îles vides.** Une île déchargée n'est que des données ; les croissances et productions se calculent à partir d'horodatages serveur au rechargement.
4. **Logique de jeu pure et partagée.** Les règles (validation d'action, croissance, recettes) vivent dans un paquet TypeScript sans dépendance au rendu ni au réseau, exécuté à l'identique par le serveur et par le client.
5. **Contenu piloté par les données** : objets, cultures, recettes et outils sont des définitions validées par schéma, avec des identifiants stables et une version de contenu.
6. **Aucune perte silencieuse** : écritures atomiques, idempotence des requêtes, migrations versionnées, sauvegardes testées par restauration.
7. **Simplicité d'abord** : un monolithe modulaire (un serveur HTTP et un serveur de jeu, éventuellement dans le même processus au départ) plutôt que des microservices. On découpe sur preuve mesurée.
8. **Mesurer avant d'optimiser** : budgets explicites (§17) et instrumentation dès la phase 1.

## 2. Vue d'ensemble

```mermaid
flowchart LR
  subgraph Navigateur
    C[Client jeu<br/>rendu · entrées · UI · audio<br/>prédiction · interpolation]
  end
  subgraph Serveur
    H[API HTTP<br/>auth · compte · île · invitations]
    G[Serveur de jeu<br/>salles d'île · tick · validation]
    S[(Logique partagée<br/>règles · contenu)]
  end
  DB[(PostgreSQL<br/>source de vérité)]
  CDN[CDN / stockage statique<br/>atlas · audio · client]
  C -- HTTPS --> H
  C -- WebSocket authentifié --> G
  C -- HTTPS --> CDN
  H --> DB
  G --> DB
  G -.utilise.-> S
  C -.utilise.-> S
```

- **API HTTP** : opérations non temps réel (session, création de l'île unique, invitations, rôles, paramètres). Elle délivre aussi un **ticket court** permettant d'ouvrir la connexion WebSocket.
- **Serveur de jeu** : héberge les salles d'île, valide chaque action et diffuse les changements.
- **PostgreSQL** : source de vérité unique (comptes, îles, progression, journaux économiques, futurs droits cosmétiques).

## 3. Stack proposée

| Couche | Proposition | Alternatives évaluées | Justification | À vérifier par spike |
|---|---|---|---|---|
| Langage | **TypeScript** partout | — | Partage des règles et des schémas client/serveur, typage du protocole | — |
| Monorepo | **pnpm workspaces** (pnpm déjà installé) | npm workspaces, Nx/Turborepo | Simple, rapide ; un orchestrateur seulement si le besoin est démontré | — |
| Rendu client | **PixiJS 8**, décidé sur mesures ([ADR 0007](adr/0007-pixijs-for-world-rendering.md)) | Phaser 4 (proposition initiale, mesuré) ; Excalibur ; export web Godot | À performance et netteté égales, PixiJS est deux fois plus léger en mémoire et en téléchargement, et se limite au rendu, ce qui correspond à nos modules de simulation, entrées, audio et réseau. L'export web Godot pèse plus lourd et sépare la logique client de celle du serveur. | Fait (essai 1.2) ; reste la validation sur machine bureautique (D-11) |
| Interface | **Canvas PixiJS avec une couche sémantique DOM**, décidé sur mesures ([ADR 0008](adr/0008-game-ui-rendered-in-canvas.md)) ; DOM natif pour la saisie de texte | Tout en DOM (proposition initiale), tout en canvas | Netteté parfaite par construction contre artefacts mesurés en DOM ; coût équivalent | — |
| Build client | **Vite** | webpack, esbuild seul | Rapide, hachage des assets, ESM | — |
| Serveur de jeu | **Node.js LTS + Colyseus 0.18 en paquets modulaires**, autour d'un cœur indépendant du transport ([ADR 0009](adr/0009-colyseus-transport-around-a-transport-free-core.md)) | WebSocket maison (mesuré) ; Nakama | État binaire différentiel (÷10 de débit), matchmaking, reconnexion, SDK ; intégrité garantie par le cœur et le bail, quel que soit le transport | Fait (essai 1.3) |
| Validation | **Zod** ou TypeBox (schémas de messages et de contenu) | — | Validation à l'exécution de toute entrée client et de tout fichier de contenu | Coût CPU sur les messages fréquents |
| Base de données | **PostgreSQL** | SQLite (dev), MongoDB | Transactions, contraintes (unicité de l'île, solde ≥ 0, idempotence), JSONB pour l'état d'île versionné, sauvegarde PITR | — |
| Accès SQL et migrations | **Kysely** + migrations versionnées | Drizzle, Prisma | SQL explicite et typé, contrôle fin des transactions et verrous | — |
| Authentification | Bibliothèque éprouvée auto-hébergée (ex. Better Auth) ou fournisseur managé | Implémentation maison (rejetée) | Ne pas réinventer la cryptographie. Sessions en cookie HttpOnly, lien magique ou OAuth (Discord, Google). | Choix final selon l'hébergement et le RGPD |
| Tests | **Vitest** (unitaires et intégration), **Playwright** (navigateurs), bots Node (charge) | Jest | Rapidité, compatibilité ESM ; Playwright couvre Chromium, Firefox et WebKit | — |
| Qualité | ESLint + Prettier (ou Biome), `tsc --noEmit` en CI | — | — | — |
| CI | GitHub Actions (le remote est sur GitHub) | — | Tests, lint, build ; les assets bruts ne sont jamais requis par les jobs publics | Gestion des assets en CI privée |
| Hébergement initial | Un serveur (VM) en UE + PostgreSQL managé ou conteneurisé + CDN pour le statique ; Docker Compose | Kubernetes (rejeté au départ) | Coût et simplicité ; RGPD | Budget mensuel, sauvegardes |

Les versions exactes seront figées au moment de l'installation : versions stables récentes, verrouillées par `pnpm-lock.yaml`.

## 4. Organisation du dépôt (cible)

```
apps/
  client/            jeu navigateur (Vite) : rendu, UI, entrées, audio, réseau
  server/            API HTTP + serveur de jeu (salles d'île)
packages/
  shared/            règles pures, types du protocole, constantes de grille, horloge
  content/           définitions de contenu (JSON/YAML) + schémas + version
  ui-kit/            design system (tokens, 9-slices, composants)
tools/
  asset-audit/       inventaire des packs (existant)
  asset-pipeline/    manifeste source → atlas, audio traité, contrôles
  devtools/          visualiseur de sprites et d'animations, inspecteurs (dev uniquement)
docs/                audit, architecture, ADR, GDD, production, légal
assets/              packs bruts sous licence (hors Git)
```

Règles de dépendance : `shared` ne dépend de rien. `content` ne dépend que de `shared`. Les `apps` dépendent des `packages`, jamais l'inverse. `tools/devtools` n'est jamais inclus dans le build joueur. Un contrôle automatique des dépendances (absence de cycles) sera ajouté en CI.

## 5. Client

| Module | Responsabilité | Notes |
|---|---|---|
| `boot` | Chargement progressif, écran de chargement, déverrouillage audio au premier geste | Respect des règles d'autoplay. **En place** (lot 3.8) : barre de chargement annoncée aux technologies d'assistance, puis écran titre, dont le premier appui débloque le son |
| `screens` | Écrans du jeu (lot 3.8) : titre, compte et accueil, accès à une île, visite d'une île ; ce que les écrans partagent (menu affiché, réglages, confirmations) | `main.ts` ne fait que démarrer ; la visite reçoit ses sorties (accueil, connexion) au lieu d'importer l'accueil : pas de dépendance circulaire |
| `render` | Scènes, caméra, couches (terrain, objets triés en Y, effets, HUD de monde) | Conventions de l'ADR 0005 ; mesures en pixels physiques ; monde rendu à la résolution des pixels sources ([ADR 0011](adr/0011-render-the-world-at-source-pixel-resolution.md)) |
| `world-view` | Projection visuelle de l'état reçu : entités, tuiles, animations | Ne modifie jamais l'état de jeu |
| `sim` (de `shared`) | Prédiction du déplacement local, validation préalable pour un retour immédiat | Mêmes fonctions que le serveur |
| `input` | Actions abstraites (`move`, `use_tool`, `interact`…) liées à des touches remappables | `KeyboardEvent.code` pour AZERTY/QWERTY ; libellés selon la disposition via `navigator.keyboard.getLayoutMap()` lorsque disponible ; manette prévue par la même abstraction |
| `ui` | Fenêtres, menus et HUD dessinés dans le canvas, doublés d'une couche sémantique DOM (focus, clavier, lecteurs d'écran) ; champs de saisie natifs | [ADR 0008](adr/0008-game-ui-rendered-in-canvas.md) ; tailles d'interface entières, réduction des effets |
| `audio` | Bus maître, musique, effets, ambiance ; variations aléatoires | Volumes séparés persistés. **En place** (lot 3.8) : sons faits par le jeu (synthèse déterministe, le ressac dans un *worker*), boucles avec fondu, pas selon la surface (`world/footsteps.ts`) |
| `net` | Connexion, ticket, file des requêtes (identifiant unique par requête), resynchronisation | Gère la perte de focus et la suspension d'onglet (§8) |
| `i18n` | Catalogues de chaînes, pluriels, formats | Contrôle de couverture des glyphes par langue au build |
| `settings` | Paramètres locaux (graphismes, audio, accessibilité, touches) | Stockage local ; paramètres de compte côté serveur. **En place** (lot 3.8) : `settings.ts`, validé à la lecture, appliqué à chaud par abonnement (bus audio, échelle de l'interface, clavier, effets lus au moment de jouer) ; rien côté compte pour l'instant |

## 6. Serveur

### 6.1 API HTTP

Routes en place (lots 1.7, 2.1 et 2.3, `apps/server`) :

| Route | Rôle |
|---|---|
| `GET /api/health` | 200 si la base répond, 503 sinon |
| `/api/auth/*` | Lien magique, session, déconnexion (Better Auth) |
| `GET /api/me` | `{ signedIn: false }`, ou l'e-mail, le personnage et l'île du compte |
| `POST /api/island` | Création de l'île unique : 201 si elle est créée, 200 avec l'île existante sinon |
| `POST /api/game/ticket` | Ticket de connexion au jeu, pour sa propre île |

Les mutations exigent une session et une origine de confiance. Les noms sont normalisés et validés par les règles partagées (`packages/shared/src/names.ts`).

Comptes et sessions, création de l'île unique, invitations (code révocable, stocké haché), rôles et permissions, émission du ticket de connexion au jeu. Toutes les mutations sont transactionnelles et acceptent une clé d'idempotence.

### 6.2 Cycle de vie d'une salle d'île

```mermaid
stateDiagram-v2
  [*] --> Froide
  Froide --> Chargement: premier joueur autorisé
  Chargement --> Active: bail acquis + état chargé + rattrapage hors ligne calculé
  Active --> Active: actions, checkpoints périodiques
  Active --> Vidange: dernier joueur parti
  Vidange --> Active: retour pendant le délai de grâce
  Vidange --> Sauvegarde: délai de grâce écoulé
  Sauvegarde --> Froide: checkpoint final + bail libéré
  Active --> Sauvegarde: arrêt du serveur (signal)
```

- **Bail** : la salle acquiert en base un bail `(island_id, holder, epoch, expires_at)` renouvelé périodiquement. Toute écriture de checkpoint vérifie `epoch` : un ancien détenteur, par exemple un processus figé puis réveillé, voit ses écritures rejetées.
- **Chargement** : lecture de l'état, migrations paresseuses si `schema_version` est ancien, puis calcul du rattrapage hors ligne (croissances) à partir de l'horloge serveur.
- **Capacité** : 8 joueurs simultanés au maximum, contrôlés côté serveur à la réservation de place.
- **Délai de grâce** : 60 s après le départ du dernier joueur, puis sauvegarde, libération du bail et déchargement. Une place réservée mais jamais occupée déclenche le même délai. Une île vide ne coûte rien : ni salle, ni minuteur, ni bail (testé).
- **Reconnexion** : un joueur coupé involontairement garde sa place 30 s (`onDrop` puis `allowReconnection`). Le client reprend d'abord avec le jeton de reconnexion, puis avec un nouveau ticket. Un personnage ne compte qu'un siège à la fois (lot 4.3) : une nouvelle connexion reprend aussitôt la place gardée (position, sac, permissions), l'ancienne attente est abandonnée, et le départ tardif de l'ancienne connexion ne retire plus le personnage. Un joueur que le serveur renvoie (accès retiré, codes `GAME_CODES`) ne garde aucune place : son jeton de reconnexion ne vaut plus rien.
- **Mis en œuvre au lot 2.4** (`apps/server/src/game`) :
  - un cœur indépendant du transport (`IslandCore`), enveloppé par une salle Colyseus ;
  - l'admission par ticket consommé dans le `onAuth` statique, **avant** toute création de salle ;
  - le propriétaire seul tant que les rôles n'existent pas, et un seul onglet par personnage ;
  - un réveil mesuré à 8,3 ms au p95 sur l'île de départ.

### 6.3 Boucle de simulation

- Tick serveur proposé : 20 Hz. Les actions sont traitées **séquentiellement** dans l'ordre d'arrivée : deux joueurs ne peuvent pas récolter la même plante ; le second reçoit un refus explicite.
- **Déplacement (lot 2.5, [ADR 0012](adr/0012-shared-movement-prediction-and-interpolation.md))** :
  - une fonction partagée à pas fixe de 50 ms, en entiers (seizièmes de pixel) ;
  - le client n'envoie que des entrées numérotées, et le serveur les applique sous un seau à jetons (1 pas par 50 ms, rafale de 10) ;
  - côté client, prédiction et réconciliation par rejeu ; les autres joueurs sont interpolés 100 ms dans le passé ;
  - l'état est diffusé à 20 Hz.
  Le serveur connaît donc toujours la position qui servira à valider la distance des actions.
- **Actions (lot 3.1)** : une seule action générique, « utiliser » l'emplacement choisi de la barre d'outils sur une case. C'est le serveur qui décide de son effet, d'après ce qui s'y trouve et ce qui est tenu : cueillir à la main, frapper avec l'outil adapté, puis labourer, semer et arroser.
  - Les règles sont des fonctions pures de `packages/shared` (`rules/use.ts`), appliquées par la salle avec sa propre position du personnage, son horloge et son aléa.
  - Chaque demande porte un identifiant unique, et son résultat est enregistré dans le document du personnage, sauvegardé avec l'île : une demande réémise n'est jamais appliquée deux fois.
  - Le client applique les mêmes règles pour **prédire** le résultat : la fleur part vers le joueur avant la réponse du serveur, qui confirme ou annule.
  - Les ressources sont diffusées dans l'état de la salle ; l'inventaire de chacun lui est envoyé en privé.
  - **Accès (lot 3.7)** : la salle admet les membres de l'île (`membersOnly`), et le ticket n'est délivré qu'à eux. Le siège porte le rôle et les permissions, envoyés au client (`role`). Le serveur vérifie la permission qu'exige chaque action d'après ce qu'elle changerait (`permissionFor` : récolter, construire), et le coffre exige l'accès aux coffres. Le client lit ses permissions pour dire « non » sans rien envoyer. Les changements de membres arrivent par une notification PostgreSQL (`listenAccessChanges`) : la salle les applique à chaud, renvoie un membre retiré (code 4306) et prévient un membre changé. L'API d'accès (`/api/islands/:id/invites|members`, `/api/invites/redeem`) vérifie les permissions de l'appelant en base, jamais ce que dit le client.
  - **Permissions collectives (lot 4.7)** : `permissionChangeRefusal` et `removalRefusal` (`@cozy/shared`) disent qui peut changer ou renvoyer qui. Le serveur les applique, et l'écran s'en sert pour ne proposer que le possible. `PATCH members/:account` prend un rôle, des permissions, ou les deux ; la mise à jour est conditionnée à l'état lu (rôle et masque), sinon 409. Le registre des extensions (`island_modules`, écrit avec le document de l'île) est servi à tout membre par `GET /api/islands/:id/extensions`, avec le nom de qui a payé.
  - **Mode construction (lot 4.4)** : une demande `build` à part, avec son identifiant, de trois sortes (règles pures de `rules/build.ts`, permission « construire ») : **poser** un objet de n'importe quelle case du sac, **déplacer** un objet posé, **reprendre** un objet sans outil. Un déplacement est un seul geste pour le serveur : l'objet est pris et reposé par la même demande, donc jamais perdu en route ni trouvé deux fois. Il garde son identifiant et ce qu'il contient : un coffre se déplace plein, et qui l'avait ouvert le voit se fermer. La demande nomme la case où l'objet était quand le joueur l'a soulevé. Si quelqu'un l'a déplacé ou repris entre-temps, elle est refusée (« gone ») plutôt qu'appliquée à un objet que le joueur ne voit plus là. Le serveur place à `BUILD_REACH` cases (H-18) de la position qu'il connaît. Côté client, l'objet soulevé reste à sa place, estompé, car il est toujours là (et bloque toujours) pour tout le monde. Un coffre repris attend la réponse du serveur, seul à savoir s'il est vide ; les autres demandes sont prédites puis confirmées ou défaites.
  - **Mobilier (lot 4.5)** : un objet est posé sur une couche, le sol (`layer: 'floor'` : tapis, chemins) ou debout (par défaut). Deux objets ne partagent une case que s'ils sont de couches différentes, et le sol ne bloque jamais. Sous le pointeur, ce qui se tient debout passe avant le sol (`objectAt`). Un objet peut se tourner : un objet du sac pose une ou plusieurs définitions (`placeables(item)`, la première par défaut), qui ne diffèrent que par l'apparence, ce que vérifie la validation du contenu. Une demande `build` peut nommer la définition voulue (`def`), pour poser comme pour déplacer ; tourner sur place est un déplacement vers la même case, refusé si la définition n'est pas un sens du même objet. Côté client, le sol est dessiné dans le cache des modules, avec les chemins, sous tout ce qui se tient debout.
  - **Maison (lot 4.6)** : un objet dont l'emprise compte un mur du fond, un intérieur et une façade percée d'une porte (`house: { door, sideWall }`). `island/footprint.ts` en donne la structure (murs et porte), l'intérieur, l'entrée et le seuil. Les murs bloquent par cases ; les murs latéraux bloquent par des boîtes minces qui débordent sur les cases voisines (`CollisionMap.boxes`). `rules/house.ts` dit quelle maison entoure une case, ce qu'elle contient (déplacé avec elle) et si la limite d'une maison par île est atteinte (`limit`). Côté client, `HouseView` compose les pièces à trois profondeurs : le sol et les murs latéraux dans le cache des modules, le mur du fond derrière l'intérieur, la façade et le toit devant. Une rangée de profondeur peut déclarer une hauteur au-delà de celle des arbres, pour que le toit ne soit pas masqué trop tôt. Le toit et la porte suivent où se tiennent les personnages, image par image, sans rien envoyer au réseau.
  - **Objets au sol (lot 4.9)** : ce qu'un outil fait tomber entre dans le document de l'île (`drops`), à une position choisie par les règles pures de `rules/drops.ts` (le long du tronc d'un arbre abattu, autour d'un rocher, jamais dans l'eau). Dix fois par seconde, la salle offre chaque objet prêt au personnage présent le plus proche qui peut récolter et a de la place, son abatteur seul pendant 3 s (`collectDrops`) ; elle retire l'objet de l'île et l'ajoute au sac dans le même pas, que la sauvegarde suivante écrit ensemble (niveau B, sans duplication possible). L'état montre les objets au sol (avec leur point de départ et leur délai, pour l'animation) et le côté de chute d'un arbre (`fall`) ; un message `picked` dit à tous qui a ramassé quoi, pour l'envol vers le bon personnage. Le client prédit la chute de son propre abattage, jamais le butin, qui arrive de l'état.
  - **Objets posés et coffres (lot 3.6)** : poser et reprendre passent par l'action « utiliser » (règles pures de `rules/use.ts` : `canPlace`, l'outil qui reprend). L'état de la salle montre les objets posés, et si un coffre est ouvert par quelqu'un (son couvercle se lève pour tous). Ce que tient un coffre n'est envoyé qu'à ceux qui l'ouvrent (`chest-open`, `chest-contents`), à chaque changement. Un déplacement entre sac et coffre (`chest-move`) est une demande avec son identifiant, appliquée dans l'ordre d'arrivée, une fois et entière. Ce qui entre et sort est journalisé (`chest_transfers`) et écrit avec l'île et les sacs dans la même transaction : un crash perd tout ou rien.
  - **Artisanat (lot 3.5)** : « fabriquer » une recette à un objet placé de l'île (l'établi) est une demande à part, avec son identifiant. Les règles pures `rules/craft.ts` vérifient la recette, la station, la portée et les matériaux. Elles retirent les entrées puis donnent les sorties en une fois, ou ne changent rien. Le résultat est enregistré avec l'inventaire, dans la même sauvegarde que l'île : une demande réémise après un crash est appliquée une fois. Le client prédit le sac ; si le serveur refuse, il revient à l'inventaire que le serveur a confirmé en dernier, comme pour les déplacements dans le sac.
  - **Champ (lot 3.4)** : la terre labourée et les cultures sont dans l'état de la salle, indexées par case (`"x,y"`). Une case labourée n'y est qu'un booléen (humide ou non), une culture son stade et sa maturité, recomptés chaque seconde à l'heure du serveur. Un numéro de version du champ n'avance que quand il change, et le client ne le relit qu'alors. Le message d'arrivée envoie le document sans le champ, que l'état porte déjà. Le client montre ses propres actions sur le champ avant la réponse, par-dessus le champ du serveur, jusqu'à ce que celui-ci les montre ou que le serveur les refuse.
- Chaque action est validée par : authentification de la session, permission du rôle, distance au personnage (position serveur), outil équipé, état de la cible, délai minimal entre actions et quotas.

### 6.4 Durabilité (détail dans l'ADR 0004)

| Niveau | Opérations | Garantie |
|---|---|---|
| **A — synchrone** | Monnaie, extension d'île, échanges entre joueurs, transferts de coffre partagé, invitations et rôles, suppression, futurs droits cosmétiques | Transaction validée **avant** l'accusé de réception au client. Elle inclut l'état en attente de la salle (checkpoint forcé). Clé d'idempotence persistée. |
| **B — checkpoint** | Labour, semis, arrosage, récolte, objets tombés et ramassés, fabrication, placement d'objets, inventaire personnel | Checkpoint atomique périodique (cible ≤ 10 s), au départ d'un joueur et à l'arrêt. Perte maximale en cas de crash : la fenêtre du dernier checkpoint, **sans incohérence** (île et inventaires sont écrits dans la même transaction, donc aucune duplication possible). |

### 6.5 Reconnexion et idempotence

- Chaque requête porte un `requestId` client. La salle garde les derniers identifiants traités par joueur et renvoie le même résultat en cas de réémission. Pour le niveau A, la clé est aussi stockée en base (contrainte d'unicité).
- Une déconnexion conserve l'entité du joueur pendant un délai (proposé : 30 s). À la reconnexion, le client reçoit un instantané complet, puis les deltas.
- **Création de l'île** : l'île est unique par compte, donc l'opération est idempotente par nature. La transaction verrouille la ligne du compte, ce qui sérialise les requêtes concurrentes ; toute requête répétée reçoit l'île existante, et les contraintes d'unicité restent le dernier rempart (testé : dix requêtes simultanées, une seule île). Un registre générique de clés d'idempotence arrivera avec la première opération de niveau A qui n'est pas unique par compte (extensions, phase 4).
- Un personnage ne peut être présent que dans **une seule** salle à la fois (verrou de session). C'est ce qui permet à la salle d'être l'unique écrivain de son inventaire personnel.

## 7. Modèle réseau

| Aspect | Proposition |
|---|---|
| Transport | WebSocket (TLS), messages binaires (MessagePack ou encodage Colyseus) |
| Déplacement local | Prédiction côté client, envoi des entrées horodatées, réconciliation sur l'état serveur (vitesse max et collisions vérifiées côté serveur) |
| Joueurs distants | Interpolation avec tampon d'environ 100 ms |
| Actions | Requête → validation serveur → événement diffusé. Le client joue immédiatement l'**anticipation** (élan de l'outil), puis l'**impact et le résultat** à la confirmation (cible < 100 ms en conditions normales). En cas de refus, retour d'erreur lisible et sans punition. |
| Fréquence d'envoi | 10–20 Hz pour les positions ; événements discrets immédiats |
| Bande passante (cible) | ≤ 5 Ko/s descendant par joueur à 8 joueurs (à mesurer) |
| Onglet en arrière-plan | Les timers du navigateur sont ralentis et `requestAnimationFrame` s'arrête. Le client suspend le rendu, conserve la connexion, puis se resynchronise au retour de visibilité, par instantané si l'écart est grand. |

## 8. Temps et progression hors ligne

- **Horloge de référence : serveur, en UTC.** Le client estime son décalage (échanges de type NTP) uniquement pour l'affichage.
- **Évaluation paresseuse** : une culture stocke `planted_at` et l'historique d'arrosage utile. Son stade se calcule par fonction pure `stade(now, état)`. Aucune simulation n'est nécessaire pendant l'absence.
- **Pas de perte irréversible due à l'absence** (CLAUDE.md §4) : une culture non arrosée **met sa croissance en pause** au lieu de mourir (proposition de design à valider).
- Les redémarrages de serveur n'affectent pas les durées : seul l'horodatage persistant compte.

## 9. Persistance, sauvegardes et reprise

- PostgreSQL est la source de vérité. L'état d'île est stocké en **document versionné** (`schema_version`), avec des tables relationnelles pour tout ce qui exige des contraintes (voir [data-model.md](data-model.md)).
- **Migrations** : schéma SQL via migrations versionnées et réversibles quand c'est possible ; documents d'île via des fonctions de migration pures, testées et appliquées au chargement (avec un outil de migration en masse).
- **Sauvegardes** : sauvegarde continue (WAL / PITR) et instantanés quotidiens hors site. Une **restauration testée** chaque mois sur un environnement isolé, avec procédure écrite. Une sauvegarde non restaurée n'est pas une sauvegarde.
- **Restauration d'une île** : retour d'un document d'île à un checkpoint antérieur, sans toucher aux journaux économiques ni aux droits cosmétiques. Une écriture compensatoire est tracée, pour éviter les attributions multiples.

## 10. Contenu piloté par les données

- Définitions dans `packages/content` : objets, cultures (stades, durées, rendement), recettes, outils, ressources, constructions. Chaque définition a un **identifiant stable** (`crop.carrot`) et une référence d'asset vérifiée au build.
- Validées par schéma au build **et** au démarrage du serveur. La `content_version` est publiée au client, qui refuse de jouer avec une version incompatible.
- Les valeurs d'équilibrage (durées, prix, coûts) sont des données, modifiables et testables sans toucher au moteur.

## 11. Sécurité

- Aucun secret dans le client. Variables d'environnement côté serveur, `.env` non versionné.
- Cookies `HttpOnly`, `Secure`, `SameSite` ; protection CSRF sur l'API ; CSP stricte ; WebSocket ouvert uniquement avec un ticket court à usage unique.
- Validation de schéma de **chaque** message ; taille maximale des messages ; limites de débit par connexion et par type d'action ; déconnexion en cas d'abus.
- Les permissions sont vérifiées côté serveur sur chaque action. Les visiteurs n'ont aucun droit de modification par défaut.
- Les outils de développement sont absents du build de production et protégés par rôle dans les environnements internes.

## 12. Observabilité et télémétrie

- Journaux structurés (JSON) avec corrélation par salle et par requête. Métriques : salles actives, joueurs, durée des ticks, durée et échecs des checkpoints, latence, refus d'action par motif.
- Télémétrie de jeu **minimisée et anonymisée** : flux économiques agrégés, progression agrégée, anomalies (soldes, quantités improbables). Pas de données personnelles inutiles (RGPD).

## 13. Outils internes

Visualiseur de sprites et d'animations, aperçu des autotiles et des modules d'extension, inspecteur d'entités et de collisions, simulateur de croissance hors ligne, simulateur de conditions réseau (latence, perte), outils d'économie. Ils vivent dans `tools/devtools` et sur des routes de développement exclues du build joueur.

## 14. Montée en charge (par étapes, sur mesures)

1. **Un processus**, plusieurs salles d'île : suffisant pour l'alpha.
2. **Plusieurs processus sur une machine** : un annuaire `île → processus` (bail en base ou présence partagée), avec routage du ticket vers le bon processus.
3. **Plusieurs machines** : même principe, avec équilibrage à la création des salles. Les îles sont indépendantes, donc le partitionnement est naturel.
4. Le futur **hub communautaire** sera une autre famille de salles, isolée des îles privées.

## 15. Budgets de performance

Cibles initiales, à confirmer par mesure.

**Configuration de référence (décision D-03 du [registre](../production/decision-log.md), 2026-11-30)** : un **PC bureautique** en 1080p.
- Ordre de grandeur : CPU 4 cœurs d'entrée de gamme (Intel Core i3/i5 de 8e à 10e génération ou équivalent AMD), **GPU intégré** (Intel UHD 620/630), 8 Go de RAM.
- Navigateurs : Chrome et Edge récents en priorité, Firefox ensuite.

Le poste de développement est très puissant ; ses mesures ne valent pas validation. D'où trois niveaux de contrôle :
1. **Indicateurs automatiques** (`pnpm perf`) : Chromium avec le CPU ralenti ×4 (coût CPU), et **rendu GPU logiciel** SwiftShader, plus lent qu'un GPU intégré (coût de remplissage, décision D-11).
2. **Discipline GPU** sans attendre la machine réelle : atlas uniques par couche, appels de rendu regroupés, surdessin limité, aucun shader coûteux en plein écran.
3. **Validation sur une machine bureautique réelle** : aucune n'est disponible (D-11) ; elle viendra de testeurs équipés de PC modestes (risque R21). D'ici là, le monde est rendu à la résolution des pixels sources ([ADR 0011](adr/0011-render-the-world-at-source-pixel-resolution.md)), ce qui divise le remplissage par zoom².

| Domaine | Cible |
|---|---|
| Images par seconde | **60 stables** en 1080p sur la référence : temps de frame médian ≤ 16,7 ms (1000/60 ; la limite automatique est de 16,8 ms, car les navigateurs arrondissent les horodatages à 0,1 ms), 99e centile ≤ 20 ms, aucune saccade perceptible en déplacement de caméra ; logique et rendu ≤ 8 ms sur le poste de développement à CPU ×4. **Même objectif en 1440p** avec l'accélération matérielle (D-15). En rendu GPU logiciel (substitut pessimiste, D-11 et D-15) : 99e centile ≤ 20 ms en 720p, et ≥ 30 images par seconde (≤ 34 ms) en 1080p. **Aucun pixel du monde ne se dessine sur les bords pendant un déplacement** (contrôle image par image, 0 toléré). Sur les mêmes images (lot 3.9) : **aucune saccade de caméra** (recul en moins de 10 images, saut de plus de 3 pixels : 0 toléré) et **aucune texture de terrain faite ou refaite** pendant la marche. **Apparition d'une extension** (lot 4.3) : aucune image au-delà de 20 ms, de la confirmation jusqu'au retour de la caméra sur le joueur |
| Chargement initial | ≤ 10 Mo compressés avant l'écran titre interactif ; ≤ 5 s sur une connexion de 50 Mbit/s |
| Mémoire client | ≤ 300 Mo (tas JS gardé et textures ; depuis le lot 4.3, le tas est pesé après un ramasse-miettes forcé : sans lui, la même version mesurait de 73 à 97 Mo) |
| Réseau | ≤ 5 Ko/s descendant par joueur, île pleine |
| Serveur | Coût d'une île vide : nul (déchargée) ; réveil d'île ≤ 1,5 s (p95) ; coût d'une île active à 8 joueurs **mesuré au lot 2.6** : 0,56 % d'un cœur et 0,9 Mo de tas (poste de développement), sans budget fixé avant le chiffrage de l'hébergement (D-07) |
| Checkpoint | ≤ 50 ms (p95) pour une île de taille maximale prévue (hypothèse H-09 : 49 modules, ≈ 470 Ko) |

**Mesure automatique** : `pnpm perf` mesure ces budgets avec trois sondes, qui portent depuis le lot 2.6 sur le **vrai client** et le **vrai serveur de jeu**, sous des îles de taille maximale occupées par 8 joueurs :
- `client` : temps de frame, mémoire et téléchargement ;
- `server` : sauvegarde sur le code de persistance ;
- `game` : réseau, réveil et île vide.

Elle écrit `build/perf/report.md` et échoue si un budget est dépassé. Un budget qu'aucune sonde ne mesure est déclaré « non mesuré », jamais « respecté ». Les budgets sont définis comme données dans `packages/telemetry`. Mesures de référence : [2026-11-30](../performance/2026-11-30-budget-baseline.md) sur les essais, [2026-12-01](../performance/2026-12-01-real-client-and-server.md) sur le vrai jeu, [île maximale cultivée](../performance/2026-12-01-farmed-island.md) (lot 3.4), [fin de la phase 3](../performance/2026-12-02-end-of-phase-3.md) et [apparition d'une extension](../performance/2026-12-02-lot-4.3-extension.md) (lot 4.3). Le terrain, puis la terre labourée (lot 3.4), sont dessinés une fois par module dans une texture en cache, puis seule la vue est dessinée : le coût d'une image suit la taille de l'écran, pas celle de l'île. La terre d'un module n'est redessinée que quand elle change.

**Apparition d'une extension** (lot 4.3, `world/island-view.ts`) : seuls les modules dont les cases changent sont replanifiés, en tenant compte de l'île autour (`planTerrain` limité à des modules, modules décodés réutilisés par `IslandTerrain`). Le travail est réparti sur plusieurs images :
1. le nouveau module apparaît en fondu (500 ms, instantané si les effets sont réduits), avec le décor ;
2. les voisins dont le rivage se raccorde sont redessinés à raison de quatre modules par image ;
3. l'écume de leurs rivages est recalculée en dernier. Chaque vaguelette est tirée de la position de son bord : tous les clients dessinent la même écume, quel que soit l'ordre des extensions.

**Zones de vue du monde** (`world/camera.ts`) :
- **visible** : exactement l'image du monde de l'image en cours ;
- **dessinée** : la zone visible plus une case, couverte quel que soit le décalage de la caméra dans une case (océan, écume) ;
- **préparée** : la zone visible plus un écran de chaque côté. Les modules de terrain et de terre labourée, avec leur texture en cache, et les objets y sont prêts un écran avant d'entrer dans le champ. Un module de terre redessiné est montré pendant une image où qu'il soit, pour que sa texture soit prête avant d'entrer dans le champ.

Seuls les pixels visibles sont rendus : les marges coûtent de la préparation, pas du remplissage. La sonde `client` le vérifie image par image sur une île maximale ; le test de bout en bout, sur l'île de départ.

## 16. Questions techniques ouvertes

| # | Question | Résolution prévue |
|---|---|---|
| T1 | Phaser ou PixiJS : netteté, performance, ergonomie | Spike comparatif court (phase 1) |
| T2 | UI en DOM ou en canvas : rendu pixel-perfect et navigation manette | Spike d'un panneau d'inventaire dans les deux approches |
| T3 | Colyseus ou WebSocket nu : coût, reconnexion, sérialisation des tuiles | Spike salle d'île + bot de charge |
| T4 | Format de l'état d'île : JSONB ou binaire compressé | Mesure sur une île maximale |
| T5 | ~~Solution d'authentification et hébergement (UE)~~ | **Tranché** : Better Auth auto-hébergée, lien magique par e-mail (D-08) ; VM UE, PostgreSQL managé et CDN (D-07) |
| T6 | Fenêtre de checkpoint acceptable (5 s, 10 s ?) | Test de crash et retour de jeu |
