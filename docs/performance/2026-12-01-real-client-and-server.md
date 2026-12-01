# Budgets de performance — vrai client et vrai serveur, 2026-12-01

> Produite par `pnpm perf` (lot 2.6, puis décision D-15 et correction des apparitions sur les bords). Commit de base `9cdeb22`, avec ces changements.
> Poste : Intel Core i7-14700KF (28 fils), 32 Go, AMD Radeon RX 6950 XT, Windows 11, Node 24.21, PostgreSQL 18 local (Docker).
> Budgets : [architecture cible §15](../architecture/target-architecture.md#15-budgets-de-performance).
> Mesure précédente, sur les essais de la phase 1 : [2026-11-30](2026-11-30-budget-baseline.md).

Les sondes mesurent désormais le **vrai client** et le **vrai serveur de jeu**. La charge est pessimiste : des îles de **taille maximale prévue** (hypothèse H-09 au format réel : 49 modules, 4 900 cases, 300 ressources, 60 nénuphars) occupées par **8 joueurs qui marchent et courent**. Ces chiffres servent de point de comparaison. Ils ne valent pas validation sur un PC bureautique (D-11).

## Résultats : 14 budgets sur 14 respectés

| Budget | Limite | Mesure | Conditions |
|---|---|---|---|
| Temps de frame médian (1080p) | ≤ 16,8 ms | 16,7 ms | Vrai client, île maximale, 8 joueurs en mouvement, caméra qui défile, 1920 × 1080, GPU matériel, CPU ralenti ×4 |
| Temps de frame, 99e centile (1080p) | ≤ 20 ms | 16,8 ms | Idem ; aucune image au-delà de 20 ms sur 900 |
| Logique et rendu par image, 99e centile | ≤ 8 ms | 3,0 ms | Idem ; médiane 2,2 ms |
| Temps de frame médian (1440p) | ≤ 16,8 ms | 16,7 ms | 2560 × 1440, GPU matériel, CPU ×4 (D-15) |
| Temps de frame, 99e centile (1440p) | ≤ 20 ms | 16,8 ms | Idem ; calcul 3,2 ms au p99 |
| Rendu logiciel 720p, 99e centile | ≤ 20 ms | 16,8 ms | SwiftShader, CPU ×1 (D-15) |
| Rendu logiciel 1080p, 99e centile | ≤ 34 ms | 33,4 ms | SwiftShader, CPU ×1 : au moins 30 images par seconde (D-15) |
| Pixels apparus sur les bords pendant un déplacement | 0 | **0** | Île maximale, 1080p, mouvements réduits, 282 images en mouvement, 36,6 millions de pixels comparés |
| Mémoire client | ≤ 300 Mo | 50 Mo | Tas JS 46 Mo (build de développement) + atlas 4 Mo |
| Téléchargement initial | ≤ 10 Mo | 0,31 Mo | Build de production jusqu'à l'écran de connexion interactif : 15 fichiers, 1,2 Mo bruts, texte compressé en brotli |
| Débit descendant par joueur | ≤ 5 Ko/s | 1,05 Ko/s | 8 îles maximales × 8 bots, 20 s, environ 17 entrées par seconde et par joueur |
| Réveil d'une île, 95e centile | ≤ 1 500 ms | 39 ms | Île maximale, attente du premier joueur : ticket, bail, chargement, validation, carte des collisions, place ; 32 réveils |
| Sauvegarde atomique, 95e centile | ≤ 50 ms | 37 ms | Document H-09 complet (468 Ko, avec cultures et coffres), 8 inventaires |
| Île vide déchargée | 0 salle | 0 | 8 îles vidées : ni salle ni bail après le délai de grâce |

## Ce que la mesure apprend

1. **Une île maximale saturait le CPU, ce qui est corrigé.** Le client dessinait chaque case de chaque module, soit plus de 12 000 sprites parcourus à chaque image. Il recréait aussi les tuiles d'océan à chaque case parcourue et redessinait l'écume des 280 bords du rivage. Mesuré avec le CPU ralenti ×4, c'était 15,6 ms de calcul par image en médiane (30,8 ms au p99) et 51 images par seconde. Trois changements, fondés sur cette mesure :
   - le terrain de chaque module est dessiné une fois dans une texture, et toutes les textures sont construites dès l'arrivée sur l'île (49 au plus) ;
   - seuls les modules et les objets proches de la vue sont dans la scène, et les tuiles d'océan sont réutilisées ;
   - l'écume n'est dessinée qu'autour de la vue.
   Résultat : 2,2 ms en médiane et 3,0 ms au p99. **Le coût par image suit la taille de l'écran, plus celle de l'île.**
2. **Le monde « se dessinait » sur les bords pendant la marche, ce qui est corrigé.**
   - En cause : les tuiles d'océan, comptées d'après la position de la vue au moment où la caméra changeait de case. Dans la même case, une bande de 1 à 15 pixels restait vide à droite et en bas. Le contrôle image par image comptait 40 534 pixels non dessinés et 8 130 apparus en retard sur 103 images de marche.
   - La correction distingue trois zones de vue :
     - **visible** : exactement l'image du monde ;
     - **dessinée** : la zone visible plus une case, couverte quel que soit le décalage de la caméra dans une case ;
     - **préparée** : la zone visible plus un écran de chaque côté.
   - Seuls les pixels visibles sont rendus : les marges ne coûtent que de la préparation de scène. Le résultat est de 0 pixel, sur l'île de départ (test de bout en bout) comme sur l'île maximale.
3. **Le rendu logiciel tient ses budgets propres (D-15)** : 60 images par seconde en 720p, au moins 30 en 1080p.
   - En 1080p, SwiftShader paie environ 10 ms pour la seule passe plein écran qui agrandit le monde dans WebGL. Mesures pas à pas sur l'écran de connexion : sans le monde agrandi, 60 images par seconde ; avec, environ 40 ; en 720p, 60.
   - Le porteur du projet a choisi de garder cette architecture, qui permet une interface à sa propre échelle (ADR 0008). L'objectif principal reste 60 images par seconde stables avec l'accélération matérielle, en 1080p comme en 1440p, et il est mesuré.
   - Ont été essayés **sans gain mesurable**, puis retirés : supprimer l'effacement du canvas et le mélange du monde, et réduire le shader de lot à une seule texture.
4. **Le serveur ne coûte presque rien par île active.**
   - 8 îles maximales de 8 joueurs en mouvement utilisent environ 0,6 % d'un cœur et 0,9 Mo de tas par île.
   - L'occupation de la boucle d'événements est de 5 %.
   - Une île vide ne coûte rien : ni salle, ni minuterie, ni bail.
   Ces chiffres serviront à l'hébergement (D-07, décision en fin de phase 3).
5. **Le réseau garde une large marge** : 1,05 Ko/s par joueur pour 5 permis.
6. **L'accusé des entrées est mesuré à 63 ms au p95 en local.** Sous Windows, Node arrondit les minuteries à 15,6 ms : un intervalle de 50 ms y dure en réalité 62 ms (mesuré). Les patchs partent donc à 16 Hz, et une entrée attend parfois un patch entier. Sur un serveur Linux, la granularité est de 1 ms. La prédiction cache ce délai au joueur ([ADR 0012](../architecture/adr/0012-shared-movement-prediction-and-interpolation.md)). Les bots, eux, cadencent leurs entrées sur le temps écoulé, comme le vrai client.
7. **Une île maximale au format réel pèse 29 Ko** : le terrain est en bitsets et il n'y a ni cultures ni objets avant la phase 3. Le risque R20 (volume d'écriture des sauvegardes) se reporte à la phase 3. La sauvegarde reste mesurée sur le document H-09 complet (468 Ko), qui en est le pire cas.
8. **La mesure du calcul par image a besoin d'un préchauffage suffisant.** Avec 3 s de préchauffage et 10 s de mesure, le p99 variait de 4 à 14 ms d'une exécution à l'autre, à cause de la fin de l'arrivée sur l'île et du bruit de la machine, qui fait tourner le serveur, les bots, Vite et le navigateur. Le profil confirme que ce n'est ni le ramasse-miettes, ni le culling. Avec 5 s de préchauffage et 15 s de mesure (900 images), le p99 est stable, autour de 3 ms.

## Méthode

- **Serveur de jeu** : le vrai `startGameServer`, dans un **processus enfant** (`tools/perf/src/game-host.ts`). Son CPU, sa mémoire (après un ramasse-miettes complet) et sa boucle d'événements sont ainsi mesurés sans ceux des bots.
  - La règle d'admission est injectée : tout personnage peut visiter toute île, comme le permettront les membres et les visiteurs de la phase 4. Le serveur de production garde la sienne (le propriétaire seul).
  - Schéma PostgreSQL jetable, tickets émis directement en base.
- **Bots** (`tools/perf/src/bots.ts`) : clients Colyseus qui marchent comme des joueurs.
  - Lignes droites, virages, pauses, course.
  - Une entrée numérotée par pas de 50 ms, cadencée sur le temps écoulé.
  - Ils comptent les octets reçus et le délai d'accusé de leurs entrées.
- **Client** : Chromium, sur le serveur de développement de Vite.
  - Il entre sur l'île maximale où marchent 7 bots, puis le joueur fait des boucles (marche et course) pendant la mesure.
  - Préchauffage de 5 s, puis 15 s de mesure par la sonde de frames du client (`src/dev/frame-probe.ts`). Cette sonde est absente du build de production.
  - Mesures en 1080p et 1440p avec le GPU matériel, en 720p et 1080p en rendu logiciel.
  - L'API HTTP est simulée par la sonde (joueur connecté, tickets) : la connexion n'est pas ce qui est mesuré ici.
  - Une capture de l'île est écrite dans `build/perf/client-island.png`.
- **Bords** : les bots partent, les mouvements sont réduits (eau et sélection immobiles), et le joueur marche et court dans les quatre directions à travers les modules.
  - Après chaque image, la sonde `src/dev/continuity-probe.ts` relit l'image du monde affichée.
  - Elle compte les pixels vides, et ceux qui diffèrent de la même position du monde à l'image précédente. Le joueur et la case sélectionnée sont exclus.
- **Téléchargement** : un vrai build de production (`NODE_ENV=production` forcé, puis vérifié sans sonde de développement), servi par `vite preview`. Chaque réponse est comptée jusqu'à l'écran de connexion interactif. Le texte est compté compressé en brotli (niveau 11), comme un CDN le servira ; PNG et Opus sont comptés tels quels.
