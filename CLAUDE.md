# Conventions

Code et commentaires en anglais. Textes affichés en français simple, au féminin pour la cliente et
la vendeuse. Voir README.md pour lancer et vérifier.

## Règles à ne pas casser

- **Stock** : toujours par `StockService`, avec un `UPDATE` conditionnel. Jamais lire puis écrire.
- **Argent** : prix calculé par le serveur. Tout changement d'état d'un paiement passe par
  `PaymentsService`, avec la commande verrouillée. `settle` est la seule entrée vers « payé ».
- **Accès** : la boutique vient de la session (`@MyShop()`), jamais de la requête. Une aide n'accède
  qu'aux routes marquées `@HelpersAllowed()`.
- **« J'ai payé » n'est pas une preuve** : pas d'alerte, pas de stock définitif, pas de vente comptée.
- **Réglages** : la vendeuse choisit librement. On refuse seulement les valeurs impossibles.
- **Temps réel** : le WebSocket dit qu'il y a du nouveau, l'API reste la source. Une nouvelle table
  visible à l'écran a besoin du déclencheur `announce_change`.
- **Redis** : cache et compteurs seulement. Vendre doit marcher sans lui, sauf la connexion.
- Les numéros des clientes sont masqués dans l'administration.
- Aucun secret dans le dépôt : seulement `.env.example`.

## Style

- API : un dossier par domaine, SQL dans `database/migrations`, tests sur de vrais PostgreSQL et
  Redis dans `apps/api/test`.
- Web : composants autonomes, signaux, un store par espace. `liveUpdates` pour suivre une page.
- `npm run format` avant de valider.
