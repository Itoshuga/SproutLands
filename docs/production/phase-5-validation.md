# Validation de la phase 5 — Progression (lot 5.9)

> État au 2026-12-03 : **travaux techniques de la phase 5 clos**, sauf la mesure des performances sur un poste au repos (dette commune avec la phase 4) ; validations humaines en attente. Chaque critère de la [roadmap](roadmap.md#phase-5--progression) est relié à ce qui le prouve. On distingue ce qui a été **vérifié par un test exécuté**, ce qui a été **mesuré**, et ce qui **reste à faire**.

## Critères de la phase

| # | Critère | État | Preuves |
|---|---|---|---|
| 1 | Progression non linéaire (plusieurs chemins d'objectifs) | **Vérifié** | Dès la première session, 4 chaînes de lettres indépendantes (champ, bois, pierre, maison) et 4 métiers qui progressent chacun par ses propres actions. Plusieurs chemins mènent au même déblocage : par exemple, les graines de chou-fleur viennent de l'Agriculture 3, de la page Nature ou d'une lettre. Succès et cosmétiques mélangent niveaux, pages et lettres (`solo.test.ts`, `quests.test.ts`) |
| 2 | Un joueur solo peut tout débloquer | **Vérifié** par la simulation d'un joueur solo (`packages/content/src/solo.ts`, `pnpm content:solo`, `solo.test.ts`), sur le vrai contenu. Résultats : 50 objets sur 50, 5 pages sur 5, 9 lettres sur 9, 11 succès sur 11, 12 cosmétiques sur 12, 32 recettes sur 32 ; tous les niveaux de 4 métiers. La Pêche attend la pêche (phase 7). **Aucun objet ne peut être perdu pour de bon** : avec ses seuls outils, chaque objet revient |
| 3 | Cosmétiques gratuits de qualité dans chaque famille | **Vérifié** (familles) ; qualité **à juger** | 12 cosmétiques gratuits : 4 pelages, 4 colliers, 4 chapeaux (H-33). Prototype artistique validé par le porteur du projet (5.8a). Aucun effet sur les collisions ni les rendements : l'apparence n'est lue que par le dessin |

## Rythme de la progression (simulation, contenu 0.23.0)

Nombre d'actions du joueur (coups, gestes) par la meilleure activité répétable, sans les bonus ni les trajets :

| Métier | Meilleure activité | Expérience par action | Niveau 1 | Niveau 5 | Niveau 10 |
|---|---|---|---|---|---|
| Agriculture | carotte (labourer, semer, arroser, récolter) | 3 | 17 | 267 | 1 500 |
| Cueillette | jeune arbre | 5,5 | 10 | 146 | 819 |
| Minage | petit rocher | 4,5 | 12 | 178 | 1 000 |
| Artisanat | planches | 5 | 10 | 160 | 900 |
| Pêche | aucune (phase 7) | — | — | — | — |

Ces valeurs restent des hypothèses de *playtest*. Point d'attention : l'Agriculture demande presque deux fois plus d'actions que la Cueillette, alors que ses cultures attendent aussi leur pousse. À équilibrer en *playtest*, sans retouche avant d'avoir des données.

## Trouvé et corrigé pendant la validation

- **La page « Atelier » ne pouvait pas être complétée.** Elle demandait une branche que rien ne donnait (objet présent depuis le premier contenu). Le collier lagon et le succès de la page étaient hors d'atteinte. Le jeune arbre donne désormais parfois une branche (H-34).
- **Le blé et la carotte pouvaient être perdus pour de bon.** Leurs graines ne venaient que de leur propre récolte (plus une lettre, une seule fois). Un joueur qui utilisait tout son blé dans des meubles n'en aurait plus jamais eu, et avec lui les lits, les tapis, les lampes et le fauteuil. Les touffes d'herbe se cueillent maintenant à la main et donnent parfois des graines, puis repoussent (H-34).

## Multijoueur

`apps/server/test/phase-5.test.ts`, sur un vrai processus serveur et le vrai SDK : huit joueurs sur une île demandent en même temps une apparence et un titre. Les quatre qui les ont gagnés les portent, et les quatre autres sont refusés en entier. Chacun des huit voit exactement ce que le serveur a accepté pour chacun. La récompense d'une lettre, demandée huit fois à la fois (dont des renvois), n'est donnée qu'une fois. Les apparences sont sauvegardées avec chaque personnage. Les règles elles-mêmes sont testées sur PostgreSQL (`island-core.test.ts` : expérience idempotente, découvertes par personnage, recettes refusées, titres, apparences).

## Validations humaines en attente

| Validation | Par qui | Comment |
|---|---|---|
| Fonctionnalités de la phase, une à une | Porteur du projet | Depuis un compte neuf : carnet (J), métiers (K), lettres (L), succès et titres (U), garde-robe (O), nuit (attendre 20 h de jeu ou `__cozyHour(22)` en développement) |
| Rythme et valeurs H-27 à H-34 | *Playtests* | Expérience par action, seuils, bonus, recettes de graines, lettres, succès, cosmétiques, durée du jour, touffes et branches |
| Mesure des budgets sur un poste au repos (phase 4 et lot 5.7) | Porteur du projet (fermer les jeux), puis `pnpm perf` | Coût attendu de la nuit : une teinte par image et un disque par lampe |
| Performances sur un PC modeste (D-11) | Testeurs équipés | À organiser |

## Ce que les tests ne couvrent pas encore

- La simulation suit les règles, pas le monde. Elle ne compte ni les trajets, ni la place sur l'île, ni la chance réelle des butins. Un *playtest* reste nécessaire pour les durées.
- Les lunettes, le foulard et les badges en images sont reportés (lot 5.8b).
