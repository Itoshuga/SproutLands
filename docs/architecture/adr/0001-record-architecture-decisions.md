# ADR 0001 — Consigner les décisions d'architecture

- Statut : Accepté
- Date : 2026-11-30

## Contexte

CLAUDE.md (§21) demande un registre des décisions architecturales. Le projet sera construit sur une longue durée, par étapes, avec des choix qui engagent la persistance des données des joueurs. Sans trace écrite, on perd la justification des choix et on risque de les remettre en cause sans raison, ou de les contourner sans le savoir.

## Décision

Toute décision structurante est consignée dans `docs/architecture/adr/NNNN-titre.md`, au format Contexte / Décision / Conséquences / Alternatives. Cela vaut pour les technologies, les formats de données, les invariants de sécurité ou d'intégrité, les conventions d'assets et le découpage des modules. Une décision acceptée n'est pas modifiée sur le fond : elle est remplacée par un nouvel ADR.

## Conséquences

- Chaque changement d'architecture inclut son ADR dans le même ensemble de commits.
- Les ADR « Proposé » attendent une validation (porteur du projet ou mesure d'un spike) avant toute implémentation qui en dépend.

## Alternatives écartées

- Wiki externe : se désynchronise du code et n'est pas versionné avec lui.
- Commentaires dans le code seuls : trop dispersés pour des décisions transverses.
