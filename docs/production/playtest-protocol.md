# Protocole de *playtest* du *vertical slice* (lot 3.9)

> Statut : **prêt à l'emploi** (2026-12-01). Ce protocole sert à valider les critères 1, 2 et 7 du [GDD §5.3](../design/game-design-document.md#53-critères-dacceptation-du-slice). Le porteur du projet organise les sessions. Le compte rendu (§7) est versé dans `docs/production/playtests/` (un fichier par campagne), sans aucune donnée personnelle.

## 1. Objectifs et critères de réussite

| # | Question | Mesure | Réussite |
|---|---|---|---|
| C1 | Un nouveau joueur fait-il toute la boucle seul en moins de 15 minutes ? | Horodatage des 10 étapes (§5.2), aides données | Au moins 4 personnes sur 5 vont jusqu'au coffre rempli **sans aide**, en moins de 15 minutes |
| C2 | Un ami invité par code aide-t-il sans pouvoir abîmer l'île ? | Étape à deux (§5.3) | Code saisi sans aide ; le membre récolte ; le visiteur ne change rien et le comprend |
| C7 | La boucle est-elle agréable à répéter ? | Questionnaire (§6), questions Q1 à Q3 | Médiane d'au moins 4 sur 5 à Q1 (« agréable ») et à Q2 (« envie de continuer ») |
| — | Ressenti (*game feel*), sons, lisibilité | Questionnaire Q4 à Q9, observation | Aucun texte jugé illisible ; frictions classées (§7) |
| — | Stabilité | Journal des incidents (§5.4) | Aucun bug bloquant ; aucune perte d'objet ni de progression |

Les sons de pas, de ressac et de bouton sont **provisoires** (synthétisés par le jeu, hypothèse H-14) : les réponses à Q6 alimentent la décision D-17.

## 2. Participants

- **5 personnes au moins**, extérieures au projet : ni proches qui l'ont déjà vu, ni personnes qui y ont contribué.
- **Majeures** : un test avec des mineurs demande l'accord des parents et un cadre que le projet n'a pas encore (registre des risques, R17).
- Profils variés, si possible : 2 habitués des jeux « cozy » (Stardew Valley, Animal Crossing…), 2 joueurs occasionnels, 1 personne qui joue peu. Noter l'habitude de jeu et la disposition du clavier (AZERTY ou QWERTY), jamais le nom.
- Chaque participant reçoit un code (P1, P2…). C'est le seul identifiant des notes.

## 3. Organisation

### 3.1 Où jouer

**Recommandé : en présentiel, sur la machine du porteur du projet**, une personne à la fois, l'observateur à côté. Raisons :
- l'envoi des e-mails de connexion est en pause (D-14) : en développement, le lien de connexion s'affiche dans la console du serveur, et l'observateur le donne au joueur ;
- aucun hébergement n'est encore choisi (D-07) ;
- c'est le meilleur cadre pour observer sans intervenir.

L'étape à deux (§5.3) se joue sur la même machine, dans une seconde fenêtre de navigateur en navigation privée (un autre compte), l'observateur jouant l'ami ; ou sur un second poste du même réseau si le serveur est rendu accessible au réseau local (à préparer et tester avant la séance).

Une campagne **à distance** demande d'abord un hébergement (D-07) et des e-mails de connexion réactivés (D-14, clé régénérée) : décision à prendre en fin de phase 3.

### 3.2 Matériel et préparation (la veille)

1. `pnpm check` et `pnpm --filter @cozy/client e2e` passent ; `pnpm assets:build` est fait.
2. Base de données sauvegardée (voir [sauvegarde et restauration](../operations/backup-and-restore.md)).
3. Fermer les applications lourdes (jeux, enregistrement vidéo) : le jeu doit tourner à 60 images par seconde (risque R23).
4. Navigateur à jour, plein écran (F11), son à un volume confortable, souris branchée.
5. Une adresse e-mail fictive par participant, par exemple `p1@example.com` (domaine réservé aux exemples) : aucune vraie adresse n'est nécessaire en développement, le lien s'affiche dans la console du serveur.
6. Imprimer la grille d'observation (§5) et le questionnaire (§6) ; prévoir un chronomètre.

### 3.3 Consentement et données

- Expliquer, à l'oral et par écrit, avant de commencer : ce qui est observé (le jeu, pas la personne), ce qui est noté (étapes, temps, remarques), que rien n'est enregistré sans accord, qu'on peut arrêter à tout moment sans justification.
- **Aucun enregistrement** audio, vidéo ou d'écran sans accord écrit. S'il y a accord, l'enregistrement reste sur un support privé, n'est jamais versé au dépôt (public), et il est supprimé après le compte rendu.
- Les notes ne contiennent ni nom, ni adresse, ni détail permettant de reconnaître la personne. Les comptes de test sont supprimés après la campagne.

## 4. Déroulé d'une séance (environ 45 minutes)

| Temps | Étape | Consigne |
|---|---|---|
| 5 min | Accueil, consentement, profil (habitudes de jeu, clavier) | « On teste le jeu, pas vous. Il n'y a pas de mauvaise façon de jouer. Pensez à voix haute si vous le voulez bien. » |
| 15 min | **Découverte seule** (§5.2) | Seule consigne : « Vous arrivez sur votre île. Faites ce qui vous donne envie. » Ne rien expliquer des commandes ni des objectifs |
| 10 min | **À deux** (§5.3) | « Invitez un ami sur votre île. » Puis, côté visiteur : « Essayez de changer quelque chose. » |
| 5 min | Réglages et confort (§5.4) | « Mettez le jeu à votre goût : son, taille du texte, touches. » |
| 10 min | Questionnaire (§6) et entretien libre | Laisser la personne remplir seule, puis lui demander de raconter ce qu'elle a préféré et ce qui l'a gênée |

**Règle d'aide** : ne jamais aider pendant la découverte. Si la personne est bloquée depuis 3 minutes sans progresser, donner l'indice minimal (par exemple « Avez-vous regardé votre sac ? ») et noter l'étape comme **aidée**. Une étape aidée ne compte pas pour C1.

## 5. Grille d'observation

### 5.1 En-tête

| Participant | Date | Habitude de jeu | Clavier | Écran (taille, résolution) | Observateur |
|---|---|---|---|---|---|
| P… | | cozy / occasionnel / rare | AZERTY / QWERTY | | |

### 5.2 Découverte seule : les 10 étapes de la boucle (critère 1)

Noter l'heure de chaque étape depuis l'arrivée sur l'île (mm:ss), et « A » si elle a été aidée.

| # | Étape | Temps | Aidée ? | Remarques (hésitations, erreurs, réactions) |
|---|---|---|---|---|
| 1 | Arrive sur l'île (écran titre → connexion → création de l'île → entrée) | | | |
| 2 | Laboure (houe sur l'herbe) | | | |
| 3 | Sème (graines sur la terre labourée) | | | |
| 4 | Arrose (arrosoir) | | | |
| 5 | Voit pousser (remarque un changement de stade) | | | |
| 6 | Récolte (culture mûre, à main nue) | | | |
| 7 | Coupe un arbre (hache, plusieurs coups) | | | |
| 8 | Fabrique un coffre à l'établi (planches puis coffre) | | | |
| 9 | Place le coffre | | | |
| 10 | Y range des objets | | | |

Le jeu permet la boucle à coup sûr : 22 actions suffisent, même avec les tirages les plus défavorables (test automatisé du lot 3.9). Une carotte pousse en 2 minutes ; le chêne donne au moins 2 bûches ; le coffre demande 8 planches (4 bûches) et 1 pierre (le caillou près de l'arrivée).

### 5.3 À deux (critère 2)

| Observation | Oui / non | Remarques |
|---|---|---|
| Trouve « Accès » (menu de jeu, Échap) et crée un code | | |
| L'ami saisit le code et visite l'île | | |
| En **membre**, l'ami récolte ou plante ; le propriétaire voit le changement | | |
| En **visiteur**, l'ami ne peut rien changer, et le message le lui fait comprendre | | |
| Le propriétaire retire l'ami (avec confirmation) ; l'ami est renvoyé à l'accueil, prévenu | | |

### 5.4 Réglages, confort et incidents

| Observation | Remarques |
|---|---|
| Trouve les réglages ; règle le son ; change la taille d'interface | |
| Change une touche (par exemple le sac) ; la nouvelle touche fonctionne | |
| Textes lisibles à sa taille d'écran ; accents corrects | |
| Saccades, chutes d'images, sons absents ou gênants | |
| **Incidents** : bug, blocage, objet perdu ou en double, déconnexion (heure, ce qui s'est passé, capture d'écran) | |

## 6. Questionnaire (à remplir par le participant)

Échelle de 1 (pas du tout d'accord) à 5 (tout à fait d'accord).

| # | Affirmation | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Q1 | Planter, récolter, couper et fabriquer était agréable, même en le refaisant | | | | | |
| Q2 | J'aurais envie de continuer à développer mon île | | | | | |
| Q3 | Je savais à chaque instant ce que je pouvais faire ensuite | | | | | |
| Q4 | Les commandes répondaient bien (déplacements, outils, menus) | | | | | |
| Q5 | Les animations et les effets rendaient chaque action satisfaisante | | | | | |
| Q6 | Les sons (pas, vagues, outils, boutons) étaient agréables | | | | | |
| Q7 | Les textes étaient faciles à lire | | | | | |
| Q8 | Le jeu donnait l'impression d'un vrai jeu, pas d'un site ou d'une démo | | | | | |
| Q9 | J'aimerais jouer avec des amis sur mon île | | | | | |

Questions ouvertes :
1. Qu'avez-vous préféré ?
2. Qu'est-ce qui vous a gêné, perdu ou agacé ?
3. Qu'auriez-vous aimé pouvoir faire ?
4. À quels jeux celui-ci vous fait-il penser ?

## 7. Compte rendu de campagne

Un fichier `docs/production/playtests/AAAA-MM-JJ-slice.md` reprend :
1. **Synthèse** : critères C1, C2 et C7 atteints ou non, en une phrase chacun.
2. **Tableau des temps** : les 10 étapes par participant (P1 à P5), étapes aidées marquées ; médiane et maximum du temps total.
3. **Questionnaire** : médiane et étendue de Q1 à Q9.
4. **Frictions** classées par gravité :
   - **bloquante** : empêche de continuer ;
   - **majeure** : fait perdre plus d'une minute ou provoque un abandon d'objectif ;
   - **mineure** : gêne ponctuelle.

   Pour chacune : étape, nombre de participants concernés, citation anonyme, piste de correction.
5. **Incidents techniques**, avec leur reproduction.
6. **Décisions proposées** : corrections avant la phase 4, réglages d'équilibrage (H-08, H-10 à H-14), sons (D-17).

Les comptes de test sont supprimés et les éventuels enregistrements détruits une fois le compte rendu versé.
