# Registre des risques

> Mis à jour : 2026-11-30 (audit initial). Probabilité et impact : Faible / Moyen / Élevé. Chaque risque a une mitigation concrète et une échéance ; il est revu à chaque fin de phase.

| # | Risque | Catégorie | Prob. | Impact | Mitigation | Échéance |
|---|---|---|---|---|---|---|
| R1 | Redistribution involontaire des packs sous licence (le dépôt est **public** : un `git add -f`, un atlas commité ou un artefact de CI suffirait) | Licences | Moyen | Élevé | ADR 0002 (`assets/` ignoré, définitif) ; atlas et sorties de build jamais versionnés ; aucune CI publique avec les packs ; contrôle automatique en CI rejetant tout fichier image ou audio hors des dossiers autorisés | Immédiat, puis continu |
| R2 | Assets Early Access et audio sans licence formelle | Licences | Élevé | Élevé | Statut « suspendu » pour le public ; demande écrite à l'autrice ; plan B (création originale) | Avant la phase 3 |
| R3 | Fichiers locaux issus des versions gratuites plutôt que des archives Premium | Licences | Faible | Moyen | Factures Premium détenues (2026-11-30) ; reste à comparer les empreintes des fichiers « Basic/Free » avec l'archive Premium d'origine | Phase 1 |
| R4 | Polices sans accents : interface française impossible | Art / localisation | Certain | Moyen | Extension des glyphes (licence modifiable) ou police OFL ; contrôle de couverture au build | Avant la phase 3 |
| R5 | Absence de personnalisation modulaire : cosmétiques et identité du personnage bloqués | Art | Certain | Élevé | Conception « paper doll » en phase 5 ; production d'art originale budgétée | Phase 5 |
| R6 | Identité sonore inexistante | Audio | Certain | Élevé | Piste audio dédiée ; banques sous licence vérifiée ou composition originale | Avant la phase 3 |
| R7 | Duplication d'objets (concurrence, réémission après reconnexion, crash pendant la sauvegarde) | Intégrité | Moyen | Élevé | Écrivain unique, checkpoint atomique, idempotence (ADR 0004) ; tests de propriété et de crash | Phases 1–3 ; **mitigation validée par l'essai 1.3** (0 duplication, y compris au crash) |
| R8 | Perte de progression (crash, migration défectueuse, restauration ratée) | Persistance | Moyen | Élevé | Niveaux de durabilité, PITR, instantanés avant migration, restauration testée chaque mois, documents de référence par version | Phase 1 puis continu |
| R9 | Progression hors ligne incohérente (horloge client, redémarrages, changements de règles de croissance) | Simulation | Moyen | Moyen | Horloge serveur UTC, fonctions pures testées avec horloge simulée, version du contenu dans les documents | Phases 2–3 |
| R10 | Choix technologique inadapté (rendu, UI, serveur de jeu) découvert tard | Technique | Moyen | Élevé | Spikes mesurés en phase 1 avant engagement ; logique isolée des frameworks | Phase 1 |
| R11 | Comportement des navigateurs : onglet suspendu, autoplay, mémoire, focus | Technique | Élevé | Moyen | Resynchronisation au retour de visibilité, déverrouillage audio, budgets mémoire, tests Playwright multi-navigateurs | Phases 2–3 |
| R12 | Coûts d'infrastructure (salles actives, WebSocket, base, sauvegardes) supérieurs aux prévisions | Économie du projet | Moyen | Moyen | Îles vides déchargées, mesures de coût par île en phase 2, scénarios budgétaires documentés | Phase 2 |
| R13 | Inflation ou exploitation de l'économie interne | Game design | Moyen | Moyen | Registre en partie double avec sources et puits, simulation, télémétrie agrégée, échanges entre joueurs différés | Phase 6 |
| R14 | Abus réseau (spam de messages, triche de position, accès sans permission) | Sécurité | Élevé | Moyen | Validation par schéma, limites de débit, vérifications de distance et de vitesse, permissions côté serveur | Phase 2 puis continu |
| R15 | Périmètre trop ambitieux au regard des moyens (« MMO social ») | Production | Élevé | Élevé | *Vertical slice* d'abord ; phases avec critères de sortie ; tout système secondaire refusé avant la fin de la phase 3 | Continu |
| R16 | Dépendance à une seule personne et à l'assistance IA (connaissance non documentée) | Production | Moyen | Moyen | ADR, documentation à jour, tests comme spécification, commits atomiques expliqués | Continu |
| R17 | Exigences légales (RGPD, mineurs, consommation, fiscalité) mal anticipées | Légal | Moyen | Élevé | Données minimales dès la conception ; validation juridique externe avant le lancement et la phase commerciale | Phase 9 / commerciale |
| R18 | Ressemblance avec des marques ou jeux tiers (émojis de consoles, nom du jeu) | Propriété intellectuelle | Faible | Moyen | Exclusion des émojis concernés ; recherche d'antériorité sur le nom définitif | Avant toute communication publique |
