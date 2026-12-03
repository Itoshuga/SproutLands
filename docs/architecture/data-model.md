# Modèle de données (proposition)

> Statut : **proposition** de préproduction (2026-11-30), à affiner pendant la phase 1. Les esquisses SQL visent PostgreSQL et servent à fixer les frontières, les clés et les contraintes, pas la syntaxe définitive.
> Contexte : [architecture cible](target-architecture.md), [ADR 0004](adr/0004-authoritative-island-rooms-and-durable-checkpoints.md).

## 1. Domaines et responsabilités d'écriture

| Domaine | Contenu | Qui écrit |
|---|---|---|
| Identité / compte | Compte, identités de connexion, sessions, préférences de compte | API HTTP (`packages/auth`, Better Auth) |
| Personnage | Apparence, inventaire personnel, barre d'outils, compétences, recettes connues, collections, quêtes, succès | La salle qui détient le verrou de session du personnage |
| Île | Terrain, modules, objets placés, cultures, ressources, coffres | La salle qui détient le bail de l'île |
| Accès | Membres, rôles, permissions, invitations, bannissements | API HTTP (transactions de niveau A) ; la salle applique les changements à chaud |
| Économie | Soldes, journal en partie double | Salle ou API, toujours en transaction de niveau A |
| Contenu | Définitions d'objets, cultures, recettes, outils, gabarits de modules | Dépôt Git (`packages/content`), versionné ; jamais modifié en base |
| Cosmétique (futur) | Catalogue cosmétique, droits (*entitlements*) | Attributions gratuites par le serveur de jeu ; achats par le processus de paiement serveur (phase commerciale) |
| Audit | Journal des actions sensibles (rôles, invitations, extensions, suppressions, restaurations) | API et salles |

**Identifiants** : les entités persistantes ont un UUID (v7, triable dans le temps). Les définitions de contenu ont un **identifiant texte stable** (`crop.carrot`, `item.wood`) qui ne change jamais une fois publié. Un renommage se fait par migration explicite.

## 2. Esquisse relationnelle

### 2.1 Compte et personnage

```sql
create table accounts (
  id          uuid primary key,
  status      text not null check (status in ('active', 'suspended', 'pending_deletion', 'deleted')),
  locale      text not null default 'fr',
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- Identité (migration 0003, décision D-08) : tables de Better Auth, auto-hébergée dans notre base.
-- L'e-mail n'est stocké qu'ici. Le compte de jeu (accounts) porte le même identifiant et naît avec l'identité.
create table auth_users (
  id              uuid primary key,
  name            text not null,          -- inutilisé (vide) : le nom affiché est celui du personnage
  email           text not null unique,   -- normalisé en minuscules
  email_verified  boolean not null,
  image           text,
  created_at      timestamptz not null,
  updated_at      timestamptz not null
);
-- auth_sessions (jeton du cookie, expiration à 30 jours, adresse IP et agent utilisateur pour la sécurité),
-- auth_accounts (fournisseurs externes, plus tard) et auth_verifications (liens magiques hachés, 10 min).

-- Un personnage par compte au lancement ; table distincte pour pouvoir évoluer.
create table characters (
  id            uuid primary key,
  account_id    uuid not null unique references accounts (id),
  display_name  text not null,
  appearance    jsonb not null,           -- couches visuelles : identifiants cosmétiques gratuits ou possédés
                                          -- (D-23 : l'apparence gratuite choisie vit dans progress.look ; cette colonne attend les droits payants)
  created_at    timestamptz not null default now()
);

-- État personnel écrit au checkpoint par la salle qui détient le verrou de session.
create table character_state (
  character_id    uuid primary key references characters (id),
  schema_version  int not null,
  inventory       jsonb not null,         -- emplacement → { item, qty, data }
  toolbar         jsonb not null,
  skills          jsonb not null,         -- { skill_id: xp }
  unlocks         jsonb not null,         -- recettes connues, entrées de collection découvertes
  quests          jsonb not null,
  updated_at      timestamptz not null
);
```

Ouverture d'une connexion de jeu (lot 1.7, migration 0002). Indépendant de la solution d'authentification (D-08) : l'API authentifie le compte, puis délivre un ticket que le serveur de jeu consomme à l'ouverture du WebSocket.

```sql
create table connection_tickets (
  token_hash   bytea primary key,           -- SHA-256 du jeton : le jeton lui-même n'est jamais stocké
  account_id   uuid not null references accounts (id),
  island_id    uuid not null references islands (id),  -- valable pour cette île seulement
  expires_at   timestamptz not null,        -- horloge de la base ; 30 s par défaut
  consumed_at  timestamptz,                 -- usage unique
  created_at   timestamptz not null default now()
);
```

Le jeton fait 256 bits aléatoires. Seul un compte actif en obtient un, et sa consommation est un seul `UPDATE` conditionnel, qui revérifie aussi le statut du compte : parmi plusieurs tentatives simultanées, une seule réussit. Un ticket expiré, rejoué, destiné à une autre île ou appartenant à un compte suspendu est refusé, sans que le client sache pourquoi.

L'inventaire est stocké en **document**. Il est toujours lu et écrit d'un bloc, dans la même transaction que l'île : c'est ce qui garantit la conservation des objets. Les quantités et la capacité sont validées par `packages/shared`. Les analyses passent par des agrégats, pas par des requêtes sur chaque emplacement.

**Document du personnage, version 3** (lot 3.1, progression au lot 5.1 ; `packages/shared/src/inventory.ts` et `progress.ts`, colonne `character_state.inventory`) :

```jsonc
{
  "v": 3,
  "slots": [                                   // 32 emplacements : 8 de barre d'outils, puis 24 de sac
    { "item": "item.hoe", "qty": 1 }, null, …
  ],
  "recent": [                                  // les 64 dernières demandes appliquées, avec leur résultat
    { "id": "6f1c…", "outcome": "gathered" }
  ],
  "progress": {                                // phase 5
    "xp": { "skill.foraging": 42 },            // expérience par compétence ; le niveau s'en déduit (skills.json)
    "found": ["item.hoe", "item.log"]          // objets tenus au moins une fois (le carnet, lot 5.2), 2 000 au plus
  }
}
```

La progression vit **dans le document du personnage**, et non dans des colonnes à part comme le prévoyait le schéma ci-dessus. Elle est ainsi écrite dans la même sauvegarde que les demandes qui l'ont donnée : une demande renvoyée trouve son résultat dans `recent` et ne rapporte rien une seconde fois. Seul le serveur la modifie, à partir des actions qu'il a appliquées. La migration v2 → v3 part d'une expérience nulle, avec pour objets trouvés ceux que le personnage tient ; les actions passées ne sont pas reconstituées.

- `recent` rend chaque demande d'action idempotente. Une demande réémise (reconnexion, nouvel essai) retrouve son résultat au lieu d'être appliquée deux fois, **même après un plantage et un redémarrage**, car il est sauvegardé dans la même transaction que ses effets. Une demande perdue avec les effets d'un plantage est appliquée une fois à sa réémission.
- La version 1 (un enregistrement objet → quantité, jamais rempli par le jeu) est migrée à son chargement. Ses objets sont conservés ; un document vide reçoit le **kit de départ** du contenu (`data/starter-kit.json`). Ainsi, tout personnage, ancien ou nouveau, a ses outils dès sa première entrée sur une île.

### 2.2 Île, modules et baux

```sql
create table islands (
  id                uuid primary key,
  owner_account_id  uuid not null unique references accounts (id),   -- une seule île par compte
  name              text not null,
  seed              bigint not null,
  status            text not null check (status in ('active', 'pending_deletion', 'deleted')),
  created_at        timestamptz not null default now()
);

create table island_state (
  island_id        uuid primary key references islands (id),
  schema_version   int not null,
  content_version  text not null,
  state_version    bigint not null,        -- incrémenté à chaque checkpoint
  document         jsonb not null,         -- état du monde (§3)
  saved_at         timestamptz not null
);

-- Points de restauration (lot 4.8, H-22) : un au réveil de l'île et un par jour au plus pendant une longue session,
-- les 7 plus récents gardés par île ; plus ceux faits à la main, avant chaque migration et avant chaque restauration,
-- jamais supprimés automatiquement. Restauration par le support : `pnpm island:restore`.
create table island_state_snapshots (
  island_id      uuid not null references islands (id),
  state_version  bigint not null,
  document       jsonb not null,
  reason         text not null check (reason in ('periodic', 'before_migration', 'before_restore', 'manual')),
  created_at     timestamptz not null default now(),
  primary key (island_id, state_version)
);

-- Registre faisant foi des modules débloqués (opération de niveau A, coût traçable).
create table island_modules (
  island_id         uuid not null references islands (id),
  mx                int not null,
  my                int not null,
  template_id       text not null,         -- gabarit de contenu du module
  unlocked_at       timestamptz not null,
  unlocked_by       uuid references characters (id),
  ledger_entry_id   uuid references ledger_entries (id),
  primary key (island_id, mx, my)
);

-- Écrivain unique (ADR 0004) : jetons de clôture strictement croissants.
create table island_leases (
  island_id   uuid primary key references islands (id),
  holder_id   text not null,               -- processus et salle
  epoch       bigint not null,
  expires_at  timestamptz not null
);

create table character_sessions (
  character_id  uuid primary key references characters (id),
  island_id     uuid not null references islands (id),
  holder_id     text not null,
  epoch         bigint not null,
  expires_at    timestamptz not null
);
```

`island_modules` et le document d'île sont écrits dans la **même transaction**. Au chargement, une incohérence (module listé sans terrain, ou l'inverse) bloque l'île et déclenche une alerte : on ne corrige jamais silencieusement.

**Mis en œuvre au lot 4.2** (migration 0007), sous une forme réduite en attendant l'économie de la phase 6 : pas de `ledger_entry_id`, le coût payé est gardé dans la ligne (`cost`, liste d'objets et de quantités) avec l'identifiant de la demande (`request_id`). Le module de départ n'a pas de ligne. Une restauration fait suivre le registre au document restauré ; les lignes qu'elle retire, avec le payeur et le coût, restent dans l'entrée d'audit `island_restored`, pour décider d'un remboursement.

### 2.3 Accès et permissions

```sql
create table island_members (
  island_id    uuid not null references islands (id),
  account_id   uuid not null references accounts (id),
  role         text not null check (role in ('owner', 'member', 'visitor')),
  permissions  int not null,               -- masque : BUILD, HARVEST, USE_SHARED_CHESTS, INVITE, MANAGE
  added_by     uuid references accounts (id),
  added_at     timestamptz not null default now(),
  primary key (island_id, account_id)
);

create table island_invites (
  id           uuid primary key,
  island_id    uuid not null references islands (id),
  code_hash    bytea not null unique,      -- le code en clair n'est jamais stocké
  role         text not null check (role in ('member', 'visitor')),
  permissions  int not null,
  max_uses     int,
  uses         int not null default 0,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  created_by   uuid not null references accounts (id),
  created_at   timestamptz not null default now()
);

create table island_bans (
  island_id   uuid not null references islands (id),
  account_id  uuid not null references accounts (id),
  reason      text,
  created_at  timestamptz not null default now(),
  primary key (island_id, account_id)
);

create table audit_log (
  id           uuid primary key,
  island_id    uuid references islands (id),
  actor        uuid references accounts (id),
  action       text not null,              -- 'role_changed', 'invite_revoked', 'module_unlocked', 'island_restored'…
  details      jsonb not null,
  occurred_at  timestamptz not null default now()
);
```

Permissions par défaut (proposition) :

| Permission | Propriétaire | Membre | Visiteur |
|---|---|---|---|
| Se déplacer, interagir sans modifier | ✓ | ✓ | ✓ |
| Récolter, cultiver | ✓ | ✓ | — |
| Construire, placer, retirer | ✓ | ✓ (réglable) | — |
| Utiliser les coffres partagés | ✓ | ✓ (réglable) | — |
| Inviter | ✓ | réglable | — |
| Gérer (rôles, extensions, réglages) | ✓ | — | — |
| Supprimer l'île | ✓ (confirmation forte) | — | — |

La révocation d'un membre prend effet **immédiatement** : la salle est notifiée, retire les permissions et éjecte le joueur s'il est connecté.

**Mise en œuvre (lot 3.7, migration 0005)** : `island_members` et `island_invites` comme ci-dessus (`expires_at` obligatoire). Le propriétaire est le premier membre de son île, ajouté à sa création ; la migration l'a ajouté à chaque île existante. Un index partiel garantit un seul propriétaire par île. Les bannissements (`island_bans`) restent à faire. Chaque création, révocation, adhésion, changement de rôle ou retrait est écrit dans `audit_log`. Un changement de membre émet `pg_notify('island_access', <île>)` dans sa transaction : la salle qui tient l'île relit alors les adhésions des joueurs présents.

### 2.4 Économie (registre en partie double)

```sql
create table currency_accounts (
  id           uuid primary key,
  owner_kind   text not null check (owner_kind in ('character', 'island', 'system')),
  owner_id     uuid,                         -- null pour les comptes système
  system_code  text unique,                  -- 'source.npc_shop', 'sink.expansion'… (owner_kind = 'system')
  currency     text not null,                -- 'gold'
  balance      bigint not null,
  check (owner_kind = 'system' or balance >= 0),
  check ((owner_kind = 'system') = (system_code is not null))
);

create table ledger_entries (
  id               uuid primary key,
  idempotency_key  text not null unique,     -- une opération n'est appliquée qu'une fois
  kind             text not null,            -- 'npc_sale', 'quest_reward', 'craft_fee', 'module_unlock', 'transfer'…
  island_id        uuid references islands (id),
  actor            uuid references characters (id),
  content_version  text not null,
  details          jsonb not null,
  occurred_at      timestamptz not null default now()
);

create table ledger_lines (
  entry_id             uuid not null references ledger_entries (id),
  currency_account_id  uuid not null references currency_accounts (id),
  delta                bigint not null,
  primary key (entry_id, currency_account_id)
);
-- Invariant : pour chaque écriture, somme(delta) = 0 (contrôlé dans la transaction et par un audit périodique).
```

**Mis en œuvre au lot 6.1** (migration 0008, D-24) : comptes de personnages et comptes système (`source.…`, `sink.…`), sans trésorerie d'île ; `character_id` passe à null si le personnage est supprimé, ses écritures restant. Une contrainte différée refuse toute écriture déséquilibrée. Le solde qui fait foi est celui du document du personnage (`solins`) ; `balance` le recopie à chaque point de sauvegarde, et l'audit horaire compare les deux.

- Les **comptes système** matérialisent les sources (création de monnaie) et les puits (retrait). Leur solde cumulé mesure directement l'inflation.
- Les transferts d'objets de valeur (échanges, coffres partagés) sont tracés dans un journal `item_transfers` de même principe : clé d'idempotence, acteur, objet, quantité, origine, destination.
- **Trésorerie d'île** : le schéma la permet (`owner_kind = 'island'`), mais son existence relève d'une décision de design (registre des décisions).

### 2.5 Droits cosmétiques (conçus maintenant, implémentés en phase commerciale)

```sql
create table entitlements (
  id             uuid primary key,
  account_id     uuid not null references accounts (id),
  cosmetic_id    text not null,             -- identifiant stable du catalogue cosmétique
  source         text not null check (source in ('earned', 'purchase', 'event', 'founder_pack', 'compensation')),
  source_ref     text,                      -- quête, achat, événement…
  granted_at     timestamptz not null default now(),
  revoked_at     timestamptz,
  revoke_reason  text,
  unique (account_id, cosmetic_id, source, source_ref)
);
-- Phase commerciale uniquement : purchases (provider_payment_id unique), payment_events (provider_event_id unique).
```

Ces tables sont **séparées de l'inventaire de jeu**. Aucune table de gameplay ne référence un achat. Aucun chemin de code ne convertit un droit ou un achat en monnaie, en ressource ou en capacité. Un objet cosmétique placé sur une île coopérative mémorise `placed_by` et `cosmetic_id`. Si son propriétaire quitte l'île ou perd le droit, l'objet est rendu au stockage de son propriétaire, et non transféré (règle à confirmer avant la boutique).

## 3. Document d'état d'île

Mis en œuvre au lot 2.2 (`packages/shared/src/island`), version de schéma 1, puis **version 2** au lot 3.1, **version 3** au lot 3.4, **version 4** au lot 3.5 et **version 5** au lot 4.9. En version 2, une ressource porte son état : les coups reçus (`hits`), et l'heure serveur de sa repousse (`regrowAt`) tant qu'elle a disparu. Son emprise reste réservée pendant ce temps. La version 3 ajoute la terre labourée (`soil`) et les cultures (`crops`). Le document de la version 1 :

```jsonc
{
  "schemaVersion": 1,
  "contentVersion": "0.2.0",
  "spawn": { "x": 8, "y": 7 },                      // zone d'arrivée sûre (tuile globale)
  "dock":  { "x": 9, "y": 7, "facing": "east" },    // tuile de rivage du futur bateau ; le ponton part vers "facing"
  "modules": {
    "0,0": {
      "templateId": "module.start",
      "terrain": {                                  // une couche = 100 bits (ligne par ligne), en base64url : 18 caractères
        "ground": "…", "grass": "…", "darkGrass": "…"
      }
    }
  },
  "resources": [                                     // ressources naturelles ; (x, y) = tuile en bas à gauche de l'emprise
    { "id": "0190…", "def": "resource.tree.oak", "x": 2, "y": 3 }
  ],
  "decor": [                                         // éléments purement visuels sur l'eau, à 4 tuiles au plus de la terre
    { "id": "0191…", "def": "decor.lily", "x": 11, "y": 2 }
  ]
}
```

- **Encodage du terrain** : un champ de bits suffit (13 octets par couche et par module). L'encodage RLE envisagé à l'origine n'apporte rien à cette taille. Le décodage n'accepte que la forme canonique.
- **Ressources, version 2** : `{ "id", "def", "x", "y", "hits"?, "regrowAt"? }`. Une ressource cueillie qui repousse garde sa place avec `regrowAt`. Celle qui ne repousse pas (un caillou) disparaît du document. La salle fait repousser chaque seconde ce dont l'heure est venue, y compris après un long déchargement de l'île. Une ressource bloquante attend qu'aucun personnage ne se tienne à sa place.
- **Terre labourée, version 3** : `soil: [{ "x", "y", "wateredUntil"? }]`. Une case labourée est de l'herbe libre : aucune ressource ne s'y trouve, debout ou en attente de repousse. `wateredUntil` est l'heure serveur jusqu'à laquelle la terre reste humide (durée d'un arrosage dans `packages/content/data/farming.json`, 12 h, hypothèse H-08).
- **Cultures, version 3** : `crops: [{ "id", "def", "x", "y", "progressMs", "progressAt" }]`, une au plus par case labourée. La croissance est **comptée, jamais simulée** (`packages/shared/src/rules/farming.ts`) : la culture avait poussé de `progressMs` à l'heure serveur `progressAt`. Elle a poussé depuis de tout le temps où sa terre était humide, sans dépasser sa durée de croissance. Une terre sèche met la culture en pause. Elle ne meurt jamais, quelle que soit l'absence. Arroser **arrête d'abord le compte** à l'heure de l'arrosage, puis repousse `wateredUntil` : un nouvel arrosage prolonge l'avenir sans réécrire ce qui a poussé. Une île déchargée plusieurs jours retrouve donc ses cultures exactement où elles en sont. La salle n'envoie aux clients que le stade et la maturité, recalculés chaque seconde, dans son état indexé par case. Le message d'arrivée envoie le document sans `soil` ni `crops`, que l'état porte déjà.
- **Objets placés, version 4** : `objects: [{ "id", "def", "x", "y" }]`, avec l'emprise et le blocage de leur définition (l'établi : 2 × 1 cases, bloquant). Un objet se pose sur une terre libre : jamais sur une ressource, même une fleur ou une ressource qui repousse, ni sur la terre labourée, le point d'arrivée ou le ponton. La migration 3 → 4 ajoute `objects: []`. Les objets que les gabarits posent d'emblée (l'établi) sont **donnés au réveil** à une île qui ne les a pas encore. Ils prennent leur place dans le gabarit si elle est libre, sinon la plus proche, cherchée anneau par anneau dans un ordre fixe. Leur identifiant est dérivé de l'île et de la définition : donné à nouveau après un crash, l'objet reste le même.
- **Objets au sol, version 5 (lot 4.9)** : `drops: [{ "id", "item", "qty", "x", "y", "readyAt", "by"? }]`, ce qu'un outil a fait tomber et que personne n'a encore ramassé. `x` et `y` sont en pixels du monde (un objet n'occupe pas de case et ne bloque rien) ; `readyAt` est l'heure serveur à partir de laquelle il peut être ramassé (une fois retombé) ; `by` est le personnage qui l'a fait tomber, servi seul pendant quelques secondes (H-24). La validation exige une quantité entière positive, un identifiant unique et une position sur la terre. Ramasser retire l'objet de l'île et l'ajoute au sac **dans le même pas** de la salle ; la sauvegarde suivante écrit les deux ensemble : après un crash, l'objet est de nouveau au sol et absent du sac, jamais aux deux endroits. Rien n'expire. La migration 4 → 5 ajoute `drops: []` (références `island-v4.json` et `island-v4.migrated.json`).
- **Fruits des arbres (lot 4.10)** : une ressource fruitière peut porter `fruitAt`, l'heure serveur à laquelle elle porte de nouveau ses fruits après qu'un coup les a fait tomber. Absent, l'arbre porte ses fruits : un document plus ancien est donc déjà juste, et **la version reste 5**. `fruitAt` survit à l'abattage et à la repousse de l'arbre. La salle le retire quand son heure est venue, en même temps qu'elle fait repousser les ressources, y compris au réveil d'une île déchargée. La validation exige un entier positif.
- **Coffres (lot 3.6)** : un objet qui stocke porte ses cases (`slots`, autant que sa définition en prévoit), partagées par l'île. Sa validation vérifie leur nombre et chaque pile. Le journal des coffres est une table à part, `chest_transfers` (île, coffre, personnage, objet, quantité signée : dépôt > 0, retrait < 0, demande, date), unique par demande et par objet. Il est écrit par la sauvegarde qui écrit l'île et les sacs, jamais seul. Il est conservé 180 jours, durée réglable (D-18) : la tâche d'entretien du serveur supprime les lignes plus anciennes (index `chest_transfers_occurred`, migration 0006).
- **Migration 2 → 3** : ajoute `soil: []` et `crops: []`. Les documents de référence `island-v2.json` et `island-v2.migrated.json` rejoignent ceux de la version 1 (`packages/shared/test/fixtures`).
- **Couches** : sable (`ground`), herbe, herbe foncée. Chacune est contenue dans la précédente, **avec une marge d'une tuile** : l'herbe ne touche jamais le rivage, dont la tuile de sable porte le liseré d'écume, et l'herbe foncée ne laisse jamais voir le sable. La terre labourée est un état de l'île (`soil`, ci-dessus), et non une couche du gabarit. Les chemins et les objets placés rejoindront le schéma par une migration du document.
- **Validation** (`validateIslandDocument`, à la création, au chargement et pour chaque gabarit dans `pnpm content:check`) :
  - raccords des couches ;
  - terre d'un seul tenant ;
  - modules connectés et dans le rayon d'extension (R = 3, hypothèse H-09) ;
  - ponton face à l'eau libre, avec trois tuiles d'eau pour le ponton et la barque ;
  - arrivée dégagée ;
  - emprises bloquantes sans chevauchement ;
  - définitions connues ;
  - décors sur l'eau, près de la terre.
- **Gabarits** : écrits en texte, 10 lignes de 10 caractères (`~` eau, `s` sable, `g` herbe, `d` herbe foncée), avec leurs placements (`packages/content/data/modules/`).

- **Rattrapage d'une culture** : `progressMs += durée de chevauchement entre [progressUpdatedAt, maintenant] et [.., wateredUntil]`. Une culture non arrosée **met sa croissance en pause** et ne meurt pas. Fonction pure, testée avec des horloges simulées.
- **Rendu du terrain** : les tuiles d'autotile (47 variantes) ne sont **pas stockées**. Elles sont calculées à partir des couches et du masque terrestre de toute l'île, ce qui garantit des raccords continus après extension.

## 4. Coordonnées et règles d'extension

- Coordonnées de tuile globales entières `(tx, ty)`. Un module couvre `mx·10 ≤ tx < mx·10 + 10`. Le module de départ est `(0, 0)`.
- **Placement d'un module** (validé côté serveur, niveau A) :
  1. Le module n'existe pas encore.
  2. Il est adjacent orthogonalement à au moins un module existant (l'île reste connexe).
  3. Il est dans les bornes `|mx|, |my| ≤ R` (R configurable).
  4. Les conditions de déblocage (progression) sont remplies et le coût est payé, avec une écriture au registre.
  5. Il ne recouvre pas les tuiles d'eau du ponton : l'emplacement du bateau reste toujours accessible (règle révélée par l'outil d'aperçu, lot 2.2).
  6. Les décors marins qu'il recouvre disparaissent avec l'eau ; les ressources et les constructions ne sont jamais touchées.
- **Composition** (mise en œuvre au lot 4.1, `packages/shared/src/island/extension.ts`) : le terrain d'un nouveau module provient d'un **gabarit d'extension** (`packages/content/data/extensions/`), choisi de façon déterministe à partir de l'identifiant de l'île et de la position. Les gabarits sont conçus à la main pour la qualité de level design ; leur anneau de sable leur permet de faire face à la mer de tous côtés. Ajouter un module ne déplace ni n'écrase **aucun** objet, culture ou ressource existant. **Une seule exception, sur la couche d'herbe** : là où le nouveau module rejoint l'île, la bande de sable de l'ancien rivage devient herbe quand elle sépare deux prairies, des deux côtés de la jonction, jamais à moins d'une case de l'eau. Sans cela, chaque jonction laisserait une ligne de sable en travers de l'île. La terre elle-même ne change pas, et toute pose reste valide (le sable et l'herbe sont tous deux de la terre).
- **Coût** : le n-ième module coûte, pour chaque objet, `base + pas × (n − 1)` (`packages/content/data/extension-cost.json`, hypothèse H-15).
- **Contrôle automatique** : pour chaque gabarit, `pnpm content:check` applique les règles de raccord, et le visualiseur (`pnpm devtools`, section « modules d'île ») montre le module seul ou entouré de voisins, avec le verdict des règles. Le test du visualiseur compare ces aperçus à des captures de référence locales. Les autotiles sont calculés sur l'île entière : un rivage disparaît à la jonction de deux modules.

## 5. Progression personnelle et progression d'île

| Élément | Portée | Remarque |
|---|---|---|
| Inventaire, barre d'outils | Personnel | Suit le joueur d'île en île |
| Compétences, recettes connues, collections, quêtes, succès | Personnel | — |
| Monnaie | Personnel ; trésorerie d'île optionnelle | Décision de design en attente |
| Terrain, modules, objets placés, cultures, ressources | Île | — |
| Coffres partagés | Île | Contributions et retraits journalisés |
| Coffres personnels placés | Emplacement : île ; contenu : propriétaire | Accès réservé au propriétaire |
| Améliorations d'île (bâtiments débloqués) | Île | — |
| Apparence, droits cosmétiques | Compte | Jamais transférables au lancement |

## 6. Contenu piloté par les données (exemples)

```json
{
  "id": "crop.carrot",
  "seedItem": "item.seed.carrot",
  "produce": { "item": "item.carrot", "min": 1, "max": 2 },
  "growthMs": 600000,
  "stages": [
    { "atProgress": 0.0, "sprite": "crop.carrot.stage0" },
    { "atProgress": 0.25, "sprite": "crop.carrot.stage1" },
    { "atProgress": 0.5, "sprite": "crop.carrot.stage2" },
    { "atProgress": 0.75, "sprite": "crop.carrot.stage3" },
    { "atProgress": 1.0, "sprite": "crop.carrot.ripe" }
  ],
  "regrows": false
}
```

```json
{
  "id": "recipe.planks",
  "station": "station.workbench",
  "inputs": [{ "item": "item.wood", "qty": 2 }],
  "outputs": [{ "item": "item.planks", "qty": 1 }],
  "unlock": { "kind": "default" }
}
```

Chaque référence (`item.*`, `sprite`) est vérifiée au build : contenu → manifeste d'assets → registre de provenance.

## 7. Invariants et lieu de leur garantie

| # | Invariant | Garanti par |
|---|---|---|
| I1 | Une seule île par compte | `unique (islands.owner_account_id)` |
| I2 | 8 joueurs simultanés au plus par île | Réservation de place dans la salle, plus un test de charge |
| I3 | Un personnage dans une seule salle | `character_sessions` (clé primaire et époque) |
| I4 | Un seul écrivain par île | `island_leases.epoch` vérifié à chaque écriture |
| I5 | Aucun objet créé ni détruit involontairement | Checkpoint atomique île + personnages ; tests de propriété (sommes avant/après) |
| I6 | Une ressource unique n'est obtenue qu'une fois | Traitement séquentiel dans la salle ; test de récolte concurrente |
| I7 | Solde joueur ≥ 0, registre équilibré | `check`, somme des lignes nulle, audit périodique |
| I8 | Une opération de niveau A n'est appliquée qu'une fois | `unique (idempotency_key)` |
| I9 | Aucun droit payant attribué par le client | Seul le processus de paiement serveur peut écrire `source = 'purchase'` |
| I10 | Aucune conversion premium → progression | Tables séparées, aucune dépendance de code ; test d'équivalence gratuit/payant |
| I11 | Codes d'invitation jamais en clair, révocation immédiate | `code_hash`, notification de la salle |

## 8. Versionnement et migrations

- **Schéma SQL** : migrations numérotées et appliquées au déploiement, testées sur une copie anonymisée des données avant la production.
- **Documents** (`island_state`, `character_state`) : un `schema_version` par document et des fonctions de migration pures `vN → vN+1`. Une **bibliothèque de documents de référence** (un par version passée) est rejouée en test à chaque modification.
  - **Mis en œuvre au lot 3.1** : `migrateIslandDocument` (`packages/shared/src/island/migrations.ts`), appliquée par la salle au réveil de l'île. Un instantané `before_migration` est pris avant la première sauvegarde dans la nouvelle version.
  - Les références sont dans `packages/shared/test/fixtures` : `island-v1.json` et le résultat attendu de sa migration.
  - Une version inconnue est refusée, jamais devinée.
- **Contenu** : une `content_version` est enregistrée dans chaque document. Un contenu retiré (objet supprimé) passe par une table de remplacement explicite, et n'est jamais simplement perdu.
- Un instantané `before_migration` est pris avant toute migration en masse.

## 9. Données personnelles et conservation

- Données minimales : l'e-mail et les identités OAuth restent dans le domaine d'authentification ; pas de nom réel ni de date de naissance, sauf exigence légale (protection des mineurs, à faire valider juridiquement).
- **Suppression de compte** : statut `pending_deletion` avec délai et confirmation forte, puis suppression de l'île et anonymisation de l'acteur dans les journaux. Les agrégats économiques anonymes sont conservés.
- Journaux techniques : rétention courte (proposition : 30 jours). Instantanés d'île : rétention bornée (proposition : 7 jours plus les points de migration).
- **Tâche d'entretien** (lot 3.9, `apps/server/src/housekeeping.ts`) : au démarrage puis toutes les heures, dans chaque processus serveur, elle supprime le journal des coffres au-delà de sa durée (D-18 : 180 jours par défaut, `CHEST_JOURNAL_RETENTION_DAYS`) et les tickets de connexion expirés depuis plus d'une heure. Les futures durées de conservation s'y ajouteront.
