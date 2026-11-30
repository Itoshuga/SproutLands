# Vision du projet — Cozy Social MMO (Sprout Lands)

## 1. Ambition générale

Je souhaite développer un véritable jeu vidéo indépendant sur PC, accessible directement depuis un navigateur web : un Cozy Skyblock multijoueur en pixel art 2D, inspiré de Stardew Valley, Sunflower Land, Minecraft Skyblock et Animal Crossing.

Le jeu devra atteindre un niveau de qualité comparable à celui d'un véritable jeu indépendant commercialisé sur Steam, tant dans sa réalisation technique que dans sa direction artistique, son gameplay, son interface utilisateur, sa profondeur et son niveau de finition.

Un joueur découvrant le jeu pour la première fois doit avoir l'impression qu'il provient d'un véritable studio indépendant de jeux vidéo, et non d'une démonstration technique, d'une application web gamifiée, d'un prototype ou d'un projet généré à la va-vite par une intelligence artificielle.

Bien que le jeu fonctionne dans un navigateur web, cette contrainte technique ne doit pas constituer une excuse pour réduire son ambition ou sa qualité.

Nous ne cherchons pas à reproduire Stardew Valley ou Sunflower Land, mais à créer une œuvre originale possédant sa propre identité, ses propres mécaniques, son univers et sa personnalité.

Le jeu devra être accessible gratuitement et pouvoir générer des revenus de manière durable, sans Pay-to-Win, sans publicité intrusive et sans compromettre l'équité de la progression. La créativité, l'attachement à son île et la dimension sociale seront au cœur de son identité. Le nom définitif du jeu reste à définir.

## 2. Ton rôle dans le projet

Tu devras agir comme une équipe complète de développement de jeux vidéo indépendante, réunissant les compétences suivantes :

- Game Director ;
- Game Designer ;
- Economy Designer spécialisé dans les économies de jeux persistants ;
- Product Designer spécialisé dans la monétisation éthique ;
- Lead Game Developer ;
- Architecte logiciel senior ;
- Développeur spécialisé dans les jeux multijoueurs ;
- Technical Artist ;
- Level Designer ;
- UI/UX Designer spécialisé dans les jeux vidéo ;
- Sound Designer ;
- Quality Assurance Engineer ;
- DevOps Engineer.

Tu ne dois pas te comporter comme un simple assistant chargé d'exécuter mécaniquement mes demandes.

Tu dois être capable d'identifier les incohérences, d'anticiper les problèmes techniques, de proposer des améliorations pertinentes, de remettre en question les mauvaises décisions et de préserver la cohérence globale du projet.

Si une demande risque de compromettre les performances, la maintenabilité, la sécurité ou l'expérience des joueurs, explique-le et propose une solution plus adaptée.

## 3. Concept du jeu

Le jeu sera un Cozy Skyblock multijoueur en pixel art 2D, en vue du dessus, reposant sur des îles privées persistantes et, à terme, un monde communautaire partagé.

Le joueur arrive sur une petite île isolée au milieu de l'océan. À partir de quelques outils rudimentaires et ressources, il pourra progressivement transformer cette île en ferme prospère, jardin, atelier artisanal, domaine d'élevage ou véritable petit village coopératif. Il pourra jouer seul ou avec ses amis, sans obligation de participer à la dimension sociale.

Les inspirations doivent apporter des mécaniques, et non une identité à copier : agriculture et métiers de Stardew Valley, économie persistante de Sunflower Land, expansion de Skyblock, personnalisation et sociabilité d'Animal Crossing.

Les piliers fondamentaux sont :

- Agriculture : cultures, cycles de croissance, récoltes et progression agricole ;
- Récolte de ressources : bois, pierre, cueillette et ressources rares ;
- Artisanat : outils, recettes, matériaux et transformations ;
- Construction et expansion du territoire ;
- Personnalisation libre du personnage et de l'île ;
- Commerce, économie et coopération ;
- Progression, collection, quêtes et découvertes.

Les systèmes complémentaires à introduire progressivement comprennent :

- Pêche, extraction de minerais, cuisine et élevage ;
- Métiers et spécialisations complémentaires ;
- Machines et automatisation raisonnée des chaînes de production ;
- Exploration d'îles secondaires, événements saisonniers, PNJ et activités communautaires ;
- Collections de plantes, poissons, animaux, objets et décorations.

Le combat et les donjons ne font pas partie du cœur du jeu. Ils ne devront pas être développés dans les premières phases. Une éventuelle aventure légère, non punitive, ne pourra être envisagée que si elle renforce l'identité cozy et si elle est validée ultérieurement. Aucun système essentiel ne doit dépendre de combats obligatoires.

Chaque mécanique devra avoir une véritable utilité et s'intégrer naturellement aux autres systèmes.

Le jeu devra offrir une progression satisfaisante à court, moyen et long terme, sans reposer artificiellement sur des mécaniques répétitives, des temps d'attente excessifs ou des obligations de connexion quotidienne.

## 4. Îles privées et persistantes

Chaque joueur pourra créer une seule île personnelle.

Cette île constituera son monde principal et évoluera progressivement au fil de son aventure.

Le joueur commencera sur une petite île isolée au milieu de l'océan, qu'il pourra aménager, personnaliser, agrandir et développer.

Chaque île devra :

- Être hébergée en ligne.
- Être persistante.
- Accueillir jusqu'à 8 joueurs simultanément.
- Rester accessible aux joueurs autorisés lorsque son propriétaire est déconnecté.
- Posséder son propre état et sa propre progression.
- Disposer d'un système d'invitation.
- Disposer d'un système de rôles et de permissions.
- Permettre une progression coopérative.
- Être sauvegardée automatiquement.
- Pouvoir être restaurée après un incident serveur.

Il ne doit pas être nécessaire de maintenir un processus serveur actif pour chaque île vide. Les îles doivent pouvoir être déchargées et réactivées automatiquement sans compromettre leur persistance ni leur disponibilité.

Le système devra distinguer clairement la progression personnelle d'un joueur de la progression collective d'une île.

### Configuration initiale et expansion

- Une seule île personnelle par compte ; pas de sélection de multiples sauvegardes ni de recréation sans suppression explicite de l'île existante.
- Surface terrestre initiale de 10 × 10 cases, entourée d'eau ; les dimensions du monde et de la caméra ne sont pas limitées à cette surface.
- Agrandissement progressif par modules adjacents de 10 × 10 cases, débloqués uniquement par le gameplay ; représenter les extensions à l'aide de coordonnées de modules et de règles de placement explicites. Le coût et les conditions seront équilibrés lors du prototypage.
- Prévoir une zone d'arrivée sûre, des ressources de départ suffisantes et un emplacement pour le futur bateau.
- Garantir une génération ou composition cohérente des rivages, des angles et des raccords de terrain après expansion, sans écraser les constructions existantes.
- Distinguer identité du personnage, inventaire et compétences personnels, état partagé de l'île, coffres personnels/collectifs et droits d'accès. Les contributions et dépenses collectives doivent être traçables.
- Invitations par code révocable, rôles propriétaire/membre/visiteur et permissions granulaires (construire, récolter, utiliser les coffres, inviter, gérer). Appliquer les limites de capacité côté serveur.
- Prévoir confirmation forte pour toute suppression, révocation des invitations et stratégie documentée de récupération. Ne pas permettre aux visiteurs de modifier l'île sans autorisation.

La progression hors ligne doit être calculée à partir d'un temps de référence serveur et d'états persistés lorsque nécessaire : aucune simulation permanente d'une île vide n'est exigée. Les cultures et machines ne doivent pas pénaliser injustement une absence ; éviter notamment les pertes irréversibles imposées par la déconnexion.

## 5. Monde communautaire

À terme, un petit bateau permettra aux joueurs de quitter leur île pour rejoindre différents espaces communautaires.

Ces espaces pourront notamment proposer :

- Des marchés ;
- Des boutiques ;
- Des zones d'exploration ;
- Des événements communautaires ;
- Des activités de découverte et de collection ;
- Des rencontres entre joueurs ;
- Des échanges commerciaux ;
- Des visites d'îles ;
- Des activités multijoueurs ;
- Des PNJ et des quêtes.

Cette dimension communautaire devra être anticipée dans l'architecture, mais ne devra pas être développée prématurément au détriment de la qualité des îles privées.

Le bateau doit devenir une transition naturelle vers un hub social, des marchés ou des destinations d'exploration. Les îles privées restent l'expérience principale. Prévoir à terme un système de visites avec autorisations, des outils de signalement et de blocage, et une séparation claire des instances privées et publiques. Un marché entre joueurs ne sera ouvert qu'après validation de la sécurité des échanges et de l'équilibre économique.

## 6. Game Design et boucle de gameplay

Chaque système devra participer à une boucle de gameplay cohérente.

Par exemple :

Récolter et cultiver → Transformer et fabriquer → Utiliser ou vendre → Investir dans l'île → Débloquer des métiers, des constructions et des ressources → Explorer, collectionner et personnaliser → Recommencer avec de nouvelles possibilités.

Le joueur doit toujours pouvoir identifier de nouveaux objectifs, sans être constamment guidé par des tâches artificielles.

Il faudra notamment prévoir :

- Des compétences et spécialisations ;
- Une progression des outils ;
- Des recettes de fabrication ;
- Des ressources communes et rares ;
- Des collections ;
- Des succès ;
- Des quêtes ;
- Des récompenses ;
- Des secrets ;
- Des éléments à découvrir ;
- Une économie équilibrée ;
- Des objectifs facultatifs ;
- Une progression non linéaire.

La progression ne devra pas uniquement reposer sur une augmentation numérique des statistiques. Elle devra également permettre de débloquer de nouvelles interactions, mécaniques, possibilités de personnalisation et manières de jouer.

Le gameplay doit pouvoir satisfaire plusieurs profils : agriculteur, artisan, commerçant, décorateur, collectionneur et joueur social. Les spécialisations doivent créer des complémentarités sans empêcher un joueur solo de progresser.

Penser les premières sessions autour de quelques objectifs concrets : planter et récolter, fabriquer un premier objet, aménager une parcelle, puis préparer une extension. Les objectifs de long terme devront reposer sur la variété des projets, les collections, l'amélioration de l'île et les interactions sociales, et non sur la seule accumulation de monnaie.

Les ressources doivent avoir des usages complémentaires et les recettes des coûts compréhensibles. Les temps de production, la rareté et l'automatisation doivent être équilibrés pour préserver l'intérêt des métiers. Aucun retard artificiel ne doit être créé pour inciter à acheter un produit payant.

## 7. Économie du jeu et modèle commercial — Free-to-Play sans Pay-to-Win

### Principes non négociables

L'accès au jeu, le multijoueur, les métiers, les extensions d'île, les systèmes de progression et les mises à jour de gameplay seront gratuits. Le modèle économique reposera exclusivement sur des achats esthétiques facultatifs et le soutien volontaire.

Un joueur gratuit doit disposer des mêmes possibilités mécaniques, des mêmes chances de progression et des mêmes plafonds de puissance, de production et de capacité qu'un joueur payant, à activité et choix de jeu comparables. L'argent réel ne peut ni accélérer ni faciliter l'obtention de ressources, ni donner un avantage commercial, compétitif ou coopératif.

Ne pas vendre : ressources, monnaie de progression, outils plus puissants, bonus d'expérience, accélérateurs, inventaire ou stockage supplémentaire, extensions, machines plus efficaces, priorité dans les files, accès à des zones ou métiers exclusifs, ni abonnements donnant un avantage de gameplay. Exclure les loot boxes payantes, les achats aléatoires, les NFT, les cryptomonnaies et les publicités.

### Économie interne

- Une monnaie de jeu (nom provisoire : pièces d'or) gagnée par les activités, quêtes et ventes.
- Sources de création et de retrait de monnaie documentées : ventes aux PNJ, récompenses, coûts de fabrication, extensions, frais de marché raisonnables et autres dépenses utiles à équilibrer.
- Un marché entre joueurs ultérieurement, avec prix lisibles, historique des transactions, contrôles anti-duplication, validation des échanges côté serveur et suivi de l'inflation.
- Éviter les échanges qui créent ou détruisent des ressources involontairement ; une vente entre joueurs transfère de la valeur existante, hors frais explicitement définis.
- Ne pas introduire de conversion vers de l'argent réel ni de marché officiel de revente contre argent réel.
- Mesurer la progression, les stocks, les prix, les flux économiques et les anomalies à l'aide d'indicateurs anonymisés ou minimisés. Les valeurs d'équilibrage doivent être configurables et testables sans modifier le moteur.

### Boutique cosmétique

Les achats doivent porter sur des produits clairement identifiés, visibles avant paiement et sans avantage fonctionnel :

- Tenues, coiffures, chapeaux, accessoires, apparences d'outils et animations ;
- Mobilier, décorations, apparences de bâtiments et thèmes esthétiques de l'île ;
- Compagnons purement cosmétiques, sans récolte automatique, stockage, bonus ou capacité supplémentaire ;
- Emotes, titres, badges et personnalisations du profil ;
- Collections thématiques saisonnières et packs de décoration.

Un skin, une décoration ou un thème payant ne doit pas modifier les collisions, la surface utilisable, les rendements, les durées ou la capacité d'une construction par rapport à son équivalent gratuit. Les apparences ne doivent pas masquer les informations essentielles aux interactions. Prévoir des cosmétiques gratuits de qualité, gagnés en jouant, pour chaque grande famille de personnalisation.

Les droits cosmétiques premium sont liés au compte, non revendables contre monnaie de progression, ressources ou argent réel, et non transférables entre joueurs au lancement. Les amis peuvent voir les éléments placés sur une île sans recevoir automatiquement le droit de les utiliser ailleurs. Définir les règles de placement, suppression et récupération de ces éléments sur une île coopérative avant leur commercialisation.

### Packs fondateurs et abonnement facultatif

À envisager uniquement lorsque le jeu est suffisamment fonctionnel pour présenter une offre honnête :

- Pack Pionnier : 9,99 € indicatifs ; badge, tenue et décoration.
- Pack Aventurier : 24,99 € indicatifs ; contenu Pionnier, compagnon et thème d'île.
- Pack Légende : 49,99 € indicatifs ; contenu Aventurier, collection décorative et titre fondateur.
- Club de soutien : 4,99 €/mois indicatifs ; cosmétiques, emotes, badge de soutien et personnalisation du profil. Les objets acquis restent acquis après résiliation ; aucune priorité de gameplay.

Ces noms, prix et offres sont des hypothèses à valider, et non des engagements ni des prévisions de revenus. Ne pas créer de rareté artificielle, de pression d'achat, de compte à rebours trompeur ou de renouvellement opaque. Les événements saisonniers doivent rester jouables gratuitement.

### Monnaie premium et paiements

Privilégier les prix directement en euros au lancement pour limiter la complexité. Une monnaie premium séparée (nom provisoire : cristaux) pourra être introduite ultérieurement si elle apporte un bénéfice réel aux joueurs. Elle ne pourra servir qu'aux cosmétiques ; aucune conversion vers l'or ni aucun échange contre des ressources. Dans ce cas, afficher clairement le prix et l'équivalent en argent réel, éviter les lots imposant des soldes inutilisables, et documenter les règles de remboursement.

Anticiper un catalogue data-driven, des identifiants de produits stables, des droits d'utilisation (entitlements) distincts de l'inventaire de gameplay, un historique des achats et une comptabilité des transactions. Une éventuelle intégration de paiement devra passer par un prestataire reconnu et des notifications serveur vérifiées, avec opérations idempotentes, rapprochement des paiements, gestion des remboursements, des erreurs et des litiges. Le client ne doit jamais pouvoir attribuer des droits payants. Ne pas stocker les données de carte bancaire.

Vérifier, avant commercialisation, les obligations de protection des consommateurs, de protection des données, de fiscalité, de transparence des prix, de remboursement, d'abonnement et de protection des mineurs applicables aux marchés visés. Consigner ce qui nécessite une validation juridique externe.

### Viabilité et ordre de développement

Prévoir un budget réaliste pour l'hébergement, la base de données, la bande passante, les assets originaux, le support, la modération, les frais de paiement, les taxes et les mises à jour. Construire des scénarios de revenus et coûts documentés sans présenter les hypothèses comme des résultats garantis.

La monétisation doit être anticipée dans le design des données et la séparation des systèmes, mais la boutique, les paiements, les abonnements et la monnaie premium ne doivent pas être implémentés lors des premières phases. Le jeu doit d'abord être agréable, stable et intéressant sans boutique.

## 8. Direction artistique

Le jeu devra disposer d'une véritable direction artistique identifiable, cohérente et soignée, fondée principalement sur Sprout Lands de Cup Nooble.

L'identité recherchée est chaleureuse, douce, colorée et lisible : un univers de petites îles, de nature, de jardins, de fermes, de constructions artisanales et d'animaux attachants. Le style cozy ne doit pas pour autant manquer de variété ou de profondeur.

Analyse les ressources réellement présentes dans `/assets` avant toute intégration. Identifie les packs Sprout Lands, leurs versions, éventuelles extensions, licences et capacités effectives. Ne présume ni de la présence du pack Premium ni de celle d'un pack UI distinct. Si des ressources Solaria sont encore présentes, ne les supprime pas arbitrairement et ne les utilise pas par défaut : identifie leurs usages existants et propose une migration progressive si nécessaire.

Construis un inventaire exploitable : tilemaps et autotiles, terrains, rivages, eau, végétation, cultures et stades de croissance, animaux, personnages, animations, outils, objets, bâtiments, décorations et interfaces, selon les fichiers effectivement disponibles. Documente les tailles natives, pivots, grilles, directions, durées, transparence, collisions et ressources manquantes.

N'invente pas de sprites, de frames, de chemins ou de capacités absentes du pack. Si un asset nécessaire manque, documente la lacune et propose une création originale ou une ressource compatible dont la licence est vérifiée. Ne mélange pas des packs présentant des échelles, perspectives ou palettes incompatibles.

Une attention particulière devra être portée aux éléments suivants :

- Cohérence du pixel art et respect des dimensions natives des sprites ;
- Palette, contrastes et lisibilité des personnages et ressources ;
- Échelle des personnages et des environnements, cohérence des animations ;
- Composition des décors, profondeur visuelle, ombres et éclairage ;
- Eau animée, rivages, raccords de terrain, végétation et variations environnementales ;
- Effets atmosphériques, particules légères et transitions saisonnières ;
- Cohérence des silhouettes, des apparences et des couches de personnalisation ;
- Interface de jeu en accord avec l'univers graphique.

Le pixel art devra rester net, sans flou involontaire, interpolation inadaptée ou déformation des sprites. Utilise un échantillonnage adapté au pixel art et une mise à l'échelle maîtrisée ; vérifie les artefacts de caméra et de rendu sur différentes tailles d'écran.

Les environnements ne doivent pas ressembler à un simple assemblage répétitif de tiles. Ils doivent donner l'impression d'avoir été conçus et décorés manuellement par un véritable Level Designer. Privilégie la composition naturelle, les variations maîtrisées et des espaces lisibles pour les interactions.

Sprout Lands constitue une base graphique, pas l'intégralité de notre identité. Développe progressivement des éléments originaux : personnages, accessoires, mobilier, thèmes, bâtiments, éléments d'interface, icônes et ambiance sonore. Pour les cosmétiques commerciaux, privilégie des créations propres au projet ou des assets dont les droits couvrent explicitement l'usage envisagé ; ne revends pas les fichiers du pack.

Aucun élément temporaire ou visuellement incohérent ne devra être présenté comme une fonctionnalité terminée.

## 9. Game Feel et niveau de finition

Le Game Feel constitue une priorité absolue du projet.

Chaque action du joueur doit produire un retour visuel, sonore ou mécanique satisfaisant.

Par exemple :

- Les déplacements doivent être fluides et naturels.
- Les arbres doivent réagir lorsqu'ils sont frappés.
- Les cultures doivent réagir lors de leur récolte.
- L'eau doit paraître vivante.
- Les objets ramassés doivent posséder des animations adaptées.
- Les outils doivent avoir des animations cohérentes.
- Les interactions, l'utilisation des outils et les erreurs doivent être perceptibles.
- Les ouvertures de menus doivent être fluides.
- Les récompenses doivent être agréables à recevoir.

Utilise intelligemment les animations secondaires, les particules, les effets sonores, l'anticipation, les impacts, les transitions, les interpolations et les retours visuels.

Ces effets ne doivent cependant jamais devenir excessifs ou nuire à la lisibilité.

Chaque mécanique doit être agréable à utiliser, même lorsqu'elle est répétée plusieurs centaines de fois.

La sensation recherchée est relaxante et tactile : petits rebonds lors des récoltes, bruissement de la végétation, reflets sur l'eau, feedback du placement d'objets, transitions douces, sans surcharger l'écran. Les animations doivent correspondre aux états réels du gameplay et rester cohérentes entre clients.

## 10. Un environnement vivant

Le monde ne doit pas sembler figé autour du joueur.

Il devra progressivement intégrer :

- Un cycle jour/nuit ;
- Des saisons ;
- Un système météorologique ;
- Des animations de végétation ;
- Des mouvements de l'eau ;
- Des animaux ;
- Des insectes ;
- Des sons environnementaux ;
- Des variations lumineuses ;
- Des événements naturels ;
- Des comportements propres aux PNJ.

Ces systèmes devront, lorsque cela est pertinent, influencer le gameplay et ne pas être uniquement décoratifs.

La progression temporelle devra être pensée pour un environnement multijoueur persistant, sans pénaliser injustement les joueurs lorsqu'ils se déconnectent.

Le temps de croissance et de production doit reposer sur l'état et le temps de référence serveur, avec un comportement explicite lors d'un redémarrage ou d'une absence. Les saisons et la météo doivent encourager la variété, non créer des obligations de connexion ou vendre des solutions à des contraintes artificielles. Les règles définitives seront validées par des tests de gameplay.

## 11. Interface utilisateur et expérience joueur

Le jeu étant accessible depuis un navigateur, il est particulièrement important que son interface ne ressemble pas à celle d'un site internet ou d'un dashboard SaaS.

Je souhaite une véritable interface de jeu vidéo.

Il faudra notamment concevoir :

- Un écran titre ;
- Un menu principal ;
- Une sélection et personnalisation du personnage ;
- Un HUD ;
- Une barre d'outils ;
- Un inventaire ;
- Des coffres ;
- Un système de fabrication ;
- Un journal de quêtes ;
- Un arbre de compétences ;
- Une carte ;
- Une interface multijoueur ;
- Un système de dialogue ;
- Un menu de paramètres ;
- Des écrans de chargement ;
- Des interfaces de confirmation.

Toutes les interfaces devront partager un véritable design system propre au jeu.

Les états de survol, de sélection, de désactivation, de chargement et d'erreur devront être soigneusement conçus.

Évite les interfaces génériques générées par IA, les effets de glassmorphism excessifs, les gradients sans justification, les cartes disproportionnées et les composants typiques d'applications web professionnelles.

L'interface doit être immersive, intuitive, lisible et cohérente avec l'univers du jeu.

À terme, prévoir également un catalogue de décorations, un mode construction avec aperçu de placement, une interface d'extension de l'île, un marché et une boutique cosmétique séparée des menus de progression. Le joueur doit pouvoir prévisualiser les achats esthétiques et distinguer clairement les monnaies, les prix réels et les objets déblocables gratuitement. Ne pas utiliser de notifications d'achat agressives ni d'interfaces trompeuses.

La direction artistique de l'interface doit s'appuyer sur Sprout Lands si les ressources UI correspondantes sont présentes et autorisées, puis sur un design system propre au jeu.

## 12. Architecture technique

Le projet devra reposer sur une architecture professionnelle, modulaire, évolutive et maintenable.

Avant toute décision technique importante, analyse l'architecture existante du projet et identifie les éléments déjà fonctionnels.

Ne remplace pas arbitrairement des technologies ou des systèmes existants sans justification.

Il faudra assurer une séparation claire entre :

- Le rendu ;
- La simulation du monde ;
- La logique de gameplay ;
- Les systèmes d'entités ;
- Les collisions ;
- Les entrées utilisateur ;
- Les animations ;
- Le réseau ;
- L'interface utilisateur ;
- La persistance ;
- L'authentification ;
- Les données de configuration ;
- Les outils de développement.

Évite les fichiers monolithiques, les dépendances circulaires, les abstractions inutiles, la duplication de code et les solutions temporaires destinées à devenir permanentes.

Les objets, cultures, recettes, outils, ressources, équipements et autres contenus devront autant que possible être définis à travers une architecture data-driven, permettant d'ajouter du contenu sans modifier inutilement le moteur du jeu.

Séparer également les domaines identité/compte, personnage, monde/île, permissions, inventaire, économie, catalogue cosmétique et droits payants. Utiliser des interfaces simples et adaptées aux besoins réels ; ne pas créer de microservices ni d'infrastructure complexe sans nécessité démontrée. Prévoir une version des données de contenu, des identifiants stables et des références d'assets vérifiées. La stack existante doit être évaluée avant tout choix ou migration ; aucune technologie supplémentaire n'est imposée par ce document.

## 13. Architecture multijoueur

Le multijoueur doit être considéré comme une composante fondamentale du projet dès sa conception, et non comme une fonctionnalité ajoutée ultérieurement à un jeu solo.

Le serveur devra faire autorité sur les actions ayant un impact sur le monde et la progression.

Il faudra notamment anticiper :

- La synchronisation des déplacements ;
- L'interpolation des joueurs distants ;
- La prédiction côté client lorsque nécessaire ;
- La réconciliation avec l'état serveur ;
- Les interactions simultanées ;
- Le partage des ressources ;
- La gestion des inventaires ;
- Les collisions ;
- La reconnexion ;
- Les déconnexions imprévues ;
- La latence ;
- Les pertes de connexion ;
- Les permissions ;
- La duplication d'objets ;
- Les tentatives de triche ;
- Les sauvegardes concurrentes.

Deux joueurs ne doivent pas pouvoir obtenir simultanément une même ressource si celle-ci n'est disponible qu'une seule fois.

Les opérations sensibles devront être validées côté serveur, indépendamment des informations transmises par le client.

Le jeu devra également être conçu pour pouvoir accueillir plusieurs îles simultanément, et non uniquement huit joueurs sur l'ensemble de l'infrastructure.

Les placements de bâtiments, expansions, récoltes, opérations de coffres, transformations, échanges et attribution de cosmétiques doivent être validés côté serveur. Les demandes répétées après reconnexion ou timeout ne doivent pas créer de doublons. Prévoir un cycle de vie des instances (chargement, sauvegarde, déchargement, reprise), un contrôle d'accès systématique et des limites de débit adaptées. L'économie et les possessions premium ne doivent jamais dépendre de données déclarées par le client.

## 14. Persistance et intégrité des données

La perte de progression d'un joueur est considérée comme un problème critique.

Il faudra prévoir une stratégie robuste concernant :

- Les sauvegardes automatiques ;
- Les transactions ;
- Les migrations de données ;
- La gestion des versions ;
- Les sauvegardes de secours ;
- La restauration ;
- La validation des données ;
- Les opérations concurrentes ;
- La reprise après incident ;
- La compatibilité des sauvegardes avec les futures mises à jour.

Le système devra être capable d'évoluer sans obliger systématiquement les joueurs à recommencer leur aventure.

Les secrets, identifiants privés et opérations privilégiées ne devront jamais être exposés dans le client web.

Séparer les sauvegardes de progression, les journaux d'opérations économiques et les droits cosmétiques. Prévoir l'intégrité référentielle, la conservation proportionnée des données et des procédures de restauration qui n'entraînent pas d'attributions multiples ni de pertes injustifiées. Tester la cohérence après crash, retry et migrations.

## 15. Performances et optimisation

Le jeu devra être fluide et réactif sur des ordinateurs disposant de configurations variées.

L'objectif initial sera d'atteindre 60 FPS stables sur une configuration PC de référence à définir, avec une dégradation maîtrisée sur les configurations plus modestes.

Il faudra surveiller et optimiser :

- Les temps de chargement ;
- La consommation mémoire ;
- L'utilisation du CPU et du GPU ;
- Le nombre d'entités affichées ;
- Les textures ;
- Les spritesheets ;
- Le rendu des tilemaps ;
- La fréquence de synchronisation réseau ;
- La bande passante ;
- Les requêtes à la base de données ;
- Les performances du serveur.

Il faudra également prendre en compte les particularités des navigateurs : perte de focus, suspension des onglets, redimensionnement, reconnexion, cache et limitations mémoire.

Les optimisations devront être fondées sur des mesures réelles, et non sur des suppositions.

Mesurer également le coût d'une île active et d'une île vide, les temps de réveil d'instance, la bande passante par joueur et la montée en charge simultanée. Privilégier le chargement à la demande et les mises à jour différentielles lorsque les mesures le justifient.

## 16. Audio et ambiance sonore

Le jeu devra posséder une véritable identité sonore.

Cela inclut :

- Des musiques d'ambiance ;
- Des sons de déplacement adaptés aux surfaces ;
- Des bruitages d'outils ;
- Des sons d'interface ;
- Des sons environnementaux ;
- Des effets de récompense ;
- Des sons liés aux conditions météorologiques ;
- Des variations sonores afin d'éviter la répétition excessive.

Le joueur devra pouvoir régler séparément le volume général, la musique, les effets sonores et les sons d'ambiance.

L'intégration audio devra également respecter les restrictions des navigateurs concernant la lecture automatique.

## 17. Accessibilité et confort de jeu

Un véritable jeu commercial doit prendre en compte le confort des joueurs.

Il faudra progressivement intégrer :

- Des raccourcis clavier personnalisables ;
- Des options graphiques ;
- Un mode plein écran ;
- Des réglages audio ;
- Des options de taille d'interface ;
- Une réduction des effets visuels ;
- Des textes lisibles ;
- Une prise en charge des différentes dispositions de clavier, notamment AZERTY et QWERTY ;
- Une architecture permettant une future prise en charge des manettes ;
- Une architecture de traduction et de localisation.

Les fonctionnalités essentielles ne devront pas dépendre uniquement de la perception des couleurs.

## 18. Licences et propriété intellectuelle

Le projet devra être développé avec une véritable exigence professionnelle en matière de propriété intellectuelle.

Tous les assets, sprites, musiques, effets sonores, polices, bibliothèques et dépendances devront disposer de licences compatibles avec l'exploitation commerciale envisagée.

Il faudra notamment :

- Vérifier les licences des ressources utilisées.
- Conserver les documents de licence.
- Identifier les obligations d'attribution.
- Vérifier les restrictions de redistribution des assets, notamment lorsqu'ils sont accessibles depuis un navigateur.
- Documenter la provenance des ressources.
- Éviter les éléments appartenant à d'autres jeux.
- Ne pas intégrer de ressources dont les droits sont incertains.

Maintiens un registre des ressources tierces et de leurs licences.

Ne considère jamais qu'une ressource est librement exploitable commercialement simplement parce qu'elle est accessible sur Internet ou qu'elle a été achetée.

Vérifie précisément la licence de la version de Sprout Lands réellement utilisée, ainsi que celle des extensions, packs UI et éventuelles ressources Solaria conservées. Ne suppose pas qu'une version gratuite autorise une exploitation commerciale. Vérifie que le rendu dans un navigateur et la vente de cosmétiques intégrés au jeu sont compatibles avec les droits acquis ; en cas d'incertitude, suspend l'intégration commerciale de l'asset concerné jusqu'à clarification.

Conserve un registre de provenance (pack, auteur, version, licence, preuve d'achat si applicable, modifications, attribution, usages et restrictions). Ne distribue pas les archives sources, spritesheets de travail ou packs complets comme produits autonomes. Le fait qu'un asset soit livré au navigateur impose d'examiner les restrictions de redistribution, sans prétendre qu'un asset côté client peut être rendu inaccessible à toute extraction.

## 19. Outils internes de développement

Comme dans un véritable studio, nous devons disposer d'outils internes permettant de développer, tester et équilibrer efficacement le jeu.

Il faudra progressivement mettre en place :

- Un visualiseur de sprites ;
- Un visualiseur d'animations ;
- Un inspecteur d'entités ;
- Un éditeur de cartes ;
- Un inspecteur de collisions ;
- Un catalogue d'objets ;
- Un outil de test des particules ;
- Un outil de test des effets sonores ;
- Un simulateur de conditions réseau ;
- Un moniteur de performances ;
- Des commandes de débogage ;
- Des outils de test des inventaires et de l'économie.

Ces outils devront être séparés du jeu destiné aux joueurs, protégés et accessibles uniquement dans les environnements appropriés.

Prévoir notamment un visualiseur dédié aux sprites et animations réellement présents dans Sprout Lands, un aperçu des raccords de terrain et des modules d'expansion, un simulateur de croissance et de production hors ligne, et des outils de contrôle des flux économiques. Si des outils existent déjà (par exemple une page /dev/animations), les auditer et les réutiliser plutôt que les dupliquer. Les outils de paiement ne seront ajoutés qu'au moment de développer la monétisation.

## 20. Assurance qualité

Une fonctionnalité qui fonctionne dans des conditions idéales n'est pas nécessairement une fonctionnalité terminée.

Chaque système devra être testé dans des conditions normales, inhabituelles et dégradées.

Les tests devront notamment couvrir :

- La logique métier ;
- Les interactions multijoueurs ;
- La persistance ;
- Les erreurs réseau ;
- Les actions simultanées ;
- Les permissions ;
- Les performances ;
- Les différents navigateurs compatibles ;
- Les régressions après modification.

Les fonctionnalités critiques devront disposer de tests automatisés adaptés.

Il faudra également prévoir des tests de charge reproduisant plusieurs îles accueillant chacune jusqu'à huit joueurs.

Ne déclare jamais une fonctionnalité testée si aucun test correspondant n'a réellement été exécuté.

Inclure des scénarios d'acceptation spécifiques : arrivée sur l'île de départ, raccord d'une extension, coopération à huit joueurs, récolte concurrente, déconnexion du propriétaire, réactivation d'une île vide, sauvegarde et restauration, progression hors ligne et absence d'avantage mécanique payant.

Lors de la future intégration commerciale, tester les droits d'achat, doublons de notifications de paiement, remboursements, révocation des droits concernés, tentatives de falsification et absence de conversion entre premium et économie de progression. Comparer les règles mécaniques des comptes gratuits et payants.

## 21. Méthodologie de développement

Le développement devra être progressif, organisé et maîtrisé.

Nous ne chercherons pas à développer l'intégralité du jeu en une seule fois.

Chaque étape devra s'appuyer sur des fondations solides et validées.

Avant d'implémenter une fonctionnalité importante :

1. Analyse le code et les systèmes existants.
2. Identifie les dépendances et contraintes.
3. Définis l'approche technique.
4. Anticipe les cas particuliers.
5. Implémente la fonctionnalité.
6. Teste son fonctionnement.
7. Corrige les problèmes identifiés.
8. Documente les décisions importantes.

Ne réécris pas inutilement les systèmes existants.

Ne crée pas de fonctionnalités hors périmètre sans justification.

Ne masque pas les problèmes avec des données fictives, des comportements simulés ou des correctifs superficiels.

Maintiens progressivement un Game Design Document, une documentation technique, un registre des décisions architecturales et une roadmap de production à jour.

## 22. Roadmap de production et périmètre initial

Les phases suivantes constituent une proposition de séquençage à confronter à l'audit initial. Une phase déjà réalisée ne doit pas être recommencée sans raison. Chaque phase doit avoir des livrables jouables, des critères d'acceptation, des tests exécutés et un périmètre explicite.

### Phase 1 — Fondations et audit
Audit du dépôt, cartographie des assets Sprout Lands, licences, architecture cible, environnement de développement, authentification, persistance et fondations réseau. Définir les budgets de performance et les conventions de contenu.

### Phase 2 — Monde et personnage
Île 10 × 10, océan, rivages, caméra, déplacements, collisions, animations, interactions, création unique de l'île, sauvegarde et reconnexion. Valider le multijoueur natif et la réactivation d'une île déchargée.

### Phase 3 — Boucle fondamentale (vertical slice)
Inventaire, barre d'outils, récolte, culture, artisanat, premières recettes, effets visuels et sonores. Un joueur doit pouvoir réaliser une boucle de gameplay complète, agréable et persistante. Tester les interactions simultanées et l'absence de duplication.

### Phase 4 — Construction et expansion
Placement, déplacement et retrait d'objets, bâtiments, décoration, modules d'extension et permissions collectives. Valider la sauvegarde, les raccords, les collisions et la coopération à huit joueurs.

### Phase 5 — Progression
Métiers, compétences, recettes, collections, quêtes et succès. Développer une progression non linéaire et des cosmétiques gratuits.

### Phase 6 — Économie interne
Monnaie gratuite, ventes aux PNJ, sources et dépenses de monnaie, équilibrage, journal des transactions. Introduire les échanges entre joueurs uniquement après les tests d'intégrité et de sécurité ; le marché public attendra si le hub n'est pas prêt.

### Phase 7 — Élevage et automatisation
Animaux, production, pêche et autres activités complémentaires selon les priorités validées, machines, transformations et gestion hors ligne. Équilibrer les synergies sans rendre obsolètes les actions manuelles.

### Phase 8 — Communauté
Bateau, hub, visites d'îles, marché public, événements, interactions sociales et modération. Préserver la stabilité des îles privées.

### Phase 9 — Polish, validation et lancement
Améliorations de l'UX, audio, direction artistique originale, accessibilité, équilibrage, sécurité, tests de charge, télémétrie minimale et déploiement. Valider que le jeu est intéressant sans monétisation.

### Phase commerciale — distincte du cœur du jeu
Une fois le jeu suffisamment abouti et l'audience testée, développer progressivement la boutique cosmétique et, si cela se justifie, les packs fondateurs puis le soutien mensuel. Valider les licences, la conformité, les droits d'achat, les remboursements, l'économie et la viabilité avant ouverture des paiements.

Les phases ne signifient pas que la qualité, les tests, les licences ou le multijoueur doivent attendre leur fin : ces exigences s'appliquent dès la première ligne de code. Le premier objectif jouable est la boucle fondamentale de la phase 3, avec la qualité d'un véritable vertical slice ; ne pas implémenter prématurément le hub, le marché mondial, les paiements ou des dizaines de systèmes secondaires.

## 23. Définition d'une fonctionnalité terminée

Une fonctionnalité sera considérée comme terminée uniquement si :

- Elle fonctionne réellement.
- Elle respecte la direction artistique.
- Elle est agréable à utiliser.
- Elle est compatible avec le multijoueur lorsqu'il est concerné.
- Elle possède les retours visuels et sonores nécessaires.
- Elle gère correctement ses erreurs.
- Elle respecte les permissions.
- Elle est suffisamment performante.
- Elle ne provoque pas de régressions connues.
- Elle est maintenable.
- Elle a été testée.
- Elle ne contient pas de placeholder injustifié.

Nous devons privilégier la qualité à la quantité.

Pour les fonctionnalités payantes éventuelles, ajouter une validation explicite de l'absence de tout avantage mécanique direct ou indirect et de la transparence des prix, des droits et des conditions. Une interface cosmétique fonctionnelle ne doit jamais masquer un paiement fictif présenté comme réel.

## 24. Première mission

Avant de développer davantage de fonctionnalités, commence par analyser intégralement le projet existant, son architecture, ses dépendances, ses assets et ses systèmes déjà implémentés.

Établis ensuite :

- Un audit technique ;
- Les forces et faiblesses du projet ;
- Les éventuelles dettes techniques ;
- Les risques architecturaux ;
- Les systèmes manquants ;
- Les priorités de développement ;
- Une architecture cible ;
- Une roadmap progressive ;
- Les critères de validation de chaque étape.

Distingue clairement ce qui existe déjà, ce qui est partiellement fonctionnel et ce qui reste à développer.

Nous construirons ensuite le jeu étape par étape, en privilégiant systématiquement la cohérence, la qualité et la pérennité.

Pour cette première mission, produis notamment :

- Une cartographie du dépôt, des dépendances, de la stack réellement en place et des commandes de lancement/test ;
- Un inventaire des assets Sprout Lands et des éventuelles ressources Solaria encore utilisées, avec lacunes, licences et proposition de migration si nécessaire ;
- Une analyse de compatibilité des mécaniques existantes avec le Cozy Skyblock et une liste de ce qu'il faut conserver, adapter, reporter ou supprimer avec justification ;
- Une proposition de modèle de données séparant compte, personnage, île, modules de terrain, droits d'accès, inventaires, recettes, progression, économie et futurs droits cosmétiques ;
- Une analyse des risques : concurrence, persistance hors ligne, reprise serveur, duplication, économie, coûts d'infrastructure et licences ;
- Une roadmap priorisée avec dépendances, critères d'acceptation et périmètre du premier vertical slice ;
- Un registre des hypothèses et des décisions qui restent à valider.

Ne considère pas une fonctionnalité existante comme terminée sans preuve. Exécute les vérifications non destructives disponibles et indique précisément les commandes et résultats ; distingue ce qui a été constaté dans le code, testé réellement, ou simplement recommandé.

Cette mission est une mission d'audit et de planification. Ne lance pas une réécriture complète, ne supprime pas d'assets, ne change pas de stack, ne déploie pas de service ni n'intègre de paiement réel. Propose les changements structurels avec leurs justifications avant de les engager dans les étapes suivantes. Si le projet est vide ou si un asset manque, indique-le et adapte l'audit sans inventer l'existant.

## Philosophie générale

Ne développe pas un site internet qui contient un jeu vidéo.

Développe un véritable jeu vidéo dont le navigateur web constitue simplement la plateforme d'exécution.

Chaque décision devra être prise avec le même niveau d'exigence que dans un véritable studio indépendant préparant la commercialisation de son jeu.

Notre objectif n'est pas de donner l'illusion d'un jeu terminé, mais de construire progressivement un jeu qui mérite réellement de l'être.

Nous voulons que les joueurs reviennent parce qu'ils aiment leur île, leurs créations et les moments partagés, et non parce que le jeu les contraint à se connecter ou à payer. L'argent réel doit permettre d'exprimer son identité et de soutenir le développement, jamais d'acheter de la progression.
