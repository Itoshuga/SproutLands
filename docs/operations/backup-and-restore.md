# Sauvegarde, restauration et migrations — procédures

> Statut : en vigueur pour le développement ; les cibles de production sont à mettre en place avec l'hébergement (décision D-07).
> Code : [`packages/persistence`](../../packages/persistence/). Décisions : [ADR 0004](../architecture/adr/0004-authoritative-island-rooms-and-durable-checkpoints.md), [modèle de données §8–9](../architecture/data-model.md).

La perte de progression est un incident critique (CLAUDE.md §14). Trois niveaux de protection coexistent.

| Niveau | Protège contre | Mécanisme | Perte maximale |
|---|---|---|---|
| 1. Sauvegarde de jeu | Crash d'un serveur de jeu | Sauvegarde atomique de chaque île toutes les 5 s, et synchrone pour les opérations de valeur | ≤ 5 s de gestes courants ; rien pour les opérations de valeur |
| 2. Points de restauration d'île | Erreur de jeu, vandalisme, bug de contenu | Instantanés de l'état d'une île dans `island_state_snapshots` : un à chaque réveil de l'île et un par jour pendant une longue session, les 7 plus récents gardés (H-22) ; d'autres faits à la main, avant une migration ou avant une restauration | Jusqu'au point choisi, pour **cette île seulement** |
| 3. Sauvegarde de la base | Perte du serveur de base, corruption, erreur d'exploitation | Production : archivage continu (PITR) et sauvegarde quotidienne hors site. Développement : `pg_dump` | Production : quelques secondes (PITR) ; développement : depuis le dernier dump |

## 1. Restaurer la base entière (reprise après sinistre)

### Exercice automatisé (développement)

```sh
docker compose up -d --wait
pnpm db:drill
```

L'exercice déroule les étapes suivantes :
1. crée une base source isolée, la migre et la remplit (25 joueurs, sauvegardes d'île, points de restauration) ;
2. la sauvegarde avec `pg_dump --format=custom` ;
3. la restaure avec `pg_restore` dans une **base neuve** ;
4. compare chaque table ligne à ligne (nombre de lignes et empreinte md5), et vérifie que les migrations sont reconnues comme appliquées ;
5. supprime les deux bases, et conserve le fichier dans `build/backups/`.

**Résultat du 2026-11-30** : succès.
- **11 tables identiques**, et aucune migration en attente après restauration.
- Dump de 27 Ko en **208 ms**, restauration en **293 ms**.

Ces durées valent pour un jeu de données minuscule. Le temps de restauration réel (RTO) sera mesuré sur un volume représentatif avant le lancement.

### Procédure manuelle

1. **Geler les écritures** : arrêter les serveurs de jeu. Les baux expirent, et aucune île ne peut plus être sauvegardée.
2. **Créer une base vide** : `CREATE DATABASE cozy_restored;`
3. **Restaurer** :
   ```sh
   docker compose exec -T postgres pg_restore -U cozy -d cozy_restored --no-owner --exit-on-error < sauvegarde.dump
   ```
4. **Vérifier** :
   - nombre de lignes par table ;
   - `pnpm db:migrate` sur la base restaurée doit indiquer « déjà à jour » ;
   - contrôle d'un échantillon d'îles et d'inventaires.
5. **Basculer** : pointer `DATABASE_URL` vers la base restaurée, redémarrer les serveurs, puis consigner l'incident (cause, heure, données perdues, communication aux joueurs).

**Règle** : on ne restaure jamais par-dessus la base en service. On restaure à côté, on vérifie, puis on bascule.

### Cibles de production (à mettre en place avec l'hébergement)

- **PITR** : archivage continu du WAL, avec une rétention d'au moins 7 jours.
- **Sauvegarde quotidienne** chiffrée, hors site, avec une rétention de 30 jours.
- **Exercice de restauration mensuel**, sur un environnement isolé, avec compte rendu daté. Une sauvegarde jamais restaurée n'est pas une sauvegarde.

## 2. Restaurer une île (support)

À utiliser pour une île endommagée : vandalisme d'un membre, bug de contenu, erreur de joueur signalée au support.

**D'où viennent les points** (lot 4.8) :
- `periodic` : le serveur de jeu en fait un **au réveil** de l'île, de l'état stocké, et **un par jour au plus** pendant une session qui dure, de ce qu'il vient de sauvegarder. Il n'en fait pas si l'île n'a pas changé depuis son dernier point. L'entretien horaire garde les **7 plus récents** de chaque île (`ISLAND_RESTORE_POINTS_KEPT`, H-22). Une île jouée chaque jour garde donc une semaine de points, une île délaissée garde ses derniers états ;
- `manual` : faits par le support, avant une intervention ;
- `before_migration` et `before_restore` : faits automatiquement, jamais supprimés par l'entretien.

Poids : un point est une copie du document de l'île, soit 470 Ko pour la plus grande île prévue (H-09) et bien moins pour une île ordinaire. Sept points de l'île maximale font donc environ 3,3 Mo.

**Procédure**, avec la commande `pnpm island:restore` (elle n'agit qu'avec `--confirm`) :

1. **Choisir le point** : `pnpm island:restore <île>` liste les points, du plus récent au plus ancien, avec leur date, leur version et leur motif.
2. **Voir ce que ferait la restauration** : `pnpm island:restore <île> <point> --operator <nom> --reason "<motif>"`. La commande compare l'île maintenant et au point : version, modules, nombre d'objets. Elle liste aussi les extensions qu'elle déferait, avec qui les a payées et combien, et celles qu'elle rendrait. Rien ne change.
3. **Décharger l'île** : aucun joueur ne doit y être connecté. La restauration est refusée tant qu'un serveur détient son bail. Après un crash, il suffit d'attendre l'expiration du bail, 15 s par défaut (scénario testé au lot 4.8).
4. **Restaurer** : la même commande avec `--confirm`. Elle appelle `restoreIsland(db, { islandId, snapshotId, operator: 'operator:<nom>', reason, … })`. L'opération :
   - prend le bail de l'île, si bien qu'un serveur figé qui se réveillerait ne pourra plus rien écrire ;
   - enregistre l'état courant comme point `before_restore`, ce qui rend l'opération réversible ;
   - écrit l'état restauré sous une **nouvelle** version (les versions ne reculent jamais) ;
   - fait suivre le registre des extensions : les extensions défaites quittent le registre et passent dans l'audit (`modulesDropped`), avec qui les a payées et combien ;
   - trace l'opérateur, le motif et les versions dans `audit_log`.
5. **Ce qui n'est pas restauré** : les inventaires des personnages et l'économie. Une compensation éventuelle est une opération distincte et tracée, pour éviter les attributions multiples (modèle de données §9).

## 3. Routage en production (rappel pour l'hébergement, D-07)

Le proxy inverse sert le client statique et réunit les deux services sous une seule origine :
- `/api/*` vers l'API (`PORT`) ;
- `/game/*` vers le serveur de jeu (`GAME_PORT`), WebSocket compris, avec le préfixe `/game` retiré.

Il réécrit `X-Forwarded-For`, dont dépend la limitation de débit. Le port des métriques (`METRICS_PORT`) n'est jamais exposé : seul un agent de supervision local le lit. À l'arrêt (SIGTERM), chaque île est sauvegardée et son bail libéré, ce qui permet de redémarrer sans attendre l'expiration des baux.

## 4. Migrations de schéma

- Une migration publiée **n'est jamais modifiée**. Toute évolution passe par une nouvelle migration numérotée (`packages/persistence/src/migrations/`), enregistrée dans `MIGRATIONS`.
- `pnpm db:migrate` applique les migrations en attente et affiche l'état de chacune.
- Chaque migration a un `down` testé. Le test d'intégration vérifie qu'un retour arrière laisse le schéma vide.
- Le schéma des tables de suivi de Kysely est toujours **explicite** : sans lui, Kysely cherche ses tables dans tous les schémas et échoue dès que la base en contient plusieurs (défaut trouvé par les tests le 2026-11-30).
- **Avant toute migration en production** :
  1. sauvegarde de la base ;
  2. points `before_migration` pour les îles concernées par une transformation de document ;
  3. répétition de la migration sur une copie anonymisée.
