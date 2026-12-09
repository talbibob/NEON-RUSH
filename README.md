# Voie 9

Course de métro en 3D (HTML / CSS / JavaScript, rendu three.js) avec trois modes et un classement.

## Lancer

Il faut Node.js 18 ou plus. Aucune installation de paquet n'est nécessaire.

```
npm start
```

Puis ouvre http://localhost:3000. Le port se change avec `PORT=8080 npm start`.

Le jeu charge three.js (r160) et la police Archivo depuis un CDN : il faut donc une connexion internet côté navigateur.
Pour tout héberger toi-même, télécharge `three.module.js` dans `public/js/vendor/` et change l'adresse dans l'`importmap` de `public/index.html`.

## Modes

- **Course libre** : ramasse les pièces (10 points chacune) et va le plus loin possible. Score = mètres + pièces × 10.
- **Zéro pièce** : les pièces rouges sont des pièges, en toucher une termine la course. Score = mètres. Il existe toujours un chemin sans pièce.
- **Duel en ligne** : deux vrais joueurs, même piste (même graine). Partie rapide ou salon privé avec un code à 4 lettres. Si l'un tombe, l'autre gagne en le dépassant. Un abandon ou une déconnexion donne la victoire à l'autre.
- **Classement** : un onglet par mode (course libre, zéro pièce), un meilleur score par nom. Stocké dans `data/leaderboard.json`. Si le serveur est injoignable, les scores restent sur l'appareil.

## Commandes

| Action | Clavier | Mobile |
|---|---|---|
| Changer de voie | ← → ou Q D | glisser à gauche / droite |
| Sauter | ↑, W, Z ou espace | glisser vers le haut |
| Glisser | ↓ ou S | glisser vers le bas |
| Pause | Échap ou P | bouton pause |

Un choc de côté contre un train fait trébucher (on revient dans la voie) ; deux trébuchements en 4 secondes ou un choc de face terminent la course.

## Structure

```
server/server.js      serveur HTTP + WebSocket + classement (sans dépendance)
public/index.html     écrans et interface
public/css/style.css  style
public/js/track.js    génération déterministe de la piste (graine partagée en duel)
public/js/game.js     scène 3D, personnage, physique, collisions
public/js/main.js     menus, modes, duel, classement, commandes
public/js/net.js      client WebSocket
public/js/audio.js    sons synthétisés (aucun fichier audio)
public/js/leaderboard.js
data/                 classement enregistré
```

## Mise en ligne

Derrière un proxy HTTPS (nginx, Caddy…), fais suivre aussi les connexions WebSocket de `/ws` vers le serveur Node.
Le client choisit automatiquement `wss://` quand la page est servie en HTTPS.

## Limites connues

Le score envoyé au classement est calculé côté navigateur : le serveur refuse les valeurs absurdes et limite le rythme des envois, mais ne rejoue pas la partie. Pour un classement à enjeu, il faudrait valider les courses côté serveur.
