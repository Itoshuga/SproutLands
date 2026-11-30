# ADR 0009 — Colyseus comme transport, autour d'un cœur de salle indépendant

- Statut : Accepté. Confirme la brique « serveur de jeu » de l'ADR 0003, avec des conditions. Le porteur du projet peut s'y opposer : aucun code de production n'en dépend encore.
- Date : 2026-11-30
- Preuves : [rapport d'essai, partie 2](../../spikes/2026-11-30-island-room.md#partie-2--transport--colyseus-018-ou-websocket-minimal-question-t3)

## Contexte

La question T3 de l'architecture cible était : Colyseus ou un serveur WebSocket maison ?

L'essai a placé le même cœur de salle (ADR 0004) derrière les deux transports.
- **Intégrité identique** : aucune duplication et perte bornée, y compris lors des crashs.
- **Débit** : la version maison, en JSON, dépasse la cible de 5 Ko/s par joueur (5,8 Ko/s). Colyseus descend à 0,57 Ko/s grâce à son état binaire différentiel.
- **Coût de Colyseus** : environ 5 ms de latence en plus, environ 18 Mo de mémoire de base, et 0,5 Mo de plus par île.
- **Points d'attention de Colyseus** : son méta-paquet tire une dépendance depuis GitHub, et son API pré-1.0 change entre versions mineures.

## Décision

1. Le serveur de jeu utilise **Colyseus 0.18 en paquets modulaires** : `@colyseus/core`, `@colyseus/ws-transport`, `@colyseus/schema` et `@colyseus/sdk` côté client. Le méta-paquet `colyseus` est **interdit**, car il tire uWebSockets.js depuis un dépôt Git.
2. **Le cœur reste indépendant du transport** : règles, baux, sauvegardes, idempotence. Il ne doit importer aucun module Colyseus, et ses tests s'exécutent sans lui. La salle Colyseus n'est qu'un adaptateur (messages → actions, état → schéma).
3. **Positions et état visible** passent par le schéma (patchs binaires) ; les **actions** passent par des messages avec réponse et identifiant de requête.
4. **Hygiène des dépendances** :
   - versions figées par le lockfile ;
   - scripts de compilation natifs refusés par défaut (`allowBuilds`), sauf revue ;
   - montée de version de Colyseus traitée comme un changement d'API, avec relecture des notes de version et relance des tests de charge.

## Conséquences

- **Mise en œuvre (lot 2.4)** : Colyseus tourne dans le même processus que l'API, mais **sur son propre port**. Partager le serveur HTTP de l'API laisserait Colyseus répondre à toutes les routes et ajouter des en-têtes CORS permissifs aux réponses de l'API, qui utilise des cookies de session. Un proxy réunit les deux sous une seule origine : `/api` vers l'API, `/game` vers le serveur de jeu, préfixe retiré. Le proxy de Vite le fait en développement, le proxy inverse en production.

- Le budget de bande passante (≤ 5 Ko/s par joueur) est tenu dès le départ. Il faudra le revérifier quand l'état visible s'enrichira (plantes, objets, animaux).
- La reconnexion (`allowReconnection`, jetons du SDK) et le passage à plusieurs processus (présence partagée) seront exploités en phase 2. Le bail en base reste la garantie de sécurité : un matchmaking défaillant ne peut pas créer deux écrivains.
- Le cœur garde un second adaptateur minimal (WebSocket) dans ses tests de charge, pour garantir qu'un changement de transport reste possible.

## Alternatives écartées

- **WebSocket maison** : plus léger (latence, mémoire, une seule dépendance). En revanche, l'état binaire différentiel, le matchmaking, les jetons de reconnexion, le SDK client et la présence multi-processus seraient à écrire et à maintenir nous-mêmes. Il reste un repli possible grâce au cœur indépendant.
- **Méta-paquet `colyseus` avec uWebSockets.js** : refusé pour raison de chaîne d'approvisionnement (dépendance hors registre).
