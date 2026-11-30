# ADR 0010 — Contenu piloté par les données : JSON validé, références vérifiées, version verrouillée

- Statut : Accepté (implémenté dans `packages/content`, lot 1.5)
- Date : 2026-11-30

## Contexte

CLAUDE.md §6 et §12 demandent un contenu piloté par les données : objets, cultures, recettes, outils. Il doit pouvoir s'enrichir et s'équilibrer sans modifier le moteur.

Les sauvegardes référencent ce contenu par identifiants et enregistrent sa version (modèle de données §1 et §8). Un contenu invalide, ou modifié sans trace, risquerait donc de corrompre des parties existantes.

## Décision

1. **Format** : un fichier JSON par famille dans `packages/content/data/`, et les noms visibles dans `locales/<langue>.json`. Un nom n'est jamais écrit en dur : la clé est `<id>.name`.
2. **Identifiants stables**, préfixés par la famille (`item.carrot`, `crop.carrot`, `recipe.planks`). Ils ne sont jamais renommés après publication ; un retrait passe par une migration explicite.
3. **Validation** :
   - schémas Zod stricts (tout champ inconnu est refusé) ;
   - règles croisées : références, catégories, stades de croissance, tailles de pile, traductions complètes et sans orphelines ;
   - tous les problèmes rapportés en une fois.
   Le contenu est validé au chargement (`loadContent()`) : un serveur ne démarre pas, et un client ne se construit pas, avec un contenu invalide.
4. **Références d'assets** : chaque sprite et chaque animation d'outil est vérifié contre le manifeste du pipeline (`declaredIds`). Cette vérification ne lit aucun pixel, et passe donc en CI sans les packs sous licence.
5. **Version verrouillée** : `data/version.json` porte une version sémantique, et `content.lock.json` l'empreinte du contenu. `pnpm check` échoue si le contenu change sans incrément de version. Convention :
   - **correctif** : réglage d'équilibrage ;
   - **mineure** : ajout ;
   - **majeure** : retrait ou renommage, qui exige une migration des sauvegardes.

## Conséquences

- Équilibrer le jeu consiste à modifier une valeur JSON, incrémenter la version, puis lancer `pnpm content:lock`. Aucun code n'est touché.
- Zod devient la **première dépendance d'exécution** livrée au client et au serveur (MIT, sans dépendance transitive). Il servira aussi à valider les messages réseau.
- Les règles d'économie (sources et puits de monnaie) s'ajouteront à cette validation en phase 6.

## Alternatives écartées

- **Contenu en TypeScript** : typé, mais moins accessible à l'édition et au futur outillage de game design, et il mélange code et données.
- **YAML** : plus lisible, mais il ajoute un analyseur et des ambiguïtés de typage. JSON suffit, puisque les outils internes produiront les éditeurs.
- **Base de données comme source du contenu** : le contenu doit être versionné et relu avec le code ; la base ne stocke que l'état des joueurs.
