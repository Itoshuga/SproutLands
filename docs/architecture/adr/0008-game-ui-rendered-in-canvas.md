# ADR 0008 — Interfaces de jeu rendues dans le canvas, avec une couche sémantique DOM

- Statut : Accepté. Le porteur du projet peut s'y opposer : aucune interface de jeu n'existe encore.
- Date : 2026-11-30
- Preuves : [rapport d'essai, partie 2](../../spikes/2026-11-30-rendering-engine.md#partie-2--interface--htmlcss-ou-canvas-pixijs-question-t2)

## Contexte

L'architecture cible proposait des menus en DOM et un HUD en canvas, sous réserve d'un essai (question T2). L'essai a construit le même panneau d'inventaire des deux façons.
- **Coût** : il est négligeable dans les deux cas (moins de 0,5 ms par image à CPU ×4).
- **DOM** : il produit des artefacts (pixels parasites aux coins des cases, texte décalé d'une fraction de pixel ; 3 % et 13 % de blocs non uniformes). En contrepartie, il offre gratuitement la sémantique pour les technologies d'assistance et le focus natif.
- **Canvas** : il est net par construction.

## Décision

1. Les **interfaces de jeu** (HUD, barre d'outils, inventaire, coffres, artisanat, dialogues, journal, carte, menus) sont **rendues par PixiJS dans le canvas**. Elles utilisent le design system pixel art : atlas, 9-slices, police pixel, et une échelle d'interface entière réglable indépendamment du zoom du monde.
2. Un **gestionnaire de focus unique**, logique pure et testée, pilote la navigation au clavier et à la manette dans ces interfaces, avec des actions remappables.
3. Une **couche sémantique DOM invisible** reflète chaque élément focalisable : bouton, libellé localisé, état. Elle suit le focus et annonce les changements (`aria-live`), pour les lecteurs d'écran.
4. La **saisie de texte** (chat, nom de l'île ou du personnage, codes d'invitation) et les pages non ludiques (connexion, compte, mentions légales) utilisent de **vrais éléments DOM**, habillés aux couleurs du design system.

## Conséquences

- Nous construisons une petite bibliothèque d'interface dans le canvas : mise en page, 9-slice, texte avec retour à la ligne et localisation, focus, états survol/pressé/désactivé, défilement. Elle vit dans `packages/ui-kit`, testée hors navigateur pour sa logique.
- La couche sémantique est une exigence de chaque écran : un écran sans elle n'est pas terminé (CLAUDE.md §17 et §23).
- Le contrôle de netteté de l'essai devient un test visuel automatisé des écrans d'interface.
- La police pixel doit couvrir le français (décision D-05). Le texte canvas utilise la même police, sans lissage visible à l'échelle entière.

## Alternatives écartées

- **Tout en DOM** : accessibilité native, mais artefacts mesurés et contournements fragiles selon le navigateur et le système. Le rendu pixel-perfect ne serait jamais garanti par construction.
- **Tout en canvas sans couche sémantique** : inacceptable pour l'accessibilité et la saisie de texte.
