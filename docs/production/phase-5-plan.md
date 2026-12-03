# Phase 5 — Progression : audit et découpage

> **Phase 4 validée et décisions prises le 2026-12-03 (D-22)** : les métiers sont Agriculture, Cueillette, Minage, Artisanat et Pêche, avec des recettes à chaque niveau et un bonus tous les 5 niveaux (lot 5.3) ; le Combat n'est pas retenu (CLAUDE.md §3). **Lots 5.1 à 5.9 faits** ([validation](phase-5-validation.md)) ; restent la mesure des performances et les validations humaines (la récompense de page complète attend 5.4 et 5.8b). Préparé le 2026-12-03, à la demande du porteur du projet. Implémentation commencée après la validation de la phase 4 (mesure des performances sur un poste au repos, validation en jeu : voir [la validation de la phase 4](phase-4-validation.md)). Ce document distingue ce qui a été **constaté** dans le code et les assets de ce qui est **proposé**. Les décisions de la section 5 attendent le porteur du projet.

## 1. Périmètre (roadmap)

Métiers et compétences (complémentaires, sans bloquer le jeu en solo), recettes, collections, quêtes légères, succès, **cosmétiques gratuits** et personnage en couches (« paper doll »), début de la vie du monde (cycle jour/nuit).

Acceptation de la roadmap :
- une progression non linéaire, avec plusieurs chemins d'objectifs ;
- un joueur solo peut tout débloquer ;
- des cosmétiques gratuits de qualité dans chaque famille.

Hors périmètre : saisons et météo (G2), PNJ (phase 8), monnaie et ventes (phase 6), boutique et droits payants (phase commerciale).

## 2. Ce qui existe (constaté le 2026-12-03)

| Domaine | Constat |
|---|---|
| Document du personnage | Version 2 : l'inventaire (`slots`) et les requêtes récentes (`recent`), rien d'autre (`packages/shared/src/inventory.ts`). Aucune compétence, recette connue, collection, quête ni succès |
| Base de données | `characters.appearance` (jsonb) existe, vide. Le [modèle de données](../architecture/data-model.md) prévoit compétences, déblocages et quêtes dans l'état du personnage, et des droits cosmétiques séparés de l'inventaire (§2.5) : rien n'est créé |
| Recettes | 27 recettes et 50 objets, tous connus dès le départ, à l'établi (`packages/content/data/recipes.json`). Aucune condition de déblocage |
| Temps | La croissance, la repousse et les fruits suivent l'heure du serveur. Aucune horloge de jeu, aucun cycle jour/nuit (aucun code) |
| Personnage | Un sprite Premium d'un seul tenant : un petit chat, 6 animations × 4 directions × 8 images de 48 px. **Aucune couche** de vêtements, coiffure ou accessoire ([inventaire des assets §5.2 et §7](../assets/asset-inventory.md)) |
| Interface | Panneaux 9-slice du pack, interface de dialogue (`UI Sprites/Dialouge UI`), cadres d'horloge et de météo (`emojis/emoji style ui`), environ 390 émojis et des bulles en 6 couleurs. La boîte aux lettres du pack est un objet posable (lot 4.5) |
| Événements de jeu | Le serveur connaît déjà chaque action réussie (récolte, abattage, fabrication, pose, extension), avec un identifiant de requête idempotent : c'est la source naturelle de la progression |
| PNJ, quêtes, succès, collections | Rien, ni code ni assets de PNJ |

## 3. Analyse et risques

1. **Le personnage en couches est le plus gros risque artistique.** Le pack n'a aucune couche : chaque accessoire doit suivre les 192 images du chat. Proposition :
   - **accessoires ancrés** (chapeaux, lunettes, foulards), posés par une table de décalages par image ;
   - **teintes du pelage** par échange de palette, sur les couleurs du pack.

   Les vêtements dessinés image par image sont reportés. Il faut un prototype artistique **avant** de coder le système (H-05).
2. **Progresser ne doit pas se résumer à des chiffres** (CLAUDE.md §6). Les niveaux débloquent des recettes, des interactions et des cosmétiques, plutôt que des bonus de rendement. Aucune action de base ne disparaît derrière un niveau : un nouveau venu fait tout ce qu'il fait aujourd'hui.
3. **Coopération** : la progression est personnelle (modèle de données §5). Récolter sur l'île d'un autre fait progresser le récolteur, pas le propriétaire. Une action ne donne jamais deux fois de l'expérience : elle passe par l'identifiant idempotent de la requête.
4. **Compatibilité des sauvegardes** : le document du personnage passe en version 3 par une migration pure. Les personnages existants gardent toutes les recettes qu'ils pouvaient déjà fabriquer (aucune régression), et leurs actions passées ne sont pas reconstituées.
5. **Pas d'obligation de connexion** : aucune quête à durée limitée et aucun objectif quotidien. La nuit reste lisible et ne bloque rien.
6. **Performances** : la teinte du cycle jour/nuit se calcule dans la cible basse résolution, en une passe. Elle sera mesurée contre les 18 budgets.
7. **Contenu piloté par les données** : compétences, collections, quêtes et succès vivent dans `packages/content/data`, avec des identifiants stables, validés au build comme le reste.

## 4. Découpage proposé

Les lots sont dans l'ordre des dépendances. Toutes les valeurs (expérience, seuils, récompenses) seront des hypothèses à régler en *playtest*.

| Lot | Contenu | Critères d'acceptation |
|---|---|---|
| 5.1 Fondations de la progression | Document du personnage v3 (compétences, déblocages, découvertes, quêtes, succès), migration pure ; schémas de contenu ; **événements de progression** émis par le serveur pour chaque action réussie ; aucune donnée déclarée par le client | Migration v2 → v3 testée ; une action renvoyée après une coupure ne compte qu'une fois ; contenu invalide refusé au build |
| 5.2 Carnet de collections | Première découverte de chaque objet, culture et ressource ; carnet en pages, silhouettes pour ce qui reste à trouver ; une page complète donne une récompense (recette ou cosmétique) | Découverte enregistrée une fois, même à deux joueurs ; carnet utilisable au clavier ; captures |
| 5.3 Métiers | Agriculture, Cueillette, Minage, Artisanat et Pêche (D-22). Expérience gagnée par les actions ; chaque niveau débloque des recettes ; tous les 5 niveaux, un bonus gagné en jouant (une chance de produit en plus), tiré par le serveur | Un joueur solo atteint chaque niveau (simulation automatique) ; aucune action de base n'est retirée ; retour visuel et sonore à chaque niveau |
| 5.4 Recettes à débloquer | Conditions de déblocage dans `recipes.json` (niveau, page de collection, quête) ; livre de recettes avec les recettes verrouillées et un indice | Personnages existants sans régression ; refus côté serveur d'une recette non débloquée |
| 5.5 Quêtes par la boîte aux lettres | Lettres qui proposent des objectifs (récolter, fabriquer, poser, agrandir), en chaînes courtes qui guident les premières sessions (CLAUDE.md §6) ; journal ; facultatives, sans délai | Plusieurs chaînes indépendantes (progression non linéaire) ; récompense donnée une seule fois ; journal lisible |
| 5.6 Succès et titres | Succès dérivés des mêmes événements ; titres et badges gratuits | Aucun succès qui demande de payer ou de revenir à heure fixe |
| 5.7 Horloge commune et cycle jour/nuit | Horloge dérivée de l'heure UTC, la même pour tous (G1) ; teinte du monde, lampes et bougies allumées la nuit ; horloge dans le HUD (cadres du pack) | Budgets de performance tenus ; texte et interactions lisibles la nuit ; option « réduire les effets » respectée |
| 5.8a Prototype du personnage en couches | 2 ou 3 accessoires ancrés et 3 teintes de pelage, sur les 192 images, vus en jeu et dans le visualiseur | Validation artistique du porteur du projet **avant** 5.8b |
| 5.8b Garde-robe et cosmétiques gratuits | Apparence portée par le compte (`characters.appearance`), vue par tous les joueurs ; garde-robe ; cosmétiques gagnés en 5.2, 5.3, 5.5 et 5.6, attribués **par le serveur** seulement | Au moins un cosmétique gratuit par famille ; aucun effet sur les collisions ni les rendements ; synchronisé à 8 joueurs |
| 5.9 Validation de la phase | Simulation de joueurs synthétiques (plusieurs chemins, solo complet), *playtest*, mesures | Critères de la roadmap ; budgets tenus |

**Parallélisme** : le prototype 5.8a peut avancer dès 5.1, pour réduire le risque artistique tôt.

## 5. Décisions attendues du porteur du projet

| # | Question | Recommandation |
|---|---|---|
| P5-1 | Quels métiers ? | **Agriculture** (cultures), **Cueillette et coupe** (bois, pierre, fleurs, fruits), **Artisanat** (établi, transformations), **Aménagement** (poser, décorer, agrandir). Commerçant et éleveur viendront avec les phases 6 et 7 |
| P5-2 | Ce qu'un niveau apporte | Recettes, interactions et cosmétiques ; aucun bonus de rendement ni de vitesse en phase 5 |
| P5-3 | D'où viennent les quêtes, sans PNJ ? | Des lettres dans la boîte aux lettres du pack ; les PNJ viendront en phase 8 |
| P5-4 | Durée d'un jour de jeu (G1) | 36 minutes réelles (24 de jour, 12 de nuit), à régler en *playtest* |
| P5-5 | Ampleur du personnage en couches | Accessoires ancrés et teintes du pelage en phase 5 ; prototypes dessinés par le projet sur la palette du pack ; un pixel artist pour les cosmétiques à vendre plus tard |
| P5-6 | Saisons et météo | Hors phase 5 (après la phase 6), pour garder le périmètre maîtrisé |

## 6. Ce qui reste avant de commencer

1. La mesure des performances de la phase 4 sur un poste au repos.
2. La validation en jeu de la phase 4 par le porteur du projet.
3. Les réponses à P5-1 à P5-6.
