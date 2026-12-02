# Mon Budget — installer les comptes et la synchronisation Google Sheets

Ce guide met en place :

- une **connexion par identifiant et mot de passe** pour chaque utilisateur ;
- **un classeur Google Sheets par utilisateur**, avec la même structure que « Gestion de Budget » ;
- une **synchronisation dans les deux sens** : chaque saisie dans l'application est écrite dans le classeur,
  et chaque modification faite dans le classeur apparaît dans l'application (en moins de 30 secondes,
  et dès qu'on revient dans l'application).

Durée : environ 10 minutes. Tout se fait avec votre compte Google, sans frais.

---

## 1. Créer le classeur d'administration

1. Ouvrez [Google Sheets](https://sheets.google.com) et créez un classeur vide.
2. Nommez-le par exemple **Mon Budget — Administration**.
   Ce classeur contiendra la liste des utilisateurs. Ne le partagez avec personne.

## 2. Ajouter le script

1. Dans ce classeur : **Extensions › Apps Script**.
2. Effacez le contenu de `Code.gs` et collez-y tout le contenu du fichier [`Code.gs`](Code.gs).
3. Cliquez sur ⚙️ **Paramètres du projet**, cochez **Afficher le fichier manifeste « appsscript.json »**.
4. Revenez à l'éditeur (‹ › Éditeur), ouvrez `appsscript.json` et remplacez son contenu par celui du
   fichier [`appsscript.json`](appsscript.json). Adaptez `timeZone` si besoin (`Europe/Paris`, …).
5. Enregistrez (💾).

## 3. Installer

1. Dans la barre du haut de l'éditeur, choisissez la fonction **installer**, puis **Exécuter**.
2. Google demande une autorisation : **Examiner les autorisations**, choisissez votre compte.
   Comme le script est le vôtre et non publié, Google affiche « Google n'a pas validé cette application » :
   cliquez sur **Paramètres avancés › Accéder à Mon Budget (non sécurisé)**, puis **Autoriser**.
3. Après quelques secondes, le **Journal d'exécution** affiche « Installation terminée » et « Exécution terminée ».
   Le classeur contient maintenant un onglet **Utilisateurs**, et votre Drive un dossier
   **Mon Budget — fichiers des utilisateurs**.
4. Rechargez le classeur : un menu **Mon Budget** apparaît.

## 4. Publier le serveur

1. Dans l'éditeur : **Déployer › Nouveau déploiement**.
2. Type (⚙️) : **Application Web**.
   - Exécuter en tant que : **Moi**
   - Qui a accès : **Tout le monde**
3. **Déployer**, puis copiez l'**URL de l'application Web** (elle se termine par `/exec`).

« Tout le monde » signifie que l'application peut joindre le serveur sans compte Google ;
les données restent protégées par l'identifiant et le mot de passe de chaque utilisateur.

## 5. Brancher l'application

Ouvrez le fichier `budget-app/config.js` du dépôt GitHub (crayon ✏️ pour le modifier) et collez l'URL :

```js
window.BUDGET_CONFIG = {
  serverUrl: 'https://script.google.com/macros/s/…/exec',
};
```

Enregistrez (« Commit changes »). Une à deux minutes plus tard, l'application publiée sur GitHub Pages
demande une connexion à l'ouverture.

Sans cette étape, l'application fonctionne toujours sans compte ; chacun peut aussi se connecter depuis
**Réglages › Compte › Se connecter** en saisissant lui-même l'adresse du serveur.

## 6. Créer un compte utilisateur

Dans l'onglet **Utilisateurs**, sur une nouvelle ligne :

| Colonne | À saisir |
|---|---|
| Login | l'identifiant, sans espace (ex. `marie`) |
| Nom | le nom affiché dans l'application |
| E-mail Google (facultatif) | l'adresse Gmail de la personne, pour qu'elle puisse ouvrir **son** classeur dans Google Sheets |
| Mot de passe provisoire | un mot de passe temporaire |

Dès que vous validez le mot de passe provisoire, il est **remplacé par une empreinte chiffrée** et la cellule
se vide : il n'est jamais conservé en clair. La case **Actif** se coche et **À changer** aussi.

Puis menu **Mon Budget › Activer les comptes en attente** : le classeur de chaque nouvel utilisateur est créé
dans le dossier « Mon Budget — fichiers des utilisateurs » et partagé avec son e-mail Google s'il est indiqué.
(Sans cette étape, le classeur est créé à la première connexion.)

Transmettez l'identifiant et le mot de passe provisoire à la personne par un moyen privé.
À sa première connexion, l'application lui demande de choisir son propre mot de passe (8 caractères minimum).

### Gérer les comptes

- **Désactiver** un compte : décochez **Actif** (la session en cours est refusée à la synchronisation suivante).
- **Mot de passe oublié** : saisissez un nouveau mot de passe provisoire dans la colonne correspondante.
- **Supprimer** un compte : supprimez la ligne ; le classeur de la personne reste dans votre Drive.

## 7. Reprendre des données existantes

Après la première connexion, deux possibilités :

- si des opérations ont déjà été saisies sur ce téléphone sans compte, l'application propose de les
  **envoyer dans le classeur** ;
- sinon, **Réglages › Restaurer** avec un fichier de sauvegarde (`.json`), ou **Historique › Importer un mois**
  depuis un classeur Excel : tout est ensuite écrit dans le classeur Google Sheets.

---

## Structure du classeur d'un utilisateur

| Onglet | Contenu |
|---|---|
| **Novembre 2026**, **Octobre 2026**, … (un par mois) | les dépenses du mois : Catégorie, Libellé, Montant, Récurrent?, Terminé, Opération (date), Fin, Note. La ligne « Solde Précédent » porte le report du mois précédent (positif = déficit, négatif = excédent). |
| **Revenus** | Origine, Libellé, Montant, Terminé, Image, **Mois**, Récurrent?, Opération, Fin, Note |
| **Catégories** | Type (Dépense / Revenu), Nom, Icône, Couleur, Budget mensuel |
| **Mois** | Mois, Clôturé, Prévision |
| **Réglages** | jour de paye, devise, report du solde, … |

Ce sont les colonnes de « Gestion de Budget », complétées de quelques colonnes à droite. Le nom des onglets
de mois comprend l'année pour distinguer novembre 2025 de novembre 2026.
Une colonne **ID**, masquée, relie chaque ligne à l'application : ne la modifiez pas.

**Ajouter une opération dans Google Sheets** : ajoutez une ligne dans l'onglet du mois (dépense) ou dans
**Revenus** en indiquant le **Mois** (ex. `Novembre 2026`). Une catégorie inconnue est créée automatiquement.
Un nouveau mois s'ajoute en créant un onglet nommé `Mois Année` (ex. `Décembre 2026`) avec la ligne d'en-tête.

## Sécurité : ce qu'il faut savoir

- Les mots de passe sont stockés sous forme d'empreinte salée (SHA-256 répété 1 000 fois), jamais en clair.
  Le mot de passe provisoire peut rester visible dans l'historique des versions du classeur d'administration :
  c'est pourquoi il doit être changé à la première connexion.
- Après 5 essais erronés, un identifiant est bloqué 15 minutes. Une session dure 30 jours ; « Se déconnecter »
  efface les données de l'appareil.
- Dans l'application, chacun ne voit que ses données. En revanche, **vous, propriétaire du Drive, avez accès
  à tous les classeurs** : prévenez les utilisateurs.
- Si la même opération est modifiée en même temps dans l'application et dans le classeur, la dernière
  enregistrée l'emporte pour ce mois.
- Hors connexion, l'application continue de fonctionner ; les modifications sont envoyées au retour du réseau.

## Mettre à jour le script plus tard

Collez la nouvelle version de `Code.gs`, puis **Déployer › Gérer les déploiements › ✏️ › Version : Nouvelle
version › Déployer**. L'URL ne change pas.
