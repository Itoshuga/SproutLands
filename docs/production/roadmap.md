# Roadmap de production

> Statut : proposition (2026-11-30), à confronter aux décisions en attente ([registre](decision-log.md)). Les phases suivent CLAUDE.md §22. La qualité, les tests, les licences et le multijoueur s'appliquent **dès la première ligne de code**, et non en fin de phase.
> Chaque phase se termine par une **revue** : démonstration jouable, tests exécutés (commandes et résultats consignés), mise à jour des documents, ADR acceptés.

## 0. Vue d'ensemble et dépendances

```mermaid
flowchart TD
  P0[Phase 0 — Audit et préproduction ✅] --> P1[Phase 1 — Fondations et spikes]
  P1 --> P2[Phase 2 — Monde, personnage, multijoueur natif]
  P2 --> P3[Phase 3 — Vertical slice]
  P3 --> P4[Phase 4 — Construction et extensions]
  P3 --> P5[Phase 5 — Progression]
  P4 --> P6[Phase 6 — Économie interne]
  P5 --> P6
  P6 --> P7[Phase 7 — Élevage, pêche, automatisation]
  P6 --> P8[Phase 8 — Communauté]
  P7 --> P9[Phase 9 — Polish et lancement]
  P8 --> P9
  P9 --> PC[Phase commerciale]
  A[Piste art originale : paper doll, PNJ, eau, particules, glyphes] -.-> P3
  A -.-> P5
  S[Piste audio : identité sonore] -.-> P3
  L[Piste licences : preuves, confirmations écrites] -.-> P3
  L -.-> P9
```

## Phase 0 — Audit et préproduction ✅ (cette livraison)

Livrables : audit technique, inventaire des assets et outil d'audit testé, registre des licences, architecture cible, ADR, modèle de données, GDD v0.1, roadmap, registre des risques et des décisions.

## Phase 1 — Fondations et spikes

**Préalables** : tous levés le 2026-11-30 (décisions D-01 à D-04 du [registre](decision-log.md)).

**Bilan au 2026-11-30 : phase 1 terminée.** Les neuf lots sont livrés, et `pnpm check` passe (126 tests). Les décisions D-05 à D-13 ont été prises en fin de phase. Restent ouverts, sans bloquer la phase 2 :
- validation visuelle des accents composés (D-05), dans la vue « polices » de `pnpm devtools` ;
- réponse de Cup Nooble sur l'audio et les autres questions de licence (D-06, L3 à L6) ;
- choix du service d'envoi des e-mails (D-14) et du nom du jeu (D-09).

Les performances sont validées par des substituts pessimistes, faute de PC bureautique (D-11, ADR 0011).

| Lot | Contenu | Critères d'acceptation | État |
|---|---|---|---|
| 1.1 Socle du dépôt | Workspaces pnpm, TypeScript strict, lint et format, Vitest, CI GitHub Actions (typage, lint, tests), garde contre la publication d'assets, guide de développement | CI verte sur une PR de démonstration ; une commande unique lance les tests | **Fait** : `pnpm check` vert en local et sur un clone vierge sans assets. La première exécution GitHub Actions sera confirmée au prochain push. |
| 1.2 Spike rendu (T1, T2) | Île 10 × 10 en couches avec autotile 47, eau animée, 100 entités animées, zoom entier ; panneau d'inventaire en DOM et en canvas | Rapport chiffré (temps de frame, mémoire, netteté par captures à ×2–×6) ; ADR 0003 et 0005 acceptés ou remplacés | **Fait** ([rapport](../spikes/2026-11-30-rendering-engine.md)) : PixiJS pour le monde (ADR 0007), interface dans le canvas avec une couche sémantique DOM (ADR 0008), ADR 0005 acceptée. Reste la validation sur machine bureautique (D-11). |
| 1.3 Spike salle d'île (T3, T4) | Salle d'île avec bail et époque, checkpoint atomique, 8 bots, crash et reprise | Rapport chiffré (mémoire et CPU par salle, latence, durée de checkpoint) ; scénario « ancien détenteur réveillé » rejeté ; ADR 0004 accepté ou remplacé | **Fait** ([rapport](../spikes/2026-11-30-island-room.md)) : ADR 0004 validée (fencing, atomicité, crash, conservation de bout en bout) ; transport Colyseus en paquets modulaires (ADR 0009). |
| 1.4 Pipeline d'assets v0 | Manifeste source (identifiants stables, régions, pivots, animations, provenance), atlas avec extrusion, traitement audio, contrôles bloquants ; export du minage | Le build échoue pour un asset sans provenance, un pivot manquant ou un glyphe manquant ; les atlas ne contiennent que les sprites référencés | **Fait** ([ADR 0006](../architecture/adr/0006-asset-pipeline-and-atlas-format.md)) : manifeste typé, provenance et licence bloquantes, intégrité SHA-256, régions vides détectées, export Aseprite du minage, atlas déterministe (1024 × 1024 depuis le contenu du lot 1.5), **polices bitmap françaises** (D-05) : les cinq polices du pack sont complétées par des caractères composés (125 caractères chacune au lieu de 81), avec une épreuve dans le visualiseur ; **contrôle des glyphes** bloquant, en CI, pour chaque texte traduit. **traitement audio** (ffmpeg : découpe des bords, mono, crête normalisée et vérifiée après décodage, Opus reproductible ; 18 Mo → 266 Ko). **Fait**, sous deux réserves : validation visuelle des accents par le porteur du projet (D-05) et licence de l'audio (D-06). |
| 1.5 Contenu | Schémas (objets, cultures, recettes, outils), validation, `content_version` | Contenu invalide rejeté au build et au démarrage serveur, avec un message précis | **Fait** ([ADR 0010](../architecture/adr/0010-data-driven-content-format-and-versioning.md)) : schémas Zod, validation croisée, références d'assets vérifiées sans les packs, version verrouillée ; contenu initial du *vertical slice*. |
| 1.6 Persistance | PostgreSQL (Docker Compose), migrations, tables compte, île, baux, sessions | Tests d'intégration sur base réelle ; **une restauration de sauvegarde exécutée et documentée** | **Fait** ([procédures](../operations/backup-and-restore.md)) : migrations versionnées (Kysely), schéma de la phase 1, primitives de l'ADR 0004 en code de production, restauration d'île, **exercice de reprise exécuté** (`pnpm db:drill` : 11 tables identiques après pg_dump/pg_restore). |
| 1.7 Authentification | Solution retenue (T5), session, ticket WebSocket à usage unique | Connexion, déconnexion, ticket expiré refusé, aucun secret dans le bundle client (vérifié) | **Fait côté serveur** (`packages/auth`, D-08) : connexion par lien magique (Better Auth auto-hébergée), session en cookie HttpOnly, déconnexion, ticket de connexion à usage unique (refusé s'il est expiré, rejoué, destiné à une autre île ou demandé sans session), limitation de débit ; tests de bout en bout sur base réelle. Le contrôle du bundle client est en place depuis le lot 2.1 ; les e-mails partent par Brevo (D-14), sous réserve de la configuration du compte (IP autorisées, domaine authentifié). |
| 1.8 Outils internes | Visualiseur de sprites et d'animations alimenté par le manifeste ; routes de développement protégées | Toutes les animations du personnage lisibles avec leur pivot ; outils absents du build joueur (vérifié) | **Fait** : visualiseur `pnpm devtools` (animations aux durées réelles, pivots, tilesets avec masques d'autotile, provenance), servi sur `127.0.0.1` uniquement ; test de fumée qui ouvre les 40 entrées de l'atlas, dont les 28 animations du personnage ; la garde de dépôt interdit aux applications joueur de dépendre des outils. À revérifier sur le bundle réel dès que le client existera. |
| 1.9 Instrumentation | Compteur de temps de frame côté client, métriques des salles côté serveur | Budgets de l'architecture mesurables automatiquement | **Fait** : `@cozy/telemetry` (moniteur de frames, registre de métriques au format Prometheus, budgets comme données) et `pnpm perf` (sondes client, serveur, réseau). 7 budgets sur 9 mesurés et respectés ; les 2 autres attendent le client et les salles de la phase 2 ([référence](../performance/2026-11-30-budget-baseline.md)). |

## Phase 2 — Monde, personnage, multijoueur natif

**Objectifs** (inchangés) :

| Objectif | Critères d'acceptation |
|---|---|
| Île de départ 10 × 10 composée à la main, océan vivant (écume animée, scintillements), rivages corrects | Revue visuelle ; aucun raccord incohérent (outil d'aperçu) |
| Caméra, déplacement fluide, collisions, animations des 4 directions, sélection de case | Ressenti validé en *playtest* interne ; pas de flou ni de scintillement de caméra (captures automatisées) |
| Création de l'île unique, sauvegarde, reconnexion | Une seule île par compte même en cas de double clic ou de requêtes répétées (test) |
| Présence multijoueur : prédiction locale, interpolation des distants, réconciliation | Jouable à 150 ms de latence et 2 % de perte (simulateur réseau) ; triche de vitesse rejetée (test) |
| Déchargement et réveil d'île | Réveil ≤ 1,5 s (p95) ; île vide sans coût processeur (mesure) |
| 8 joueurs | 60 images par seconde avec 8 joueurs sur la configuration de référence |

**Découpage en lots** (2026-11-30), dans l'ordre des dépendances. Le code des essais sert de référence et n'est pas déplacé tel quel.

| Lot | Contenu | Critères d'acceptation | État |
|---|---|---|---|
| 2.1 Applications | `apps/server` (API HTTP avec l'authentification et le ticket, serveur de jeu, santé, configuration, arrêt propre) et `apps/client` (Vite, PixiJS, rendu du monde à la résolution des pixels sources selon l'ADR 0011, interface canvas selon l'ADR 0008, écran de chargement) ; `pnpm dev` | `pnpm dev` lance l'ensemble ; connexion par lien magique de bout en bout dans le navigateur ; aucun secret dans le bundle client (contrôle automatique, en CI) ; le serveur refuse de démarrer si des migrations sont en attente | **Fait** : `apps/server` (configuration validée, refus de démarrer avec des migrations en attente, santé, arrêt propre) et `apps/client` (pixels physiques, monde en basse résolution, kit d'interface canvas doublé d'une couche accessible, menus de connexion) ; `pnpm dev` ; contrôle du bundle en CI ; connexion de bout en bout dans Chromium (`pnpm --filter @cozy/client e2e`). |
| 2.2 Île de départ | Document d'île (modèle de données §3) typé et validé dans `shared`, encodage du terrain, gabarit du module de départ composé à la main (rivages, herbe, arbres, rochers, fleurs, zone d'arrivée, ponton et barque), rendu (autotile, eau animée, écume), outil d'aperçu des raccords | Aucune tuile orpheline ni rivage incohérent (contrôle automatique) ; captures de référence ; revue visuelle du porteur du projet | **Fait**, sous réserve de ta revue visuelle : document d'île typé et validé (`shared`), terrain encodé en champs de bits, règles de raccord, module de départ composé à la main (contenu 0.2.0), rendu dans le client (autotile, objets triés par profondeur, ponton et barque, écume et scintillements originaux), aperçu des modules et de leurs raccords dans le visualiseur, captures de référence locales. |
| 2.3 Création de l'île unique | API de création (personnage et île en une transaction), clé d'idempotence, choix du nom ; écran de création côté client | Une seule île par compte malgré double clic, requêtes répétées et requêtes concurrentes (tests) | **Fait** : création atomique et idempotente (verrou du compte, contraintes d'unicité, journal d'audit), noms normalisés et limités à l'alphabet des polices, API `/api/me` et `/api/island`, écran de création dans le jeu. Tests : dix requêtes simultanées, double clic par HTTP, échec à mi-chemin sans écriture, parcours complet dans Chromium. |
| 2.4 Salle d'île | Salle Colyseus autour d'un cœur indépendant du transport (ADR 0009) : cycle de vie (froide, chargement, active, vidange, sauvegarde), baux et sauvegardes atomiques (ADR 0004), admission par ticket, 8 places, reconnexion, délai de grâce, arrêt propre, métriques | Réveil ≤ 1,5 s (p95) ; île vide déchargée, sans coût processeur (mesure) ; reprise après crash sans duplication (test) | **Fait** : cœur indépendant du transport et salle Colyseus (port dédié, une seule origine via `/game`), admission par ticket avant toute création de salle, 8 places, un seul onglet par personnage, reconnexion pendant 30 s, déchargement 60 s après le départ du dernier joueur, arrêt propre, métriques Prometheus. Mesures et tests : réveil de 8,3 ms au p95 (budget 1,5 s), île vide déchargée avec son bail libéré, salle reprise après un plantage sans aucune écriture tardive. Entrée sur l'île dans le jeu, couverte par le test de bout en bout. |
| 2.5 Déplacement et présence | Simulation de déplacement partagée (pas fixe, vitesse, collisions de tuiles et d'objets), prédiction et réconciliation, interpolation des joueurs distants, validation serveur ; caméra fluide, animations des 4 directions, sélection de case ; entrées abstraites (AZERTY et QWERTY) ; simulateur de conditions réseau | Jouable à 150 ms de latence et 2 % de perte ; triche de vitesse rejetée (test) ; ni flou ni scintillement (captures automatisées) | **Fait** ([ADR 0012](../architecture/adr/0012-shared-movement-prediction-and-interpolation.md)) : simulation partagée en entiers, entrées numérotées et seau à jetons côté serveur, prédiction et réconciliation, interpolation à 100 ms, caméra verrouillée au pixel, marche et course dans les 4 directions, sélection de case (pointeur à portée, sinon case devant), touches physiques avec rappel adapté à la disposition, simulateur `?net=`. Tests : triche de vitesse rejetée (au plus la rafale, puis 20 pas/s, jamais dans la mer), aucune correction à 200 ms simulées, marche de bout en bout à 150 ms et 2 % de perte avec prédiction confirmée exactement, et 0 pixel flou en pleine marche. Ce dernier contrôle a révélé un agrandissement lissé du monde, désormais corrigé. |
| 2.6 Charge et budgets | Sondes de `pnpm perf` sur le vrai client et le vrai serveur (plus sur les essais) : 8 joueurs sur une île, plusieurs îles, téléchargement initial | 60 images par seconde avec 8 joueurs (substituts de D-11) ; les 9 budgets de l'architecture mesurés | **Fait** ([mesure](../performance/2026-12-01-real-client-and-server.md)). Tous les budgets sont respectés après la décision D-15, y compris le 1440p et l'absence d'apparitions sur les bords pendant les déplacements (contrôle image par image). Les sondes portent sur le vrai client et le vrai serveur de jeu, isolé dans son propre processus, avec des bots qui marchent sur 8 îles maximales de 8 joueurs. 9 budgets sur 10 sont respectés. 60 images par seconde à CPU ×4 sur l'île maximale, après la mise en cache du terrain par module et le dessin limité à la vue : le calcul est passé de 15,6 à 2,4 ms par image en médiane. 1,05 Ko/s par joueur, réveil en 47 ms (p95), 0,56 % d'un cœur par île active. En rendu GPU logiciel : 60 images par seconde en 720p, 30 en 1080p (budgets de D-15). |

## Phase 3 — Boucle fondamentale (*vertical slice*)

Périmètre et critères : [GDD §5](../design/game-design-document.md#5-vertical-slice-phase-3--périmètre).
Prérequis : **solution de police française** (extension ou police OFL), **premiers sons originaux ou sous licence vérifiée**, statut de licence des assets utilisés.

Tests obligatoires : récolte concurrente, réémission après coupure, crash pendant un checkpoint, déconnexion du propriétaire, réveil d'île froide, progression hors ligne (horloge simulée), conservation des objets (tests de propriété).

**État des prérequis** (2026-12-01) :
- **Police française** : réglée (polices composées, D-05).
- **Licences** : réglées (D-16 pour les contenus Early Access).
- **Sons** : seuls les 22 bruitages génériques du pack Early Access existent. Ils ne couvrent ni les outils, ni la récolte, ni l'ambiance, ni la musique : la lacune est traitée au lot 3.8.

**Découpage en lots** (2026-12-01), dans l'ordre des dépendances :
- Chaque lot laisse le jeu jouable et ses tests verts.
- Les règles de jeu restent dans le cœur de salle, indépendant du transport (ADR 0009) ; les valeurs d'équilibrage, dans le contenu.

| Lot | Contenu | Critères d'acceptation | État |
|---|---|---|---|
| 3.1 Actions et inventaire côté serveur | Document d'île en version 2, avec des migrations pures (modèle de données §8) et une bibliothèque de documents de référence. Inventaire par emplacements (8 de barre d'outils, 24 de sac), avec un kit de départ. Protocole des actions : demande numérotée, validation serveur (portée d'après la position serveur, outil, cible, cadence), résultat explicite, rejouée sans effet en cas de réémission. Première action de bout en bout : la cueillette | Aucune duplication ni perte d'objet (tests de propriété) ; une demande réémise après coupure n'est appliquée qu'une fois ; deux joueurs ne cueillent pas la même fleur ; documents v1 migrés à l'identique (bibliothèque de référence) | **Fait** : document d'île en version 2 (état des ressources), migrations pures et bibliothèque de référence, document du personnage (32 emplacements, demandes récentes) avec le kit de départ, contenu 0.3.0 (cueillette des fleurs, champignons et cailloux), action « utiliser » validée par le serveur et prédite par le client, repousse à l'heure du serveur. Tests : conservation sur 20 000 opérations d'inventaire et sur 400 actions de deux joueurs, une ressource pour un seul joueur, demande réémise appliquée une fois même après réouverture de l'île, migration d'une île v1 avec instantané. Test de bout en bout : caillou ramassé une fois à 150 ms de latence. |
| 3.2 Barre d'outils et inventaire | Barre de 8 emplacements (touches 1 à 8, molette), sac de 24 emplacements (déplacer, échanger, scinder), icônes et quantités, infobulles, sons d'interface, couche sémantique accessible | Tout se fait au clavier comme à la souris ; l'état affiché est toujours celui du serveur ; 60 images par seconde inchangées | **Fait** : barre de 8 cases (touches 1 à 8, molette, clic, nom de l'objet tenu affiché un instant), sac de 32 cases (glisser-déposer, partage d'une pile, chemin clavier complet), déplacements prédits par le client et idempotents côté serveur, avec une cadence bornée. Premiers sons, en attendant le lot 3.8 : cueillette, sélection, sac, refus. Corrigé en route : la couche sémantique faisait défiler la page d'un pixel quand Tab donnait le focus à l'un de ses boutons. Tests : déplacements une seule fois, partage, refus, cadence ; test de bout en bout de la barre et du sac au clavier, sans perte ni duplication. |
| 3.3 Bois, pierre et cueillette | Coupe des arbres (coups, secousse, chute, souche, repousse à l'heure du serveur), minage des rochers (pioche), cueillette ; objets ramassés aimantés vers le joueur ; animations d'outil, particules et sons | Une ressource n'est obtenue qu'une fois (récolte concurrente) ; la repousse suit l'heure du serveur, y compris île déchargée | **Fait** : arbres abattus en plusieurs coups de hache, avec une souche qui bloque le passage jusqu'à la repousse ; rochers minés à la pioche (icône composée : le pack n'en a pas) ; cueillette. Retours : secousse, feuilles et éclats, bûches et pierres aimantées vers le joueur, animations d'outil réglées sur la cadence de l'outil et visibles par les autres joueurs, coups des autres joueurs ressentis à leur arrivée. Tests : coups et bon outil, souche bloquante puis repousse ; test de bout en bout de l'abattage du chêne. |
| 3.4 Cultures | Labour (terre labourée en autotile), semis, arrosage, croissance à l'heure du serveur, pause sans mort quand la terre est sèche, récolte avec rebond | Progression hors ligne exacte (horloge simulée) ; aucune perte imposée par une absence ; raccords de terre labourée corrects | **Fait** : document d'île en version 3 (terre labourée et cultures, migration et documents de référence). La croissance est comptée à l'heure du serveur, en pause quand la terre est sèche, jamais de mort. Labour à la houe, semis, arrosage pour 12 h (H-08) et récolte à la main, prédits par le client. La terre labourée est assemblée selon les voisins de chaque case et assombrie quand elle est humide. Retours : mottes, gouttes, plants qui sautillent en grandissant, scintillement à maturité, récolte aimantée vers le joueur, travail des autres joueurs ressenti. Tests : cycle complet sur une île déchargée pendant la croissance, récolte concurrente, conservation sur 800 actions, champ et sa version à travers la vraie salle, choix des tuiles de terre ; test de bout en bout du labour, du semis et de l'arrosage ; cycle complet jusqu'à la récolte vérifié une fois dans le vrai client (carottes mûres en 2 min). Performances : 14 budgets sur 14 sur une île maximale portant 1 500 cultures ; la terre labourée est dessinée une fois par module après un dépassement mesuré ([mesure](../performance/2026-12-01-farmed-island.md)). |
| 3.5 Artisanat | Établi sur l'île de départ, 5 recettes (planches, clôture, chemin, coffre, panneau), fabrication atomique (entrées consommées et sorties créées ensemble), interface d'établi | Aucune fabrication partielle ni double (crash et réémission) | **Fait** : document d'île en version 4 (objets placés). L'établi est posé par le module de départ ; une île plus ancienne le reçoit à son réveil, à sa place ou à la plus proche libre, sous un identifiant stable. 6 recettes (H-11) : planches, bâtons, clôture, pas japonais, coffre, panneau. La fabrication est atomique, ou rien ne change ; elle est prédite par le client et enregistrée avec l'inventaire dans la même sauvegarde. Interface d'établi : recettes, matériaux et quantités possédées (« 1/3 »), bouton, clavier (Tab, Entrée, Échap), messages de refus dans le panneau. Tests : fabrication à travers un crash puis une réémission, conservation sur 800 actions et fabrications aléatoires, salle placée sur une île ancienne ; test de bout en bout de planches fabriquées à l'établi. Le simulateur de réseau livrait parfois les paquets dans le désordre : corrigé, ce qui supprime l'échec intermittent du test de bout en bout. |
| 3.6 Placement et coffres | Mode construction avec aperçu valide ou invalide, placement et retrait (coffre, clôtures, chemins, panneaux), coffre de l'île avec transferts tracés | Transferts sans duplication (tests concurrents) ; collisions et raccords cohérents après placement | **Fait** : objets posés avec l'action « utiliser » et un aperçu sur la case choisie : clôtures jointes à leurs voisines, chemins pavés (sol de pierre du pack, en *blob*), panneaux, coffres. Un objet est repris avec son outil (hache pour le bois, pioche pour la pierre), un coffre seulement vide. Rien n'est posé sur un personnage, une ressource, la terre labourée, l'arrivée ou le ponton. Le coffre est partagé par l'île : on y passe une pile d'un clic, ou la moitié au clic droit, et au clavier. Son couvercle se lève pour tous. Un déplacement est appliqué une fois et entier, même quand deux joueurs prennent la même pile. Chaque dépôt et chaque retrait sont tracés (table `chest_transfers`) dans la même transaction que l'île et les sacs. Tests : placement simultané, reprise, coffre partagé, journal atomique, réémission après rechargement, salle ; test de bout en bout d'un chemin posé puis repris ; coffre vérifié une fois dans le vrai client. Mesures avec 600 objets à refaire sur une machine au repos (voir le [registre des risques](risk-register.md), R23) ; le glisser-déposer entre coffre et sac est reporté au lot 3.8. |
| 3.7 Invitations et permissions | Codes d'invitation révocables (jamais stockés en clair), rôles propriétaire, membre et visiteur, permissions fines (construire, récolter, coffres, inviter, gérer), règle d'admission de la salle | Un visiteur ne peut rien modifier (tests) ; révocation immédiate ; 8 joueurs au plus | **Fait** : membres et codes d'invitation en base (`island_members`, `island_invites`). Un code n'est jamais stocké en clair (SHA-256), dure 7 jours et se révoque. Rôles propriétaire, membre et visiteur, avec un masque de permissions (construire, récolter, coffres, inviter, gérer). Les membres sont admis dans la salle et obtiennent des tickets. Chaque action qui change l'île est vérifiée par le serveur, et le client dit « non » sans rien envoyer. Un changement de membre est appliqué à chaud (notification PostgreSQL) : un membre retiré est renvoyé à l'accueil, prévenu. Écrans : îles à visiter et rejoindre avec un code (accueil) ; « Accès » en jeu, avec les codes, la révocation, les membres et leur rôle. Les textes des menus sont lisibles par les technologies d'assistance. Tests : base (hachage, usages, expiration, révocation, notification), API (permissions, limite d'essais), salle (rôle, changement à chaud, visiteur refusé, renvoi) ; test de bout en bout d'un ami invité comme visiteur, qui ne change rien et est renvoyé quand on le retire. |
| 3.8 Interface, réglages et son | Écran titre, chargement, paramètres (volumes séparés, touches, taille d'interface, réduction des effets), confirmations ; sons de chaque action, ambiance ; reprise de connexion alignée sur celle du SDK Colyseus | Chaque action a un retour visuel **et** sonore ; aucun texte coupé ou illisible ; réglages conservés | À faire |
| 3.9 Validation du *slice* | Tests de robustesse restants (crash pendant un checkpoint, déconnexion du propriétaire, île froide), mesures avec cultures et objets, protocole de *playtest* | Critères du GDD §5.3 ; *playtest* de 5 personnes extérieures (organisé par le porteur du projet) | À faire |

## Phase 4 — Construction et extensions

Placement, déplacement et retrait avec aperçu ; maison modulaire (tileset bois) ; décoration ; **modules d'extension** (interface, coût, conditions, gabarits faits main) ; permissions collectives.
Acceptation : raccords testés automatiquement pour chaque gabarit et chaque côté ; 8 joueurs construisant simultanément sans conflit ni perte ; extension refusée hors règles (test) ; sauvegarde et restauration d'une île étendue.

## Phase 5 — Progression

Métiers et compétences (complémentaires, sans bloquer le jeu en solo), recettes, collections, quêtes légères, succès, **cosmétiques gratuits** et système « paper doll » ; début de la vie du monde (cycle jour/nuit).
Acceptation : progression non linéaire vérifiée (plusieurs chemins d'objectifs) ; un joueur solo peut tout débloquer ; cosmétiques gratuits de qualité dans chaque famille.

## Phase 6 — Économie interne

Monnaie, ventes aux PNJ, sources et puits documentés, journal en partie double, tableau de bord des flux, équilibrage par données. Les échanges entre joueurs ne viennent **qu'après** les tests d'intégrité et de sécurité.
Acceptation : registre toujours équilibré (audit automatique) ; simulation économique sur des joueurs synthétiques sans dérive inflationniste au-delà du seuil fixé.

## Phase 7 — Élevage, pêche, automatisation

Poules et vaches (assets présents), pêche (assets Early Access : licence à confirmer), machines de transformation, gestion hors ligne des productions.
Acceptation : production hors ligne exacte (horloge simulée) ; les machines ne rendent pas l'action manuelle obsolète (revue d'équilibrage).

## Phase 8 — Communauté

Bateau (assets présents), hub, visites d'îles avec autorisations, signalement et blocage, événements ; marché public seulement après validation de sécurité et d'équilibre.
Acceptation : séparation stricte des instances privées et publiques ; tests de charge sur plusieurs îles et un hub.

## Phase 9 — Polish, validation, lancement

UX, audio complet, direction artistique originale, accessibilité, localisation, sécurité (revue), tests de charge (plusieurs îles × 8 joueurs), télémétrie minimale, déploiement, procédures d'exploitation.
Acceptation : le jeu est **intéressant sans aucune monétisation** (*playtests*) ; toutes les licences sont levées pour les assets publiés.

## Phase commerciale (distincte)

Boutique cosmétique, packs fondateurs, soutien mensuel. Seulement après la validation juridique (protection des consommateurs, fiscalité, mineurs, RGPD) et l'absence vérifiée de tout avantage mécanique.

## Pistes transverses

| Piste | Échéance critique | Contenu |
|---|---|---|
| Art original | Avant la phase 3 (eau, particules, glyphes), la phase 5 (paper doll, PNJ) et la phase commerciale (cosmétiques) | Palette maîtresse, conventions, création dans le style du pack |
| Audio | Avant la phase 3 | Sons d'outils, de pas, de récolte, d'interface, d'ambiance ; puis musique |
| Licences | Avant toute version publique | Preuves d'achat, confirmation écrite Early Access et audio, crédits |
| Accessibilité et localisation | Dès la phase 1 (architecture), contrôlées à chaque phase | Touches remappables, AZERTY/QWERTY, taille d'interface, réduction des effets, informations non dépendantes de la couleur |
