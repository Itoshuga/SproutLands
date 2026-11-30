# Budgets de performance — mesure de référence du 2026-11-30

> Produite par `pnpm perf` (lot 1.9). Première mesure au commit `b02172c` ; mise à jour au commit `78df591` (GPU logiciel, [ADR 0011](../architecture/adr/0011-render-the-world-at-source-pixel-resolution.md)).
> Poste : Intel Core i7-14700KF (28 fils), 32 Go, Node 24.21, PostgreSQL 18 local (Docker).
> Budgets : [architecture cible §15](../architecture/target-architecture.md#15-budgets-de-performance).

Cette mesure sert de **point de comparaison** : une régression se voit en relançant `pnpm perf` et en comparant avec ce tableau. Elle ne vaut pas validation sur la machine de référence (PC bureautique, décision D-11).

## Résultats

| Budget | Limite | Mesure | État | Conditions |
|---|---|---|---|---|
| Temps de frame médian | ≤ 16,8 ms | 16,7 ms | respecté | Essai de rendu PixiJS, île 10 × 10, 100 entités, 1920 × 1080, monde en basse résolution (ADR 0011), CPU ralenti ×4 |
| Temps de frame, 99e centile | ≤ 20 ms | 16,8 ms | respecté | Idem ; aucune image au-delà de 20 ms |
| Logique et rendu par image, 99e centile | ≤ 8 ms | 4,2 ms | respecté | Idem |
| Temps de frame, 99e centile, GPU logiciel | ≤ 20 ms | 16,8 ms | respecté | Rendu SwiftShader, CPU ×1 ; 66,6 ms en pleine résolution, d’où l’ADR 0011 |
| Mémoire client | ≤ 300 Mo | 26,6 Mo | respecté | Tas JS 22,6 Mo + atlas 4 Mo |
| Téléchargement initial | ≤ 10 Mo | — | non mesuré | Pas de client joueur avant la phase 2 |
| Débit descendant par joueur | ≤ 5 Ko/s | 0,58 Ko/s | respecté | Essai de salle d'île, Colyseus, 4 îles × 8 bots actifs, 20 s |
| Réveil d'une île, 95e centile | ≤ 1 500 ms | 16 ms | respecté | Île maximale (H-09), 8 personnages ; **part persistance seule** |
| Sauvegarde atomique, 95e centile | ≤ 50 ms | 34 à 42 ms | respecté | Île maximale (H-09), 8 inventaires, 100 sauvegardes ; écart entre deux exécutions |
| Île vide déchargée | 0 salle | — | non mesuré | Salles de production en phase 2 ; garanti par conception (ADR 0004) |

## Ce que la mesure apprend

1. **Le rendu a une marge confortable côté CPU** (environ 4 ms de calcul par image à CPU ×4, pour 8 ms permis). **Côté GPU, le remplissage était le vrai risque** : en rendu logiciel, la pleine résolution tombait à 30 images par seconde. Rendre le monde à la résolution des pixels sources rétablit 60 images par seconde stables ([ADR 0011](../architecture/adr/0011-render-the-world-at-source-pixel-resolution.md)).
2. **La sauvegarde d'une île maximale tient le budget, sans grande marge.** Elle prend de 34 à 42 ms selon l'exécution, sur une machine puissante avec une base locale. Le coût vient surtout de la taille du document : 468 Ko réécrits à chaque sauvegarde, dont environ 60 % de cultures.
3. **Le pire cas dépasse le budget.** Quand 8 îles maximales sauvegardent au même instant, le p95 atteint 54 ms (médiane 31 ms). Ce cas reste hors budget, mais il est réaliste sans précaution. D'où le nouveau risque **R20** : volume d'écriture des sauvegardes complètes. Les mesures prévues :
   - ne sauvegarder qu'une île modifiée ;
   - étaler les sauvegardes ;
   - en phase 2, mesurer les îles réelles, puis découper le document en sections si nécessaire.
4. **Le réveil est dominé par ce qui n'est pas encore construit.** La part persistance ne coûte que 16 ms sur les 1 500 ms permises. La construction de la salle (décodage du terrain, autotile) sera mesurée en phase 2 avec la même sonde.
5. **L'estimation par histogramme est fidèle.** Le registre de métriques donne un p95 de sauvegarde de 37 ms, pour 34 ms exacts : les seuils des buckets entourent bien le budget.

## Méthode

- **Client** : Chromium sans interface, CPU ralenti ×4 par le protocole DevTools, 2 s de préchauffage puis 10 s de mesure. Le `FrameMonitor` de `@cozy/telemetry` mesure la page, comme il mesurera le client du jeu.
- **Serveur** : code de production de `@cozy/persistence` sur un schéma PostgreSQL jetable. 5 répétitions de préchauffage, puis 100 sauvegardes et 30 réveils. Entre deux sauvegardes, 50 cultures et un inventaire changent.
- **Réseau** : test de charge du lot 1.3, transport Colyseus. Le contrôle de conservation des récoltes doit réussir, sinon la mesure est rejetée.
- Le serveur écrit aussi `build/perf/metrics.prom`, au format d'exposition Prometheus. Ce sont les métriques qu'exposera chaque serveur d'îles (`createIslandRoomMetrics`).
