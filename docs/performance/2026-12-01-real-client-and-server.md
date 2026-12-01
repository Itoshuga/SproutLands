# Budgets de performance — vrai client et vrai serveur, 2026-12-01

> Produite par `pnpm perf` (lot 2.6). Commit de base `adba77d`, avec les changements du lot.
> Poste : Intel Core i7-14700KF (28 fils), 32 Go, AMD Radeon RX 6950 XT, Windows 11, Node 24.21, PostgreSQL 18 local (Docker).
> Budgets : [architecture cible §15](../architecture/target-architecture.md#15-budgets-de-performance).
> Mesure précédente, sur les essais de la phase 1 : [2026-11-30](2026-11-30-budget-baseline.md).

Les sondes mesurent désormais le **vrai client** et le **vrai serveur de jeu**. La charge est pessimiste : des îles de **taille maximale prévue** (hypothèse H-09 au format réel : 49 modules, 4 900 cases, 300 ressources, 60 nénuphars) occupées par **8 joueurs qui marchent et courent**. Ces chiffres servent de point de comparaison. Ils ne valent pas validation sur un PC bureautique (D-11).

## Résultats

| Budget | Limite | Mesure | État | Conditions |
|---|---|---|---|---|
| Temps de frame médian | ≤ 16,8 ms | 16,7 ms | respecté | Vrai client, île maximale, 8 joueurs en mouvement, caméra qui défile, 1920 × 1080, CPU ralenti ×4 |
| Temps de frame, 99e centile | ≤ 20 ms | 16,8 ms | respecté | Idem ; 1 image au-delà de 20 ms sur 599 |
| Logique et rendu par image, 99e centile | ≤ 8 ms | 6,5 ms | respecté | Idem ; médiane 1,2 à 2,4 ms selon l'exécution (6,5 à 7,4 ms au p99) |
| Temps de frame, 99e centile, GPU logiciel | ≤ 20 ms | 33,4 ms | **DÉPASSÉ** | Rendu SwiftShader, CPU ×1 ; voir ci-dessous et la décision **D-15** |
| Mémoire client | ≤ 300 Mo | 44,8 Mo | respecté | Tas JS 40,8 Mo (build de développement) + atlas 4 Mo |
| Téléchargement initial | ≤ 10 Mo | 0,32 Mo | respecté | Build de production jusqu'à l'écran de connexion interactif : 16 fichiers, 1,2 Mo bruts, texte compressé en brotli |
| Débit descendant par joueur | ≤ 5 Ko/s | 1,05 Ko/s | respecté | 8 îles maximales × 8 bots, 20 s, 17 entrées par seconde et par joueur |
| Réveil d'une île, 95e centile | ≤ 1 500 ms | 47 ms | respecté | Île maximale, attente du premier joueur : ticket, bail, chargement, validation, carte des collisions, place ; 32 réveils |
| Sauvegarde atomique, 95e centile | ≤ 50 ms | 33 ms | respecté | Document H-09 complet (468 Ko, avec cultures et coffres), 8 inventaires |
| Île vide déchargée | 0 salle | 0 | respecté | 8 îles vidées : ni salle ni bail après le délai de grâce |

## Ce que la mesure apprend

1. **Une île maximale saturait le CPU, ce qui est corrigé.** Le client dessinait chaque case de chaque module, soit plus de 12 000 sprites parcourus à chaque image. Il recréait aussi les tuiles d'océan à chaque case parcourue et redessinait l'écume des 280 bords du rivage. Mesuré avec le CPU ralenti ×4, c'était 15,6 ms de calcul par image en médiane (30,8 ms au p99) et 51 images par seconde. Trois changements, fondés sur cette mesure :
   - le terrain de chaque module est dessiné une fois dans une texture, et seuls les modules visibles sont dessinés ;
   - les tuiles d'océan sont réutilisées, et les ressources hors de la vue sont ignorées ;
   - l'écume n'est dessinée que dans la vue.
   Résultat : 2,4 ms en médiane et 6,5 ms au p99. **Le coût par image suit désormais la taille de l'écran, plus celle de l'île.**
2. **Le rendu GPU logiciel reste à 30 images par seconde en 1080p, et ce n'est pas un coût de calcul** : le CPU n'y travaille que 1,7 ms par image. Mesures pas à pas sur l'écran de connexion :
   - sans le monde agrandi, 60 images par seconde ;
   - avec le monde agrandi, environ 40 ;
   - en 1280 × 720, 60 images par seconde.
   SwiftShader paie donc environ 10 ms pour remplir **un seul** quadrilatère texturé de 1920 × 1080 : l'agrandissement du monde dans WebGL. L'essai de la phase 1 n'y était pas soumis, car son canvas était lui-même en basse résolution et le navigateur l'agrandissait en CSS.
   - Le jeu agrandit dans WebGL pour garder l'interface à sa propre échelle, réglable indépendamment du zoom ([ADR 0008](../architecture/adr/0008-game-ui-rendered-in-canvas.md)).
   - Un GPU intégré réel fait une telle passe en une fraction de milliseconde (environ 16 Mo de lecture et d'écriture), mais aucune machine ne permet de le vérifier (D-11).
   - Ont été essayés **sans gain mesurable**, puis retirés : supprimer l'effacement du canvas et le mélange du monde, et réduire le shader de lot à une seule texture.
   La suite est à décider : **D-15**.
3. **Le serveur ne coûte presque rien par île active.**
   - 8 îles maximales de 8 joueurs en mouvement utilisent 4,5 % d'un cœur, soit **0,56 % par île**, et 0,9 Mo de tas par île.
   - L'occupation de la boucle d'événements est de 5 %.
   - Une île vide ne coûte rien : ni salle, ni minuterie, ni bail.
   Ces chiffres serviront au chiffrage de l'hébergement (D-07).
4. **Le réseau garde une large marge** : 1,05 Ko/s par joueur pour 5 permis.
5. **L'accusé des entrées est mesuré à 63 ms au p95 en local.** Sous Windows, Node arrondit les minuteries à 15,6 ms : un intervalle de 50 ms y dure en réalité 62 ms (mesuré). Les patchs partent donc à 16 Hz, et une entrée attend parfois un patch entier. Sur un serveur Linux, la granularité est de 1 ms. La prédiction cache ce délai au joueur ([ADR 0012](../architecture/adr/0012-shared-movement-prediction-and-interpolation.md)). Les bots, eux, cadencent leurs entrées sur le temps écoulé, comme le vrai client, pour envoyer réellement 20 entrées par seconde.
6. **Une île maximale au format réel pèse 29 Ko** : le terrain est en bitsets et il n'y a ni cultures ni objets avant la phase 3. Le risque R20 (volume d'écriture des sauvegardes) se reporte à la phase 3. La sauvegarde reste mesurée sur le document H-09 complet (468 Ko), qui en est le pire cas.

## Méthode

- **Serveur de jeu** : le vrai `startGameServer`, dans un **processus enfant** (`tools/perf/src/game-host.ts`). Son CPU, sa mémoire (après un ramasse-miettes complet) et sa boucle d'événements sont ainsi mesurés sans ceux des bots.
  - La règle d'admission est injectée : tout personnage peut visiter toute île, comme le permettront les membres et les visiteurs de la phase 4. Le serveur de production garde la sienne (le propriétaire seul).
  - Schéma PostgreSQL jetable, tickets émis directement en base.
- **Bots** (`tools/perf/src/bots.ts`) : clients Colyseus qui marchent comme des joueurs.
  - Lignes droites, virages, pauses, course.
  - Une entrée numérotée par pas de 50 ms, cadencée sur le temps écoulé.
  - Ils comptent les octets reçus et le délai d'accusé de leurs entrées.
- **Client** : Chromium en 1920 × 1080, sur le serveur de développement de Vite.
  - Il entre sur l'île maximale où marchent 7 bots, puis le joueur fait des boucles (marche et course) pendant la mesure.
  - Préchauffage de 3 s, puis 10 s de mesure par la sonde de frames du client (`src/dev/frame-probe.ts`). Cette sonde est absente du build de production.
  - L'API HTTP est simulée par la sonde (joueur connecté, tickets) : la connexion n'est pas ce qui est mesuré ici.
  - Une capture de l'île est écrite dans `build/perf/client-island.png`.
- **Téléchargement** : build de production servi par `vite preview` ; chaque réponse est comptée jusqu'à l'écran de connexion interactif. Le texte est compté compressé en brotli (niveau 11), comme un CDN le servira ; PNG et Opus sont comptés tels quels.
