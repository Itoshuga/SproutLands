# Essai du serveur d'île — autorité, écrivain unique, sauvegardes atomiques (lot 1.3, partie 1)

> Date : 2026-11-30. Code : [`spikes/island-room`](../../spikes/island-room/), jetable. Décision : [ADR 0004](../architecture/adr/0004-authoritative-island-rooms-and-durable-checkpoints.md), désormais acceptée.
> Reproduire :
> - `docker compose up -d --wait` ;
> - `pnpm test` (tests d'intégration) ;
> - `pnpm --filter @cozy/spike-island-room load -- --islands 10 --seconds 30`, et avec `--crash` pour le scénario de crash.
>
> Les résultats sont écrits dans `build/spikes/island-room/`.

## 1. Question

Le modèle de l'ADR 0004 tient-il face à la concurrence, aux pannes et à la charge ? Ce modèle repose sur :
- une salle par île faisant autorité ;
- un bail avec époque de clôture ;
- une sauvegarde atomique de l'île et des inventaires ;
- l'idempotence des requêtes ;
- la croissance hors ligne évaluée à la demande.

Hypothèses H-01, H-02 et H-03. La comparaison Colyseus / WebSocket nu (T3) fait l'objet de la partie 2.

## 2. Ce qui a été construit

- **Baux et sessions** (`leases.ts`) :
  - expiration calculée sur l'horloge de PostgreSQL ;
  - reprise possible seulement après expiration, avec époque + 1 ;
  - renouvellement conditionné à l'époque détenue.
- **Sauvegarde** (`store.ts`) : une transaction qui verrouille et vérifie le bail de l'île et la session de chaque personnage modifié, puis écrit le document d'île et les inventaires. Elle échoue entièrement si une époque n'est plus valide.
- **Salle** (`room.ts`) :
  - actions traitées une à une ;
  - mémoire des derniers identifiants de requête par joueur ;
  - instantané synchrone, puis écriture asynchrone en file ;
  - passage en fermeture définitive si le bail est perdu ;
  - 8 joueurs au maximum.
- **Transport minimal** (`server-ws.ts`) : messages JSON validés, 1 Ko maximum, limitation de débit par connexion, sauvegarde toutes les 5 s, diffusion des positions à 10 Hz.
- **Script de charge** (`scripts/load.ts`) : 8 bots par île, et un **contrôle de conservation de bout en bout**. Chaque récolte confirmée à un bot doit figurer en base exactement une fois, ou dans la limite de la fenêtre de sauvegarde en cas de crash.

## 3. Tests d'intégration (PostgreSQL 18, schéma jetable, exécutés aussi en CI)

| Invariant | Test | Résultat |
|---|---|---|
| Une récolte disputée n'a qu'un gagnant | 2 joueurs, même case, même tick | ✅ |
| Une requête rejouée n'est appliquée qu'une fois | même identifiant deux fois | ✅ |
| Île et inventaires sont écrits ensemble ou pas du tout | panne injectée entre les deux écritures | ✅ (ni la plante retirée ni l'objet ajouté) |
| Pas de double propriétaire | île ouverte deux fois, personnage sur deux îles | ✅ refusés |
| Un serveur figé puis réveillé n'écrit plus | reprise après expiration, écriture tardive | ✅ rejetée, salle fermée |
| Croissance hors ligne | île déchargée, horloge avancée | ✅ |
| Capacité | 9ᵉ joueur | ✅ refusé |
| Départ d'un joueur | inventaire écrit, personnage libéré | ✅ |
| Époques croissantes | reprises successives | ✅ |

**Bug trouvé par le test de panne** : après une sauvegarde échouée, la file de sauvegardes restait bloquée sur la promesse rejetée, et **toutes les sauvegardes suivantes échouaient**. Un seul incident transitoire de base de données aurait donc empêché toute sauvegarde de l'île jusqu'à sa fermeture. Corrigé : la file survit à un échec, et les changements restent en attente pour la tentative suivante.

## 4. Charge (poste de développement, PostgreSQL sous Docker Desktop, en local)

| Mesure | 10 îles, 80 bots | 25 îles, 200 bots |
|---|---|---|
| Latence d'une action, p50 / p99 | 1,0 / 4,3 ms | 2,1 / 5,9 ms |
| CPU du serveur, moyenne / max | 4,8 % / 16 % | 9,2 % / 28 % |
| Mémoire (RSS) au repos → en charge | 71 → 87 Mo | 71 → 106 Mo (**≈ 1,4 Mo par île active**) |
| Sauvegarde, p50 / p99 | 23 / 56 ms | 41 / **102 ms** |
| Débit descendant par joueur | **5,8 Ko/s** | **5,8 Ko/s** |
| Conservation | 817 confirmées = 817 en base | 2011 = 2011 |

## 5. Crash brutal (10 îles, 80 bots, SIGKILL à mi-parcours)

| Mesure | Résultat |
|---|---|
| Délai avant que tous les joueurs retrouvent leur île | **15,5 s** (durée de vie du bail : 15 s) |
| Récoltes confirmées / en base | 1054 / 905 |
| Perdues | 149, soit exactement celles confirmées depuis la dernière sauvegarde (≈ 2 par joueur) |
| Dupliquées | **0** |

## 6. Conclusions

1. **Le modèle de l'ADR 0004 est validé** : aucune duplication dans aucun scénario ; perte bornée à la fenêtre de sauvegarde en cas de crash, et nulle en arrêt normal ; un serveur figé ne peut plus écrire. L'ADR passe à « Accepté ».
2. **Une île tient largement dans un processus** (H-01) : 25 îles pleines n'utilisent que 9 % de CPU et environ 1,4 Mo par île.
3. **Sauvegardes** (H-02) : environ vingt allers-retours SQL par sauvegarde se disputent 10 connexions, d'où un p99 de 102 ms à 25 îles. Pistes : regrouper les écritures d'inventaire en une requête, et adapter la taille du pool. Ce n'est pas bloquant, car les sauvegardes sont asynchrones.
4. **Débit** (H-03) : **5,8 Ko/s, au-dessus de la cible de 5 Ko/s**. Les positions répètent en JSON des UUID complets dix fois par seconde. Il faut des identifiants courts par salle, un encodage binaire et l'envoi des seules positions modifiées.
5. **Reprise après crash : 15 s d'indisponibilité**, imposées par la durée du bail. On peut la raccourcir (5 à 6 s, avec un renouvellement toutes les 1,5 à 2 s), au prix d'un trafic accru et d'un risque de reprise à tort pendant une longue pause du ramasse-miettes. À régler sur mesure.
6. **Expérience joueur** : après un crash, le client doit se resynchroniser sur l'état serveur (inventaire, plantes). Les opérations de valeur (niveau A) restent synchrones, ce qui borne la perte aux gestes courants.

## 7. Limites et suites

- Mesures en local : sans latence réseau réelle, avec PostgreSQL sous Docker Desktop. Elles seront refaites sur l'infrastructure cible.
- Les opérations de niveau A (sauvegarde synchrone avant confirmation) ne sont pas encore exercées.
- **Partie 2** (ci-dessous) : la même salle derrière Colyseus (T3).

---

# Partie 2 — Transport : Colyseus 0.18 ou WebSocket minimal (question T3)

> Reproduire : `pnpm --filter @cozy/spike-island-room load -- --islands 10 --seconds 30 --colyseus`, avec `--crash` en option. Décision : [ADR 0009](../architecture/adr/0009-colyseus-transport-around-a-transport-free-core.md).

## Protocole

- **Même cœur** `IslandRoom`, mêmes bots, mêmes mesures. Côté Colyseus :
  - une salle par île (`filterBy(['island'])`) ;
  - positions en **état de schéma**, envoyé en patchs binaires différentiels à 10 Hz ;
  - actions sous forme de messages, avec réponse à l'émetteur.
- **Concurrence au démarrage** : si le matchmaking crée deux salles pour la même île, la seconde échoue sur le bail et son client réessaie. Le bail garantit l'écrivain unique, quel que soit le comportement du matchmaking.

## Résultats

| Mesure (10 îles, 80 bots, 30 s) | WebSocket minimal | Colyseus 0.18 |
|---|---|---|
| **Débit descendant par joueur** | 5,81 Ko/s (JSON, positions complètes) | **0,57 Ko/s** (binaire, différentiel) |
| Latence d'une action, p50 / p99 | 1,0 / 4,3 ms | 2,4 / 9,4 ms |
| CPU du serveur, moyenne | 4,8 % | 3,8 % |
| Mémoire au repos → en charge | 71 → 87 Mo | 89 → 102 Mo |
| Connexion des 80 joueurs | 85 ms | 287 ms |
| Conservation (sans crash) | 817 = 817 | 794 = 794 |

| Mesure (25 îles, 200 bots) | WebSocket minimal | Colyseus 0.18 |
|---|---|---|
| Latence p99 | 5,9 ms | 10,7 ms |
| CPU moyen / max | 9,2 % / 28 % | 9,1 % / 26 % |
| Mémoire en charge | 106 Mo (≈ 1,4 Mo par île) | 135 Mo (≈ 1,9 Mo par île) |
| Débit par joueur | 5,83 Ko/s | 0,57 Ko/s |
| Conservation | 2011 = 2011 | 1979 = 1979 |

**Crash (SIGKILL, instant aléatoire dans la période de sauvegarde)** :

| Transport | Récoltes perdues / fenêtre | Dupliquées | Reprise |
|---|---|---|---|
| Colyseus | 87 / 131 ; 46 / 138 | 0 | 12,6 s ; 13,8 s |
| WebSocket | 100 / 145 ; 98 / 155 | 0 | 12,2 s ; 11,2 s |

## Ce que l'essai a appris en chemin

- **Chaîne d'approvisionnement** : le méta-paquet `colyseus` tire uWebSockets.js **depuis un dépôt GitHub**, que pnpm refuse à juste titre. Les paquets modulaires (`@colyseus/core`, `ws-transport`, `schema`, `sdk`) suffisent. Le script de compilation native de `msgpackr-extract` est refusé explicitement ; le repli en JavaScript fonctionne.
- **API mouvante** : Colyseus est en version 0.x et son API change d'une version mineure à l'autre. Exemple : la v5 du schéma remplace les chaînes de type par des constructeurs `t.int16()`.
- **Deux erreurs de mesure corrigées** :
  - **reprise faussement instantanée** : la reconnexion automatique du SDK retarde l'événement de départ, et mes bots restaient comptés comme connectés ;
  - **pertes systématiquement nulles ou maximales** : le crash tombait toujours à la même phase du cycle de sauvegarde. Il est désormais aléatoire, et les pertes couvrent tout l'intervalle attendu.

## Conclusions

1. **L'intégrité ne dépend pas du transport** : le cœur garantit l'écrivain unique, l'atomicité et la conservation derrière les deux transports.
2. **Colyseus résout d'emblée le dépassement de débit** (÷10 grâce à l'état binaire différentiel). Il apporte aussi le matchmaking, les jetons de reconnexion et un SDK client, ainsi qu'une voie de passage à plusieurs processus (présence partagée).
3. **Son coût est modéré** : environ 5 ms de latence en plus (sans effet perceptible pour des gestes de ferme), environ 18 Mo de mémoire de base et 0,5 Mo de plus par île.
4. **Ses risques sont maîtrisables** : API pré-1.0 et dépendances à surveiller. Le cœur reste sans aucune dépendance à Colyseus, si bien qu'un retour à un transport maison reste possible ; c'est démontré par cet essai.
5. **Décision** : **Colyseus 0.18 en paquets modulaires**, autour d'un cœur indépendant du transport ([ADR 0009](../architecture/adr/0009-colyseus-transport-around-a-transport-free-core.md)).
