# ADR 0004 — Salles d'île faisant autorité, écrivain unique et checkpoints atomiques

- Statut : **Accepté** le 2026-11-30 : modèle validé par 9 tests d'intégration sur PostgreSQL et par des tests de charge et de crash ([rapport d'essai](../../spikes/2026-11-30-island-room.md)). Aucune duplication, perte bornée à la fenêtre de sauvegarde en cas de crash. Paramètres de départ : sauvegarde toutes les 5 s, bail de 15 s renouvelé au tiers. Le choix du transport (Colyseus ou WebSocket nu) reste ouvert (T3).
- Date : 2026-11-30

## Contexte

CLAUDE.md impose les exigences suivantes :
- un serveur qui fait autorité ;
- aucune duplication d'objets ;
- aucune perte de progression considérée comme acceptable ;
- 8 joueurs par île ;
- des îles déchargées sans coût lorsqu'elles sont vides ;
- une reprise après incident ;
- des requêtes répétées sans doublon.

Un inventaire personnel peut être modifié sur l'île d'un ami : il faut donc définir qui a le droit d'écrire quoi, et quand.

## Décision proposée

1. **Écrivain unique par île.** Une île active est hébergée par exactement une salle. La salle détient en base un **bail** `(island_id, holder_id, epoch, expires_at)` renouvelé périodiquement. Chaque écriture vérifie `epoch` (*fencing token*) : un détenteur obsolète ne peut plus rien écrire.
2. **Écrivain unique par personnage.** Un personnage n'est connecté qu'à une salle à la fois (verrou de session avec époque). Pendant ce temps, cette salle est seule à écrire son inventaire, sa monnaie et sa progression.
3. **Checkpoint atomique.** La salle écrit dans **une seule transaction** l'état de l'île et l'état des personnages présents qui ont changé. Une récolte ne peut donc jamais être enregistrée dans l'inventaire sans que la plante ait disparu de l'île, ni l'inverse.
4. **Deux niveaux de durabilité.**
   - **Niveau A** (monnaie, extensions, échanges, coffres partagés, rôles, suppression, droits cosmétiques) : checkpoint forcé incluant l'opération, **validé avant l'accusé de réception**, avec clé d'idempotence persistée (contrainte d'unicité).
   - **Niveau B** (gestes de jeu fréquents) : checkpoint périodique (cible ≤ 10 s), au départ d'un joueur, au passage en vidange et à l'arrêt.
5. **Idempotence.** Toute requête client porte un `requestId`. La salle garde les résultats récents par joueur ; les opérations de niveau A conservent leur clé en base.
6. **Rattrapage hors ligne paresseux.** Une île froide n'est pas simulée. Au chargement, les stades et productions sont recalculés à partir des horodatages serveur, par des fonctions pures de `packages/shared`.

## Conséquences

- Après un crash, on perd au plus la fenêtre du dernier checkpoint de niveau B, **sans incohérence ni duplication**. Les opérations de valeur (niveau A) ne sont jamais perdues une fois confirmées au joueur.
- Les tests d'acceptation doivent couvrir :
  - un crash pendant un checkpoint ;
  - la reprise par un autre processus pendant qu'un ancien détenteur se réveille ;
  - la réémission de requêtes après une coupure ;
  - deux joueurs qui récoltent la même plante ;
  - la déconnexion du propriétaire ;
  - le réveil d'une île froide.
- La fenêtre de niveau B est un compromis entre perte possible et charge de la base ; sa valeur sera fixée par mesure.

## Alternatives considérées

| Option | Raison du rejet |
|---|---|
| Écrire chaque action en base de façon synchrone | Charge élevée et latence sur chaque geste, sans gain d'intégrité par rapport aux checkpoints atomiques pour les gestes fréquents |
| *Event sourcing* complet | Puissant (audit, rejeu), mais coûteux à concevoir et à migrer. Réservé au journal économique (registre en partie double), pas à tout l'état du monde. |
| Plusieurs écrivains avec verrous optimistes par entité | Plus complexe, risque de conflits entre joueurs, aucun bénéfice tant qu'une île tient dans un processus |
