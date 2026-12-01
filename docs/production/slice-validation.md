# Validation du *vertical slice* (phase 3, lot 3.9)

> État au 2026-12-02 : **travaux techniques de la phase 3 clos** ; validations humaines en attente (D-20). Chaque critère du [GDD §5.3](../design/game-design-document.md#53-critères-dacceptation-du-slice) est relié à ce qui le prouve. On distingue ce qui a été **vérifié par un test exécuté**, ce qui a été **mesuré**, et ce qui **reste à faire** (avec qui le fait).

| # | Critère | État | Preuves |
|---|---|---|---|
| 1 | Un nouveau joueur fait seul toute la boucle en moins de 15 minutes | **Règles et équilibrage vérifiés ; temps humain à mesurer au *playtest*** | Test « complete the loop of the slice » (`apps/server/test/island-core.test.ts`) : depuis une île neuve et le kit de départ, tirages au minimum, labour, semis, arrosage, abattage des deux chênes, caillou, 4 × planches, coffre, pose, rangement, récolte de la carotte (2 min) : 22 actions. Test de bout en bout du client : champ, établi, chemin posé puis repris, sac et barre au clavier |
| 2 | Un ami invité par code rejoint l'île et aide ; un visiteur ne peut rien modifier | **Vérifié** | Bout en bout : ami invité comme visiteur, qui ne change rien, puis retiré après confirmation et renvoyé, prévenu. Serveur : membre admis avec son rôle, changement de rôle à chaud, visiteur refusé (`game-server.test.ts`, `island-core.test.ts`) ; membre qui laboure et sème en l'absence du propriétaire (`robustness.test.ts`) |
| 3 | Après déconnexion, fermeture d'onglet, redémarrage du serveur ou réveil d'une île froide, tout est retrouvé ; les cultures ont poussé selon l'heure serveur | **Vérifié** | Bout en bout : rechargement de la page, coupure réseau reprise. `robustness.test.ts` : arrêt du serveur, île déchargée, réveil par un nouveau processus dont l'horloge avance : terrain, ressources, objets, sac et terre identiques, carotte mûre et récoltée ; propriétaire coupé puis absent, retrouvant le travail du membre. `island-core.test.ts` : croissance et repousse à l'heure serveur à travers une île déchargée |
| 4 | Récolte concurrente, réémission de requêtes, crash pendant un checkpoint : aucune duplication | **Vérifié** | `island-core.test.ts` : une ressource donnée à un seul de deux joueurs simultanés, une pile de coffre prise une fois, requêtes renvoyées reconnues (même après sauvegarde et réouverture), 800 actions aléatoires de deux joueurs sans création ni perte d'objet. `persistence.test.ts` : transaction annulée en entier quand elle échoue à mi-chemin. `robustness.test.ts` : **processus tué pendant sa transaction de sauvegarde** (île déjà écrite, inventaire en attente) : rien de cette sauvegarde ne reste, ce qui était sauvé avant reste, la requête renvoyée au nouveau processus est appliquée une fois puis reconnue |
| 5 | 60 images par seconde sur la configuration de référence, avec 8 joueurs | **Mesuré** (poste de développement ; pas de PC bureautique, D-11) | [16 budgets sur 16](../performance/2026-12-02-end-of-phase-3.md) le 2026-12-02, sur l'île maximale cultivée (1 500 cultures, 600 objets, 8 joueurs) : 60 images par seconde en 1080p et 1440p (CPU ×4), calcul par image 3,8 ms au p99, rendu logiciel 60 images par seconde en 720p et 49 en 1080p. Comparé au code de fin de phase 2 mesuré le même soir : aussi bien ou mieux partout, après correction d'une régression trouvée par cette mesure. Aucun pixel apparu sur les bords, aucune saccade de caméra, aucune texture de terrain refaite en marchant |
| 6 | Retour visuel **et** sonore à chaque action ; aucun *placeholder* ; textes français corrects | **Vérifié, avec deux réserves** | Lot 3.8 : sons de chaque action, des boutons et des menus ; police française complète (test de couverture des glyphes) ; aucun texte qui déborde, en largeur ou en lignes (test de bout en bout et outil `screens` à quatre tailles d'écran). Réserves : les pas, le ressac et le clic sont **synthétisés et provisoires** (H-14, D-17) ; la **musique est absente** (D-17). La mention « Version de développement » sur l'écran titre est volontaire |
| 7 | *Playtest* d'au moins 5 personnes extérieures, compte rendu à l'appui, qui juge la boucle agréable à répéter | **À faire par le porteur du projet** | [Protocole de *playtest*](playtest-protocol.md) prêt : seuils de réussite, déroulé de 45 minutes, grille d'observation des 10 étapes, questionnaire, modèle de compte rendu |

## Validations humaines en attente (D-20)

Ces points demandent un jugement humain. Ils restent **en attente** tant que personne ne les a faits, quel que soit l'état des tests :

| Validation | Par qui | Comment |
|---|---|---|
| Fonctionnalités du *slice*, une à une (critères 1, 2, 3 et 6 vus par un joueur) | Porteur du projet | Jouer la boucle depuis un nouveau compte : labour, semis, arrosage, récolte, abattage, établi, coffre posé et rempli, invitation d'un ami, réglages, reconnexion |
| Critère 1 : un nouveau joueur, sans aide, en moins de 15 minutes | Personnes extérieures | [Protocole de *playtest*](playtest-protocol.md), §5.2 |
| Critère 7 : *playtest* de 5 personnes extérieures, compte rendu à l'appui | Porteur du projet (reporté à un stade plus avancé du jeu) | [Protocole de *playtest*](playtest-protocol.md) |
| Rendu de la police française (D-05) | Porteur du projet | Vue « polices » de `pnpm devtools` |
| Sons provisoires (D-17, H-14) | Porteur du projet | Banc d'écoute : `pnpm devtools`, puis `/sounds.html` |
| Performances sur un PC modeste (D-11, R21) | Testeurs équipés | `pnpm perf` ou partie de test, à organiser |

## Robustesse : ce que les tests ne couvrent pas encore

- La reprise de connexion du SDK peut se perdre quand le réseau revient pendant une tentative (R24) : le repli par nouveau ticket couvre ce cas, sans le supprimer.
- Les tests de charge à plusieurs îles de 8 joueurs passent par `pnpm perf` (8 îles × 8 robots), pas par la suite de tests.
- Navigateurs autres que Chromium : non testés automatiquement (Playwright ne lance que Chromium ici).
