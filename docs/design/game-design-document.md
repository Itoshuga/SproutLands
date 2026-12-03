# Game Design Document — v0.1

> Statut : **ébauche de préproduction** (2026-11-30). La vision, les piliers et les règles de monétisation font foi dans [CLAUDE.md](../../CLAUDE.md) ; ce document ne les répète pas. Il les traduit en règles de jeu concrètes, en périmètre et en questions à trancher. Les valeurs chiffrées sont des hypothèses à valider en *playtest*.
> Nom du jeu : à définir (nom de travail : **Sprout Lands** est le nom du pack graphique et **ne doit pas** devenir le nom du jeu).

## 1. Promesse en une phrase

*Une petite île à toi, au milieu de l'océan, qui grandit au rythme de tes cultures, de tes créations et des amis que tu y invites, sans jamais te punir de t'être absenté.*

## 2. Boucle de jeu

```
Récolter / cultiver ──► Transformer / fabriquer ──► Utiliser · placer · (plus tard) vendre
        ▲                                                         │
        │                                                         ▼
 Nouvelles possibilités ◄── Débloquer (recettes, modules, métiers) ◄── Investir dans l'île
```

| Échelle | Ce que fait le joueur | Ce qui le motive |
|---|---|---|
| Minute | Labourer, semer, arroser, couper, casser, ramasser | Retour tactile immédiat (rebond, particules, son, objet qui vole vers l'inventaire) |
| Session (15–45 min) | Récolter une parcelle, fabriquer un objet, aménager un coin de l'île | Objectif concret visible sur l'île |
| Semaine | Débloquer un module d'extension, compléter une collection, aménager avec des amis | Île qui change de forme, projets communs |
| Long terme | Spécialisations, collections rares, île signature, vie sociale | Expression personnelle et attachement, pas l'accumulation de monnaie |

## 3. Règles de design proposées

| # | Règle | Justification |
|---|---|---|
| D1 | **Aucune perte due à l'absence** : une culture non arrosée met sa croissance en pause ; rien ne pourrit ni ne meurt du fait d'une déconnexion | CLAUDE.md §4 et §10 |
| D2 | **Pas de jauge d'énergie limitant les actions** dans le *slice*. Si une endurance est introduite plus tard, elle ne bloque jamais la progression et ne se vend jamais. | Éviter les retards artificiels (§6–7) ; la jauge circulaire du pack servira plutôt à afficher une progression (fabrication, croissance) |
| D3 | **Les actions anticipent immédiatement** : élan de l'outil sans attendre le serveur ; le résultat (impact, butin) arrive à la confirmation | *Game feel* et autorité serveur |
| D4 | **Les refus sont lisibles et doux** : tuile invalide surlignée, petite secousse et son discret, jamais de pénalité | Erreurs perceptibles (§9) |
| D5 | **Tout résultat visuel correspond à un état réel** : pas d'animation de récolte sans objet obtenu | Cohérence entre clients (§9) |
| D6 | **Coopération sans confiscation** : sur l'île d'un autre, un membre récolte pour lui-même s'il en a la permission ; le propriétaire règle les permissions | À valider (question G4) |
| D7 | **Les durées sont des données** (contenu versionné), avec des valeurs courtes en environnement de test | Équilibrage sans toucher au moteur |
| D8 | **Ce qu'un outil abat tombe au sol** (lots 4.9 et 4.10) : tout arbre abattu tombe, son bois roule le long du tronc, les pierres jaillissent du rocher, puis tout vole vers qui s'approche. Le premier coup de hache sur un pommier ou un poirier fait tomber ses fruits, qui repoussent plus tard, même s'il est abattu entre-temps. Ce qu'on cueille à la main va droit au sac. Un sac plein n'empêche jamais d'abattre, et rien ne disparaît du sol | Un geste plus tactile et lisible (on voit ce qu'on a gagné) ; aucune perte (§4) ; coopération : qui a abattu est servi d'abord, puis le bois profite à qui passe (H-24) |

## 4. Profils de joueurs et premiers points d'ancrage

| Profil | Ce que le *slice* lui offre | Prolongement prévu |
|---|---|---|
| Agriculteur | Plusieurs cultures, parcelles, arrosage | Métiers, cultures rares, saisons |
| Artisan | Établi, premières recettes | Machines, chaînes de transformation |
| Décorateur | Placement d'objets, chemins, clôtures | Catalogue de décoration, thèmes |
| Collectionneur | Fleurs et champignons à ramasser | Collections (plantes, poissons, objets) |
| Joueur social | Invitation d'amis, travail à plusieurs | Visites, hub, événements |
| Commerçant | — | Ventes aux PNJ (phase 6), marché (après validation) |

## 5. Vertical slice (phase 3) — périmètre

### 5.1 Dans le périmètre

| Domaine | Contenu | Assets (voir l'inventaire) |
|---|---|---|
| Île | Module de départ 10 × 10 composé à la main : plage de sable, herbe claire et foncée, quelques arbres, rochers, fleurs, champignons ; zone d'arrivée sûre ; **emplacement du futur bateau** avec une barque décorative | `New tiles` (Soil, Grass, Darker_Grass), eau, `Trees, stumps and bushes`, `Mushrooms, Flowers, Stones`, `Boats` |
| Personnage | Personnage Premium : attente, marche, course, labour, coupe, arrosage, minage (à exporter) | `Premium Charakter Spritesheet`, source Aseprite |
| Outils | Houe, arrosoir, hache, pioche, mains | `Tools.png`, objets |
| Cultures | 4 cultures de la génération v1 (licence Premium) : **carotte, chou-fleur, blé, citrouille** (contenu 0.1.0) ; croissance en temps réel, de quelques minutes à quelques heures (valeurs de départ : 2 à 10 min) | `Farming Plants`, `Farming Plants items` |
| Ressources | Bois (arbres, chute et repousse), pierre (rochers), cueillette (fleurs, champignons) | Arbres et chute, rochers |
| Artisanat | Établi et 5 recettes (planches, clôture, chemin, coffre, panneau : à confirmer selon les sprites) | `work station`, `Chest`, `Fences`, `Paths`, `signs` |
| Inventaire | Inventaire personnel (24 emplacements proposés), barre d'outils (8), un coffre placé | UI Pack (cases, barre) |
| Construction légère | Placer et retirer coffre, clôtures, chemins et panneaux avec aperçu valide/invalide | Sélecteurs de case du UI Pack |
| Multijoueur | Jusqu'à 8 joueurs sur une île, code d'invitation révocable, rôles propriétaire/membre/visiteur | — |
| Persistance | Sauvegarde automatique, reconnexion, déchargement et réveil de l'île | — |
| *Game feel* | Secousse des arbres, rebond des récoltes, particules, aimantation des objets ramassés, sons sur chaque action, transitions d'interface | Sons à produire (lacune) |
| Interface | Écran titre, chargement, HUD, inventaire, établi, paramètres (audio séparé, touches, taille d'interface, réduction des effets), confirmation | UI Pack ; police à étendre |

### 5.2 Hors périmètre (volontairement)

Économie et PNJ, animaux, pêche, extensions d'île (phase 4, avec l'interface d'extension seulement esquissée), quêtes, compétences, saisons, météo, cycle jour/nuit, hub, boutique et tout paiement.

### 5.3 Critères d'acceptation du *slice*

1. Un nouveau joueur, sans aide extérieure, en moins de 15 minutes : arrive sur l'île, laboure, sème, arrose, voit pousser, récolte, coupe un arbre, fabrique un coffre, le place et y range des objets.
2. Un ami invité par code rejoint l'île, aide à récolter ; les permissions de visiteur l'empêchent de modifier l'île.
3. Après déconnexion, fermeture de l'onglet, redémarrage du serveur ou réveil d'une île froide, tout est retrouvé à l'identique. Les cultures ont progressé selon l'heure serveur, sans perte.
4. Les tests automatisés de récolte concurrente, de réémission de requêtes et de crash pendant un checkpoint ne montrent **aucune duplication**.
5. 60 images par seconde sur la configuration de référence, avec 8 joueurs sur l'île.
6. Chaque action produit un retour visuel **et** sonore ; aucun placeholder visible ; tous les textes s'affichent correctement en français, accents compris.
7. Une session de *playtest* avec au moins 5 personnes extérieures, compte rendu à l'appui, juge la boucle agréable à répéter.

## 6. Systèmes ultérieurs (rappel du séquençage)

Phase 4 : construction et extensions par modules. Phase 5 : métiers, compétences, collections, quêtes, cosmétiques gratuits. Phase 6 : monnaie, ventes aux PNJ, journal économique. Phase 7 : élevage (poules, vaches : assets présents), pêche (assets Early Access, licence à confirmer), machines. Phase 8 : bateau, hub, visites. Détails : [roadmap](../production/roadmap.md).

## 7. Questions de design ouvertes

| # | Question | Recommandation provisoire |
|---|---|---|
| G1 | Durée d'un jour de jeu et existence d'un calendrier commun | Horloge globale dérivée de l'heure UTC (identique pour tous). Jour de jeu de 24 à 48 min réelles. À tester en phase 5 avec le cycle jour/nuit. |
| G2 | Durée d'une saison | En temps réel, de l'ordre d'une à deux semaines, **sans** culture perdue au changement de saison |
| G3 | Durée de l'arrosage | Un arrosage couvre une longue période (ex. 12 h réelles) pour ne pas imposer de connexion quotidienne |
| G4 | Récolte d'une culture plantée par un autre membre | Le récolteur reçoit le produit ; le planteur reçoit un retour social (notification) ; option propriétaire « récolte réservée au planteur » |
| G5 | Monnaie personnelle ou trésorerie d'île commune | Monnaie personnelle, plus une caisse commune facultative et traçable pour financer les extensions |
| G6 | Personnage : sprite unique ou création de personnage dès le *slice* | Sprite unique pour le *slice*. Système « paper doll » conçu en phase 5, avant les cosmétiques (lacune d'assets majeure). |
| G7 | Collisions des tuiles de rivage (liseré dessiné à l'intérieur de la tuile) | Rivage praticable mais non constructible ; à valider visuellement |
| G8 | Repousse des arbres et rochers | Repousse lente sur emplacements fixes, plus plantation de jeunes arbres par le joueur |
