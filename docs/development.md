# Guide de développement

## Prérequis

| Outil | Version | Rôle |
|---|---|---|
| Node.js | ≥ 24 (testé avec 24.21) | Exécute directement le TypeScript (*type stripping*) |
| pnpm | 12.14.0, fixée par `packageManager` dans `package.json` | Workspaces et dépendances |
| Aseprite | 1.3.x, en ligne de commande | Exports du pipeline d'assets (lot 1.4) ; chemin à configurer, voir ce lot |
| ffmpeg | 9.x (avec libopus) | Traitement audio du pipeline d'assets ; `winget install Gyan.FFmpeg` sous Windows, puis `FFMPEG_PATH` dans `.env` si `ffmpeg` n'est pas dans le PATH |
| Docker | récent | PostgreSQL local (lot 1.6) |

## Démarrage

```sh
pnpm install          # dépendances (lockfile figé en CI)
pnpm check            # garde du dépôt + typage + lint + format + tests + bundle client : à faire passer avant chaque commit
```

### Lancer le jeu en local

Une fois pour toutes :
1. copier `.env.example` en `.env`, puis y mettre un `AUTH_SECRET` aléatoire (la commande pour en générer un est indiquée dans le fichier) ;
2. restaurer les packs dans `assets/` (voir « Assets sous licence »).

Ensuite, à chaque session :

```sh
docker compose up -d --wait   # PostgreSQL local
pnpm db:migrate               # applique les migrations en attente
pnpm assets:build             # atlas, polices et sons, après une modification des assets
pnpm dev                      # serveur et client : http://127.0.0.1:5173
```

`pnpm dev` vérifie ces prérequis et indique l'étape manquante. Pour se connecter :
- saisir une adresse e-mail dans le jeu ;
- en développement, aucun e-mail n'est envoyé : le lien de connexion s'affiche dans la console, préfixé par `[server]` ;
- l'ouvrir dans le même navigateur.

`Ctrl+C` arrête le serveur et le client.

Le serveur refuse de démarrer si des migrations sont en attente, ou en production tant qu'aucun service d'envoi d'e-mails n'est choisi (décision D-14).

`pnpm --filter @cozy/client e2e` rejoue dans Chromium la connexion, l'entrée sur l'île, la cueillette, le sac, l'abattage d'un chêne, une parcelle labourée, semée et arrosée, des planches et un chemin fabriqués à l'établi, le chemin posé puis repris, un ami invité comme visiteur (qui ne change rien, puis est renvoyé quand on le retire), puis une marche à 150 ms de latence et 2 % de perte, avec vérification de la netteté des pixels et de la continuité des bords (captures dans `build/client/`). En cas d'échec, il garde une capture de la page (`failure.png`) et affiche la fin du journal du serveur. Ce test a besoin des packs et de PostgreSQL : il ne tourne pas en CI.

| Commande | Effet |
|---|---|
| `pnpm test` / `pnpm test:watch` | Tests Vitest de tout le monorepo |
| `pnpm typecheck` | `tsc --noEmit` à la racine et dans chaque paquet |
| `pnpm lint` | ESLint avec règles typées (aucun avertissement toléré) |
| `pnpm format` / `pnpm format:check` | Prettier (code, JSON, YAML ; le Markdown est exclu, car rédigé à la main) |
| `pnpm guard` | Refuse tout fichier image, audio, police ou source d'art suivi par Git hors des dossiers d'assets possédés, et toute dépendance d'une application joueur (`apps/`) envers les outils internes |
| `pnpm content:check` / `pnpm content:lock` | Valide le contenu, ses références d'assets et la couverture des glyphes des polices du jeu ; enregistre la version après un incrément ([ADR 0010](architecture/adr/0010-data-driven-content-format-and-versioning.md)) |
| `pnpm assets:audit` | Régénère l'inventaire des packs (`docs/assets/generated/`) ; nécessite `assets/` en local |
| `pnpm assets:build [--mode release]` | Construit l'atlas de jeu, puis les sons (`build/assets/audio.json`), dans `build/assets/` ([ADR 0006](architecture/adr/0006-asset-pipeline-and-atlas-format.md)) ; nécessite `assets/` et Aseprite |
| `pnpm dev` | Serveur et client du jeu, avec vérification des prérequis ([ci-dessus](#lancer-le-jeu-en-local)) |
| `pnpm mail:check` | Vérifie la configuration d'envoi des e-mails (Brevo) en lecture seule |
| `pnpm client:verify` | Construit le client et vérifie qu'aucun secret ni code serveur n'est dans le bundle (inclus dans `pnpm check`) |
| `pnpm devtools` | Visualiseur de sprites et d'animations sur http://127.0.0.1:5190 ; nécessite l'atlas construit |
| `pnpm perf [--only client,server,game]` | Mesure les budgets de performance sur le vrai client et le vrai serveur, et écrit `build/perf/report.md` ; nécessite l'atlas et PostgreSQL |
| `pnpm db:migrate` / `pnpm db:drill` | Applique les migrations ; exécute l'exercice de reprise ([procédures](operations/backup-and-restore.md)) |
| `pnpm db:reset [--confirm]` | Vide la base de développement locale : comptes, connexions, personnages, sacs, îles, membres, points de restauration, journaux. Sans `--confirm`, montre seulement ce qui serait effacé. Refusé en production, sur une base distante, et tant qu'un serveur de jeu tient une île |
| `pnpm island:restore <île> [<point> …]` | Liste les points de restauration d'une île, montre ce que ferait une restauration, la fait avec `--confirm` ([procédure](operations/backup-and-restore.md#2-restaurer-une-île-support)) |

### Voir l'essai de rendu (phase 1)

```sh
pnpm assets:build                                # atlas dans build/assets/
pnpm --filter @cozy/spike-rendering dev          # serveur sur http://127.0.0.1:5179
```

Pages :
- `http://127.0.0.1:5179/pixi.html` : moteur retenu ;
- `http://127.0.0.1:5179/phaser.html` : comparaison.

Paramètres :
- `zoom` (par défaut 4) ;
- `entities` (par défaut 100) ;
- `ui=canvas` ou `ui=dom` pour afficher le panneau d'inventaire, qui se pilote aux flèches ;
- `uiScale` (par défaut 3).

Utiliser `127.0.0.1` plutôt que `localhost`. Sinon, le navigateur envoie les cookies que d'autres outils locaux ont laissés sur `localhost`, ce qui peut dépasser la taille d'en-têtes acceptée par Node (erreur HTTP 431). Le serveur relève aussi cette limite à 64 Ko par précaution.

### E-mails de connexion

Sans configuration, le serveur de développement affiche les liens de connexion dans la console. Pour les envoyer vraiment (décision D-14), renseigner dans `.env` :

```sh
BREVO_API_KEY=xkeysib-…             # Brevo > SMTP & API > Clés API ; jamais commitée
MAIL_FROM=contact@safirdex.xyz      # expéditeur déclaré et confirmé dans Brevo
MAIL_FROM_NAME=Cozy Island          # nom affiché (titre provisoire, décision D-09)
```

`pnpm mail:check` vérifie la configuration en lecture seule, sans envoyer d'e-mail : clé acceptée depuis cette machine (Brevo filtre les adresses IP), expéditeur actif, domaine authentifié (DKIM, SPF). Il indique l'étape à faire pour chaque problème.

En développement, si l'envoi échoue, l'erreur est journalisée et le lien s'affiche aussi dans la console. En production, le lien n'est jamais affiché et un service d'envoi est obligatoire. Les tests n'envoient jamais de vrai e-mail.

### Outils internes (développement uniquement)

```sh
pnpm assets:build      # l'outil lit build/assets/atlas.json
pnpm devtools          # http://127.0.0.1:5190
```

Le visualiseur liste toutes les entrées de l'atlas :
- **animations** : lecture aux durées réelles, image par image (flèches ←/→, espace pour la pause), passage d'une direction à l'autre ;
- **jeux de sprites** : grille avec le nom et le pivot de chaque sprite ;
- **tilesets** : index de chaque tuile et masque d'autotile blob-47 (`m` = masque, `′` = variante) ;
- **polices** : épreuve de texte français et tableau des glyphes, caractères composés en orange (D-05) ;
- **modules d'île** : chaque gabarit seul, ou entouré de modules voisins pour vérifier les raccords de rivage, avec le verdict des règles de raccord ;
- **provenance** : pack, entrée du registre des licences, fichier source et empreinte.

Le pivot est la croix rouge, le cadre doré est le rectangle de l'image ; `+`/`−` changent le zoom (entier). L'adresse `#identifiant` ouvre directement une entrée, par exemple `#character.player%2Fwalk.down`.

`pnpm --filter @cozy/devtools smoke` ouvre chaque entrée dans Chromium et vérifie qu'elle s'affiche avec son pivot et sa provenance (captures dans `build/devtools/`). Il compare aussi les aperçus de modules à des captures de référence locales (`build/devtools/reference/`, jamais commitées) ; `--update-reference` accepte un nouveau rendu volontaire. Ce test a besoin des packs sous licence : il ne tourne pas en CI.

**Banc d'écoute** (lot 3.8) : `http://127.0.0.1:5190/sounds.html` fait entendre les bruitages du pack et les sons faits par le jeu (ressac en boucle, chaque variante de pas, clic des boutons), les pas à l'allure de la marche et de la course sur la surface choisie, et propose les fichiers WAV des sons faits. Le test de fumée l'ouvre aussi.

**Flux de Solins** (lot 6.6) : `http://127.0.0.1:5190/economy.html` lit le registre de la base locale (`DATABASE_URL` du `.env`) par la route `/api/economy` du serveur de développement, sur la boucle locale seulement : masse monétaire, création et retrait par jour (UTC) et par compte système, prix moyens des ventes et des achats. Tout est agrégé, sans personnage ni île. Le test de fumée l'ouvre aussi.

**Écrans et bacs à sable du client** : `pnpm --filter @cozy/client screens` photographie, sans serveur, l'écran titre, les réglages, les crédits, le sac, l'établi et le coffre en 1024×600, 1280×720, 1080p et 1440p (`build/client/screens/`). Il pilote le coffre à la souris (glisser, clic, demi-pile, dépôt hors du panneau) et échoue sur un texte que la police ne sait pas dessiner ou qui déborde de sa boîte (en largeur ou en lignes). En développement, `?sandbox=chest` (ou `bag`, `workbench`) ouvre un panneau seul, avec un contenu inventé ; ces bacs à sable ne sont jamais dans le *bundle* de production.

**Règles** : les outils écoutent sur `127.0.0.1` uniquement, ne sont jamais construits ni déployés pour les joueurs, et aucune application de `apps/` ne peut en dépendre (vérifié par `pnpm guard`).

### Mesurer les budgets de performance

```sh
docker compose up -d --wait && pnpm assets:build
pnpm perf                      # les trois sondes, environ 3 minutes
pnpm perf --only server        # une seule sonde
```

`pnpm perf` mesure les budgets de l'[architecture §15](architecture/target-architecture.md#15-budgets-de-performance) :
- **client** : le vrai client dans Chromium en 1920 × 1080, sur une île de taille maximale où marchent 7 bots, le joueur en mouvement :
  - temps de frame et calcul par image, à CPU ralenti ×4 puis en rendu GPU logiciel ;
  - mémoire ;
  - téléchargement du build de production jusqu'à l'écran de connexion ;
- **server** : sauvegarde d'une île de taille maximale (document H-09 complet), sur le vrai code de persistance ;
- **game** : le vrai serveur de jeu dans un processus à part, sous 8 îles maximales de 8 bots qui marchent :
  - débit par joueur ;
  - réveil d'une île ;
  - îles vides déchargées ;
  - CPU et mémoire par île active.

Il écrit `build/perf/report.md` (tableau et détails), `report.json` et `metrics.prom` (format Prometheus), puis échoue si un budget est dépassé. Comparer avec la [mesure de référence](performance/2026-12-01-real-client-and-server.md) et celle de l'[île maximale cultivée](performance/2026-12-01-farmed-island.md). La sonde `client` sert le code tel qu'il était au lancement : une modification pendant la mesure ne recharge pas la page. En développement, la console du navigateur expose aussi :
- `__cozyFrames.measure(ms)` : statistiques d'images ;
- `__cozyContinuity(ms)` : contrôle qu'aucun pixel n'apparaît sur les bords pendant un déplacement. Il est à lancer avec les mouvements réduits, en marchant ;
- `__cozyApp` : l'application PixiJS, pour les expériences.

**Profiler le client** (lot 3.9) : `pnpm --filter @cozy/perf run profile [software|hardware] [1920x1080] -- [--cpu 4] [--without crops,objects,drops]` (les options après `--` : pnpm prend `--cpu` pour l'une des siennes) lance le vrai client dans les conditions de la sonde (île maximale, 7 robots, boucle de marche), affiche les temps d'image et les fonctions qui occupent le fil principal, et écrit le profil complet dans `build/perf/client.cpuprofile` (panneau Performance des outils de développement de Chromium). `--without` retire des parties de l'île pour en mesurer le coût. **Mesurer sur une machine au repos** (R23) : un jeu ouvert fausse les résultats ; pour juger d'une régression, comparer deux versions mesurées l'une après l'autre.

### Commandes du jeu et conditions réseau

- **Écran titre** : « Jouer » (le premier appui autorise aussi le son), « Réglages », « Crédits ».
- **Menu de jeu** : bouton « Menu » ou **Échap** quand rien n'est ouvert : reprendre, réglages, accès (pour qui peut inviter ou gérer), quitter l'île.
- **Réglages** (accueil, écran titre, menu de jeu) : volumes, taille d'interface, effets visuels, et touches (« Changer », puis appuyer sur la touche voulue ; une touche déjà prise est échangée). Ils sont gardés dans ce navigateur (`localStorage`, clé `thelessia.settings`) ; « Touches par défaut » rétablit les touches.
- Se déplacer : touches **ZQSD** en AZERTY, **WASD** en QWERTY (mêmes touches physiques), ou les flèches. **Maj** pour courir.
- La case sélectionnée suit le pointeur quand il est à portée (une case autour du personnage) ; sinon, c'est la case devant le personnage.
- **Utiliser** l'emplacement choisi sur la case sélectionnée : **E**, **Espace** ou un clic. Cueillir se fait à main nue, quel que soit l'objet tenu.
- **Champ** : la houe laboure l'herbe libre ; des graines tenues sèment sur la terre labourée ; l'arrosoir l'humidifie pour 12 h. Une culture mûre se récolte à main nue, quel que soit l'objet tenu.
- **Inviter** : en jeu, « Accès » dans le menu (pour qui peut inviter ou gérer) crée un code pour un membre ou un visiteur, liste les codes en cours (à retirer) et les membres (rôle à changer, à retirer). À l'accueil, « Rejoindre avec un code » ajoute l'île à la liste des îles à visiter. Un visiteur regarde sans rien changer.
- **Poser un objet** : tenir une clôture, un chemin, un panneau ou un coffre montre son aperçu sur la case choisie, net s'il y a la place, pâle et rougi sinon. « Utiliser » le pose. La hache reprend la clôture, le panneau et le coffre (vide), la pioche le chemin.
- **Coffre** : l'utiliser à portée l'ouvre, quel que soit l'objet tenu. Un clic passe une pile de l'autre côté (sur une pile du même objet, sinon dans la première case vide), le clic droit ou Maj la moitié ; glisser une pile la pose sur la case choisie, dans le coffre ou le sac ; au clavier, **Tab** puis **Entrée**. **Échap** ou « Fermer » le ferme. Retirer un membre ou un code demande une confirmation.
- **Établi** : l'utiliser à portée l'ouvre. Clic sur une recette pour la choisir, puis « Fabriquer » ; au clavier, **Tab** passe d'une recette à l'autre et **Entrée** fabrique celle qui a le focus. **Échap** ou « Fermer » le ferme.
- **Barre d'outils** : touches **1** à **8** (rangée des chiffres ou pavé numérique), molette, ou clic sur une case.
- **Sac** : **I** ou **B** pour l'ouvrir ou le fermer, **Échap** pour lâcher ce qui est tenu, puis pour fermer.
  - À la souris, glisser une pile pour la déplacer ; clic droit ou Maj pour n'en prendre que la moitié.
  - Au clavier, **Tab** passe d'une case à l'autre. **Entrée** prend une pile (la moitié avec Maj), puis la pose sur la case choisie ensuite.
- **Simuler un réseau dégradé** (développement seulement) : ajouter `?net=150,2` à l'adresse du jeu, pour 150 ms d'aller-retour et 2 % de paquets perdus puis retransmis comme en TCP, dans les deux sens. Comme TCP, le simulateur ne réordonne jamais les paquets : ceux qui attendent derrière une retransmission repartent dans l'ordre.
- **Sonde de développement** : dans la console du navigateur, `__cozyPresence()` donne :
  - la position prédite et celle confirmée par le serveur ;
  - les entrées en attente d'acquittement ;
  - le zoom et l'origine du monde à l'écran.

  `__cozyActions()` donne les emplacements, l'emplacement choisi, les actions sans réponse et le champ tel que le serveur le montre (terre, cultures, stades).

### Ports et serveur de jeu

| Service | Port local | Accès |
|---|---|---|
| Client (Vite) | 5173 | http://127.0.0.1:5173, l'origine du jeu |
| API | 2567 | via le client, sous `/api` |
| Serveur de jeu (Colyseus) | 2568 (`GAME_PORT`) | via le client, sous `/game` (WebSocket) |
| Métriques Prometheus | 9464 (`METRICS_PORT`) | http://127.0.0.1:9464/metrics, interface locale seulement |

Dans le jeu, « Entrer sur l'île » demande un ticket à l'API, puis rejoint la salle de l'île. L'île est chargée à la première entrée et déchargée 60 s après le départ du dernier joueur.

### Base de données locale

```sh
docker compose up -d --wait     # PostgreSQL 18 sur 127.0.0.1:15432 (identifiants de développement)
pnpm db:migrate                 # applique les migrations versionnées et affiche leur état
pnpm db:drill                   # exercice de reprise : pg_dump, restauration dans une base neuve, comparaison
pnpm db:reset                   # ce qu'effacerait la remise à zéro ; avec --confirm, vide comptes, îles et sacs
pnpm test                       # inclut les tests d'intégration si DATABASE_URL est défini dans .env
pnpm --filter @cozy/spike-island-room load -- --islands 10 --seconds 30 [--crash] [--colyseus]
```

Les scripts de compilation natifs des dépendances sont refusés par défaut : toute exception passe par une revue et la table `allowBuilds` de `pnpm-workspace.yaml`.

Le port 15432 est volontairement sous 49152 : sous Windows, Hyper-V, WSL ou Docker réservent au hasard, après un redémarrage, des blocs de 100 ports au-dessus de 49152, et Docker ne peut plus les ouvrir (« An attempt was made to access a socket in a way forbidden by its access permissions »). L'ancien port, 54329, l'a été le 2026-12-03. Le `.env` d'un poste qui date d'avant ce changement doit passer `DATABASE_URL` sur 15432. Les plages réservées se lisent avec `netsh interface ipv4 show excludedportrange protocol=tcp`.

Sans `DATABASE_URL`, les tests qui ont besoin de la base se désactivent d'eux-mêmes. Règles des migrations et procédures de restauration : [docs/operations/backup-and-restore.md](operations/backup-and-restore.md). En CI, un service PostgreSQL les exécute.

### Modifier le contenu du jeu

1. Éditer les fichiers de `packages/content/data/` et les noms dans `packages/content/locales/fr.json`.
2. Incrémenter `contentVersion` dans `data/version.json` : correctif pour un réglage, mineure pour un ajout, majeure pour un retrait ou un renommage (qui exige une migration des sauvegardes).
3. `pnpm content:lock`, puis `pnpm check`. La vérification signale chaque erreur et toute référence à un sprite non déclaré.

### Configuration locale (`.env`)

Copier `.env.example` en `.env` (jamais commité) et renseigner `ASEPRITE_PATH` (et `FFMPEG_PATH` si besoin), par exemple `D:\SteamLibrary\steamapps\common\Aseprite\Aseprite.exe` pour une installation Steam hors du disque système. Le pipeline lit ce fichier automatiquement.

### Ajouter un sprite

1. Déclarer l'entrée dans `tools/asset-pipeline/src/manifest/sprites.ts` : pack, fichier, grille, pivot et animations, avec les faits mesurés (durées lues dans la source Aseprite, pivot mesuré).
2. `pnpm assets:build` signale en une fois tout identifiant invalide, toute région hors image ou vide, toute licence incompatible et tout fichier différent de la version auditée.
3. Si le fichier source est nouveau ou a changé, relancer d'abord `pnpm assets:audit` et relire le diff du manifeste généré.

## Organisation du workspace

Voir l'[architecture cible §4](architecture/target-architecture.md#4-organisation-du-dépôt-cible). Paquets actuels :

| Paquet | Rôle |
|---|---|
| `tools/asset-audit` (`@cozy/asset-audit`) | Inventaire déterministe des packs sous licence |
| `tools/repo-guard` (`@cozy/repo-guard`) | Garde exécutée en CI contre la publication d'assets sous licence |
| `tools/image-io` (`@cozy/image-io`) | Décodage et encodage PNG, opérations RGBA (sans dépendance) |
| `tools/asset-pipeline` (`@cozy/asset-pipeline`) | Manifeste des sprites et construction de l'atlas |
| `tools/devtools` (`@cozy/devtools`) | Outils internes : visualiseur de sprites et d'animations (jamais livré) |
| `tools/perf` (`@cozy/perf`) | Mesure automatique des budgets de performance (jamais livré) |
| `packages/telemetry` (`@cozy/telemetry`) | Moniteur de frames, registre de métriques (Prometheus), budgets ; sans dépendance |
| `packages/content` (`@cozy/content`) | Contenu data-driven : schémas, validation, version ([ADR 0010](architecture/adr/0010-data-driven-content-format-and-versioning.md)) |
| `apps/server` (`@cozy/server`) | API HTTP (santé, authentification, tickets) et, à partir du lot 2.4, serveur de jeu |
| `apps/client` (`@cozy/client`) | Le jeu dans le navigateur : rendu PixiJS, interface canvas, menus de connexion |
| `packages/auth` (`@cozy/auth`) | Connexion par lien magique, sessions, tickets de connexion au jeu (Better Auth, serveur uniquement) |
| `packages/persistence` (`@cozy/persistence`) | Migrations, baux, sauvegardes atomiques, restauration ([ADR 0004](architecture/adr/0004-authoritative-island-rooms-and-durable-checkpoints.md)) |

## Conventions TypeScript

- **Exécution sans build** : Node.js exécute les sources `.ts` directement, et Vite les compilera pour le client. `tsc` ne sert qu'au typage (`noEmit`).
- Conséquences, vérifiées par le compilateur :
  - imports relatifs **avec l'extension `.ts`** ;
  - uniquement de la syntaxe effaçable (`erasableSyntaxOnly`) : pas d'`enum`, de `namespace` ni de propriétés de paramètres. Utiliser des objets `as const` et des unions.
- **Strict maximal** (`tsconfig.base.json`) : `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`. Les paquets sont consommés sous forme de sources : un paquet importé par d'autres doit donc passer avec ces réglages. Seule exception documentée : `tools/asset-audit`, qu'aucun autre paquet n'importe, relâche `noUncheckedIndexedAccess` pour ses lecteurs binaires.
- **TypeScript 6.0** : TypeScript 7 (portage natif) n'est pas encore pris en charge par typescript-eslint, qui exige `<6.1.0`. Migration dès que cette prise en charge sera publiée.
- Promesses : toute promesse doit être attendue ou gérée (`no-floating-promises`). Une erreur réseau ou de persistance ne doit jamais disparaître silencieusement.

## Dépendances

- **Âge minimal de 7 jours** avant d'installer une version publiée (`minimumReleaseAge` dans `pnpm-workspace.yaml`), comme protection contre les paquets compromis publiés récemment.
- Toute nouvelle dépendance est ajoutée au [registre des ressources tierces](legal/third-party-register.md#r-05--dépendances-logicielles) avec sa licence. Les outils partagés (TypeScript, ESLint, Vitest…) sont déclarés à la racine ; un paquet ne déclare que ses dépendances propres.
- Licences acceptées sans revue : MIT, ISC, BSD, Apache-2.0, BlueOak-1.0.0, OFL (polices). Toute autre licence passe par une revue consignée.

## Assets sous licence et dépôt public

Le dépôt est **public**. Les packs ne doivent jamais être commités : la garde `pnpm guard` et la CI le vérifient ([ADR 0002](architecture/adr/0002-licensed-raw-assets-out-of-version-control.md)). Aucune commande de la CI ne dépend de `assets/`. Un test qui aurait besoin d'un asset réel doit utiliser une **fixture synthétique** générée dans le test.

## Intégration continue

`.github/workflows/ci.yml` exécute `pnpm check` sur chaque push vers `main` et sur chaque pull request, avec des permissions en lecture seule.

## Commits

Commits atomiques au format Conventional Commits, en anglais : `feat`, `fix`, `docs`, `test`, `refactor`, `build`, `ci`, `chore`, avec une portée facultative (`tools`, `client`, `server`, `shared`…). `pnpm check` doit passer avant chaque commit.
