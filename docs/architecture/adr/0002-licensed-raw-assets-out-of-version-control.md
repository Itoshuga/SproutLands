# ADR 0002 — Garder les packs d'assets sous licence hors du contrôle de version

- Statut : Accepté
- Date : 2026-11-30
- Mise à jour du 2026-11-30 : le porteur du projet confirme que le dépôt GitHub est **public**. La décision devient définitive ; la réévaluation prévue pour un dépôt privé (dernier point des conséquences) est sans objet.

## Contexte

- Les licences Sprout Lands (Asset Pack et UI Pack) interdisent la revente et la **redistribution, même après modification**.
- Le dépôt local a un remote GitHub dont la visibilité (public ou privé) n'est pas confirmée.
- Le dossier `assets/` (22 Mo) contient les packs bruts, des sources Aseprite et des contenus dont la licence n'est pas formalisée (Early Access, audio).
- Un fichier entré dans l'historique Git y reste, même après suppression. En retirer un asset déjà poussé exigerait de réécrire l'historique, sans garantie que des copies n'existent pas ailleurs.

## Décision

1. `assets/` est ignoré par Git (`.gitignore`). Les packs bruts n'entrent **jamais** dans l'historique.
2. Le dépôt versionne uniquement des **métadonnées** sur ces packs : catalogue, manifeste avec empreintes SHA-256, inventaire analysé. Cela permet de détecter toute dérive entre les copies locales.
3. Chaque poste de développement restaure les packs à partir des archives achetées (procédure dans le README). Une copie de référence des archives d'origine est conservée dans un **stockage privé sauvegardé**, hors de Git.
4. Les sorties du futur pipeline (atlas construits) sont des artefacts de build : elles ne sont pas versionnées dans un dépôt public.

## Conséquences

- Un clone du dépôt ne suffit pas pour construire le jeu : il faut aussi les archives. La CI publique ne peut exécuter que les jobs qui n'en ont pas besoin (tests, lint, logique). Les builds complets s'exécutent dans un environnement privé disposant des archives.
- Les assets originaux du projet, dont nous détenons les droits, pourront être versionnés normalement, par exemple dans `art/`, éventuellement avec Git LFS.
- Si le dépôt est confirmé **privé** et réservé à des personnes autorisées, on pourra réévaluer le stockage des packs : Git LFS privé, ou dépôt d'assets séparé. Cette réévaluation passera par un nouvel ADR.

## Alternatives écartées

- **Versionner les packs dans le dépôt principal** : risque de redistribution irréversible si le dépôt est ou devient public.
- **Git LFS dans le dépôt principal** : ne résout pas la question de la visibilité ; à reconsidérer uniquement pour un dépôt privé.
