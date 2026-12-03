# Phase 6 — Économie interne : audit et découpage

> **Décisions prises le 2026-12-03 (D-24)** : la monnaie s'appelle les **Solins** ; caisse près du ponton, vente immédiate ; un solde par personnage ; recommandations E6-5 à E6-7 acceptées. **Lots 6.1 à 6.6 faits** (H-36 validé le 2026-12-03). Préparé le 2026-12-03, après le lot 5.9 ([validation de la phase 5](phase-5-validation.md)). Ce document distingue ce qui a été **constaté** dans le code et les assets de ce qui est **proposé**.

## 1. Périmètre (roadmap)

Monnaie, ventes aux PNJ, sources et puits documentés, journal en partie double, tableau de bord des flux, équilibrage par données. Les échanges entre joueurs ne viennent **qu'après** les tests d'intégrité et de sécurité.

Acceptation de la roadmap :
- registre toujours équilibré (audit automatique) ;
- simulation économique sur des joueurs synthétiques, sans dérive inflationniste au-delà du seuil fixé.

Hors périmètre : marché entre joueurs et hub (phase 8), monnaie premium et boutique (phase commerciale), PNJ dessinés (aucun asset).

## 2. Ce qui existe (constaté le 2026-12-03)

| Domaine | Constat |
|---|---|
| Monnaie | Aucune : ni solde, ni prix, ni code. Toute valeur circule en objets |
| Registre | Prévu dans le [modèle de données §2.4](../architecture/data-model.md) (`currency_accounts`, `ledger_entries`, `ledger_lines`, comptes système pour sources et puits), **non créé**. Le registre des extensions (lot 4.2, migration 0007) garde son coût en objets et l'identifiant de la demande, en attendant `ledger_entry_id` |
| Puits existants | Recettes (objets consommés), extensions (`extension-cost.json`, H-15), maison (H-20). Tous en objets |
| Sources existantes | Ressources qui repoussent, cultures, lettres (récompenses en objets, une fois), bonus des métiers (5.3) |
| Persistance du personnage | Le sac et la progression vivent dans un document en mémoire de la salle, sauvegardé par points réguliers (`checkpoint`) et à la sortie ; chaque requête porte un identifiant idempotent gardé dans `recent` |
| Journal d'objets | `chest_transfers` (lot 3.6) trace les mouvements des coffres, avec rétention (migration 0006) |
| Assets | Icônes de pièces (`UI Sprites/Icons/special icons/coins.png`), panier et `$` dans `Icons/`. **Aucun PNJ** (inventaire des assets §7). Le ponton du futur bateau existe sur chaque île (`dock`) |
| Simulation | Joueur solo synthétique (lot 5.9, `packages/content/src/solo.ts`) : atteignabilité et rythme, sans notion de temps ni de valeur |
| Outils | `pnpm devtools` (visualiseurs) ; aucun tableau de bord économique |

## 3. Analyse et risques

1. **Le plus grand risque est la duplication entre le sac et la monnaie.** Le sac est sauvegardé par points réguliers ; si une vente créditait l'or tout de suite en base, un crash avant le point suivant rendrait l'objet vendu **et** garderait l'or. Proposition (D-24) : le solde du personnage vit **dans son document**, à côté du sac, et les écritures du registre sont écrites **dans la même transaction que le point de sauvegarde** (une boîte d'envoi). Une vente est alors entièrement faite ou entièrement défaite, et rejouée une seule fois grâce à l'identifiant de la requête (clé d'idempotence de l'écriture). Le serveur contrôle à chaque écriture que la somme des lignes est nulle, et un audit périodique compare soldes et registre.
2. **Pas de PNJ dessiné.** Proposition : une **caisse du marchand** posée sur le ponton (création originale dans le style du pack, ou une caisse du pack si elle existe), où l'on dépose ce qu'on vend, et un **comptoir par courrier** pour acheter. Le bateau de la phase 8 deviendra le passage du marchand. Aucun PNJ inventé avant d'avoir ses sprites.
3. **Vente immédiate ou différée.** Une vente au passage du marchand (le lendemain matin, façon Stardew Valley) donne du rythme, mais ressemble à un rendez-vous. Proposition : **prix et vente immédiats** au dépôt, avec une animation de pièces, sans obligation de connexion.
4. **Arbitrage et inflation.** Une recette dont la sortie se vend plus cher que ses entrées achetées crée de l'or sans fin. Proposition : prix dans le contenu (`economy.json`), et une **validation au build** qui refuse tout achat revendable plus cher, et toute chaîne achat → fabrication → vente bénéficiaire au-delà d'une marge fixée. Le joueur synthétique de 5.9 reçoit une horloge et des prix pour mesurer les flux par heure de jeu.
5. **Équité et monétisation** (CLAUDE.md §7) : l'or ne s'achète jamais, ne se convertit en rien de payant, et ne sert jamais à contourner un temps d'attente vendu ailleurs. Rien de ce qui s'achète au comptoir ne doit être plus efficace que ce qui se fabrique.
6. **Coopération** : un solde par personnage. Une trésorerie d'île (le schéma la permet) poserait des questions de droits (qui dépense ?) : proposée pour plus tard.
7. **Données minimales** : les indicateurs économiques sont agrégés par île et par jour, sans donnée personnelle (CLAUDE.md §7).

## 4. Découpage proposé

Les lots sont dans l'ordre des dépendances. Toutes les valeurs seront des hypothèses à régler en *playtest*.

| Lot | Contenu | Critères d'acceptation |
|---|---|---|
| 6.1 Registre en partie double | Migration : comptes (personnage, système), écritures idempotentes, lignes ; solde dans le document du personnage (champ facultatif `solins` de la version 3 : un document d'avant n'a aucun Solin, sans migration) ; écritures dans la transaction du point de sauvegarde (D-24) ; audit qui compare soldes et registre | Somme nulle refusée sinon ; crash entre la vente et le point : ni or ni objet perdus ou doublés ; renvoi d'une requête appliqué une fois ; audit vert |
| 6.2 Prix dans le contenu | `economy.json` : prix de vente de chaque objet vendable, prix d'achat du comptoir ; validation anti-arbitrage au build ; identifiants stables | Contenu bénéficiaire refusé au build ; tout objet a un prix ou est déclaré invendable |
| 6.3 Caisse du marchand | Objet posé sur le ponton ; on y dépose, la valeur s'affiche avant de confirmer ; pièces qui volent jusqu'au compteur du HUD (icône du pack), sons ; refus lisibles | Vente refusée sans permission ; huit joueurs vendent à la fois sans double crédit ; retour visuel et sonore |
| 6.4 Comptoir par courrier | Catalogue (graines, quelques matériaux et décorations) ; achat livré dans le sac ou, sac plein, refusé ; stock illimité, aucun « offre du jour » | Achat refusé sans assez d'or, sans rien débiter ; aucun objet du comptoir n'est meilleur que son équivalent fabriqué |
| 6.5 Sources et puits | Lettres qui donnent aussi de l'or ; une part du coût des extensions en or (le registre du lot 4.2 reçoit `ledger_entry_id`) ; liste documentée des sources et des puits | Chaque source et chaque puits a son compte système ; document à jour |
| 6.6 Tableau de bord des flux | Dans `pnpm devtools` : création, retrait, masse monétaire, prix, par jour ; indicateurs agrégés, sans donnée personnelle | Chiffres égaux à ceux du registre (test) |
| 6.7 Simulation économique | Le joueur synthétique de 5.9 reçoit une horloge, des prix et des profils (fermier, artisan, décorateur) ; masse monétaire par heure de jeu | Pas de dérive au-delà du seuil fixé (E6-5) |
| 6.8 Validation de la phase | Simulation, test à huit joueurs, *playtest*, mesures | Critères de la roadmap |

## 5. Décisions attendues du porteur du projet

| # | Question | Recommandation |
|---|---|---|
| E6-1 | Nom de la monnaie | « Pièces » pour l'instant (icône du pack), nom définitif avec le nom du jeu |
| E6-2 | Où vendre, sans PNJ ? | Une caisse du marchand sur le ponton ; un comptoir par courrier pour acheter ; le bateau de la phase 8 deviendra le marchand |
| E6-3 | Vente immédiate ou au passage du marchand ? | Immédiate, au prix affiché |
| E6-4 | Trésorerie d'île partagée | Pas en phase 6 : un solde par personnage ; à reprendre avec les rôles en phase 8 |
| E6-5 | Seuil de dérive de la simulation | Masse monétaire d'un joueur synthétique qui ne dépense pas : au plus x2 entre la 10e et la 20e heure de jeu, à régler |
| E6-6 | Échanges entre joueurs | Reportés à la phase 8 (hub), après les tests d'intégrité et de sécurité |
| E6-7 | Architecture du solde (D-24) | Solde dans le document du personnage, registre écrit avec le point de sauvegarde (section 3) |

## 6. Ce qui reste avant de commencer

1. La mesure des performances des phases 4 et 5 sur un poste au repos (Stardew Valley tournait le 2026-12-03).
2. La validation en jeu de la phase 5 par le porteur du projet.
3. Les réponses à E6-1 à E6-7.
