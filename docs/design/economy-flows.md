# Flux de Solins : sources et puits

> Tenu à jour à chaque lot de la phase 6. Dernière mise à jour : lot 6.5 (2026-12-04), contenu 0.26.0. Toutes les valeurs sont des hypothèses de *playtest* (H-35, H-38), réglées dans `packages/content/data` sans toucher au moteur.

Chaque Solin créé ou détruit passe par une écriture du registre en partie double (lot 6.1) : une ligne sur le compte du personnage, la ligne opposée sur un **compte système**. Aucune autre voie ne modifie un solde. L'audit périodique (`auditLedger`) vérifie que chaque solde égale la somme de ses lignes.

## Sources (création de Solins)

| Compte | Origine | Règle | Valeurs (contenu 0.26.0) | Lot |
|---|---|---|---|---|
| `source.merchant` | Vente à la caisse du marchand | Prix de vente × quantité ; outils de départ jamais repris | `economy.json` → `prices` (matières 1 à 5, récoltes 6 à 30, fabriqués 1,25 × leurs entrées) | 6.3 |
| `source.letters` | Récompense d'une lettre | Une fois par lettre, avec ses objets, ou rien | `quests.json` → `solins` : 10 à 25 par lettre, 155 en tout pour les 9 lettres | 6.5 |

## Puits (retrait de Solins)

| Compte | Origine | Règle | Valeurs | Lot |
|---|---|---|---|---|
| `sink.merchant` | Achat au comptoir | Prix fixe × quantité, refusé entier sans assez de Solins ou de place | `economy.json` → `counter` : graines 5 à 25, bûche 8, pierre 4 | 6.4 |
| `sink.extensions` | Part en Solins d'une extension | `base + step × (n − 1)` pour la n-ième extension, avec le coût en objets ; refusée entière sinon. Le registre des modules garde `ledger_entry_id` | `extension-cost.json` → `solins` : 40, 80, 120… | 6.5 |

## Puits en objets (rappel)

Ils ne touchent pas aux Solins mais retirent de la valeur du jeu : recettes (entrées consommées), coût en objets des extensions (bûches, pierres, planches), maison (H-20).

## Garde-fous

- **Pas d'arbitrage** : la validation du contenu refuse tout article du comptoir revendu au moins à son prix, et toute chaîne comptoir → fabrication → caisse rentable (lot 6.2).
- **Rien d'acheté n'est meilleur que ce qui se récolte** : le comptoir vend les mêmes objets, sans variante.
- **Aucune conversion** vers de l'argent réel ou une monnaie premium (CLAUDE.md §7).
- **Plafond** : 10⁹ Solins par personnage ; une source qui le dépasserait est refusée entière (`too-rich`).
- **Comptes de test** : `source.test-grant` n'existe que dans les tests automatisés.

## Suivi

Tableau de bord interne (lot 6.6) : `pnpm devtools`, puis `http://127.0.0.1:5190/economy.html`.

## À venir

- 6.7 : simulation sur joueurs synthétiques ; seuil E6-5 (au plus ×2 de masse monétaire entre la 10e et la 20e heure).
