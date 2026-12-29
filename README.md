# Boutique live

Vendre pendant un live TikTok : la cliente ouvre le lien de la boutique, choisit la couleur, la
taille et la quantité, puis paie tout de suite. L'argent va directement à la vendeuse.

- `apps/api` : NestJS, PostgreSQL, Redis, WebSocket, photos sur un stockage S3
- `apps/web` : Angular, pour la cliente, la vendeuse, son aide et l'administration

## Démarrer

Il faut Node 22.22.3 ou plus récent, et Docker.

```bash
npm install
cp apps/api/.env.example apps/api/.env
docker compose up -d
npm run migrate
npm run seed      # boutique de démonstration, facultatif
npm run dev:api   # dans un terminal
npm run dev:web   # dans un autre
```

| Qui            | Adresse                                    | Connexion                     |
| -------------- | ------------------------------------------ | ----------------------------- |
| Cliente        | <http://localhost:4200/b/awa-couture>      | aucune                        |
| Vendeuse       | <http://localhost:4200/vendeuse/connexion> | 77 000 00 10                  |
| Administration | <http://localhost:4200/vendeuse/connexion> | 77 000 00 99 (`ADMIN_PHONES`) |

En développement, le code de connexion s'affiche dans la console de l'API, sauf avec Relayio. Le lien Wave de la
démonstration est faux : remplacez-le par le vôtre pour essayer un vrai paiement.

### Essayer depuis un téléphone

Le téléphone doit être sur le même Wi-Fi. Mettez l'adresse de l'ordinateur dans `apps/api/.env`,
par exemple `WEB_URL=http://192.168.1.20:4200`, relancez l'API, puis démarrez l'interface ainsi :

```bash
cd apps/web && npx ng serve --host 0.0.0.0
```

Ouvrez ensuite cette adresse sur le téléphone **et** sur l'ordinateur : avec `localhost`, les
commandes seraient refusées.

## Partager la boutique

Chaque boutique a une adresse fixe, `/b/<boutique>`. Dans le mode live, « Partager » permet de copier
le lien, de montrer le QR code en grand (par exemple avec le second téléphone, devant la caméra) ou
d'enregistrer une image à imprimer avec le logo, le nom, le QR code et l'adresse. Le QR code utilise
l'adresse ouverte dans le navigateur : ne l'imprimez qu'avec l'adresse définitive du site.

## Installer la boutique sur l'écran d'accueil

Dans « Boutique », la vendeuse peut installer son espace sur son téléphone, avec le nom, la couleur
et le logo de sa boutique. La page cliente reste un simple lien. Les téléphones ne l'acceptent qu'en
HTTPS (ou avec `localhost`) : l'installation n'est donc pas proposée depuis l'adresse Wi-Fi.

`apps/web/public/app-worker.js` garde seulement les fichiers de l'application, dans la version
construite avec `ng build`. Le stock, les commandes et les paiements viennent toujours du serveur.

## Le paiement

1. La vendeuse ajoute ses moyens de paiement : un lien, un QR code ou un numéro (Wave, Orange
   Money, Mixx by Yas, autre). Aucun accès développeur, aucun agrégateur.
2. L'article est réservé dès la commande (10 minutes au départ).
3. La cliente paie, revient et touche « J'ai payé ».
4. La vendeuse tape le montant reçu ou la fin du numéro, puis confirme la commande trouvée. Elle
   peut aussi en confirmer plusieurs d'un coup.

Contre les faux « J'ai payé » : aucune alerte, annulation automatique sans argent reçu (3 heures au
départ), une seule commande en attente pour une nouvelle cliente (trois si elle a déjà payé une
fois), et blocage d'un numéro après deux faux paiements. La vendeuse règle ces durées librement.
Si l'argent arrive après l'annulation, la commande reste confirmable.

Contre le blocage du stock : au plus 50 commandes en attente par connexion internet et par boutique
(réglable dans l'administration, les clientes déjà connues ne sont pas concernées), et un
avertissement dans « Commandes » quand une nouvelle cliente réserve beaucoup de pièces.

Changer le lien, le numéro ou la clé qui reçoit l'argent demande un code WhatsApp, sauf dans les
10 minutes après la connexion. La vendeuse est ensuite prévenue dans son espace et par WhatsApp.

À savoir : le montant est ajouté au lien Wave avec `?amount=`. Wave ne documente pas ce paramètre.
S'il est ignoré, la cliente tape le montant affiché.

## Le temps réel

Chaque page ouverte garde un WebSocket sur `/api/ws`. PostgreSQL annonce les changements au moment
où ils sont enregistrés (`announce_change` dans la migration), et chaque serveur prévient ses
pages. Après une coupure, la page se reconnecte et relit tout. Sans WebSocket, elle se met à jour
toutes les 5 secondes.

## Vérifier

```bash
npm test          # l'API utilise la base boutique_test, qui est vidée
npm run lint
npm run build
```

## Mettre en production

- **Envoi des codes** : mettez `MESSAGE_DRIVER=relayio`, `RELAYIO_API_KEY` et `RELAYIO_INSTANCE_ID`
  pour les envoyer par WhatsApp avec Relayio. L'API refuse de démarrer en production sans cela.
  Surveillez la session dans la console Relayio : si le numéro est déconnecté, l'API ne le voit pas.
- Servez `apps/web/dist/web/browser` et `/api` sur le même domaine, en HTTPS. Le proxy doit laisser
  passer les WebSocket de `/api/ws` et limiter les connexions par adresse.
- Servez `index.html` et `app-worker.js` avec `Cache-Control: no-cache`, et `index.html` pour toute
  adresse qui n'est pas un fichier.
- `TRUST_PROXY` : le nombre de proxys devant l'API. S'il est faux, les limites par connexion ne
  protègent plus, ou comptent toutes les clientes ensemble.
- Changez `APP_SECRET` et tous les mots de passe, et sauvegardez PostgreSQL et le stockage.
- Lancez `npm run migrate:prod -w api` avant chaque nouvelle version.

## Pas encore fait

Les livreurs. Pour l'instant, la vendeuse marque elle-même ses commandes « Livrée ».
