# Consulter IAO depuis un poste partagé

Cet exemple Node.js 22+ s’exécute sur le serveur de l’éditeur. Deux boutons proposés dans une caisse, une application de drive ou une interface web représentent deux procédures fictives. Le serveur sélectionne un texte fixe et demande une reformulation à IAO. Le poste continue à fonctionner avec la procédure locale si IAO est indisponible. Une réponse du modèle reste un conseil à présenter en texte simple. Le client ne pilote aucun appareil et ne lit aucun panier, identité, scan, donnée de paiement ou prime.

Le contrat de référence se trouve dans [la documentation de l’API IAO](../../docs/iao-public-api.md). La création, la lecture et l’annulation reprennent l’identifiant de la même opération. Le catalogue et la création utilisent les droits `catalog` et `create`. Le suivi demande `read` et l’annulation demande `cancel`.

## Exécution sur le serveur

L’opérateur configure l’origine HTTPS de son instance dans `IAO_API_ORIGIN`, une clé du projet dans le gestionnaire de secrets du serveur (`IAO_API_KEY`) et un modèle autorisé dans `IAO_API_MODEL`. Ces valeurs ne sont jamais des paramètres de l’écran partagé. Le modèle choisi doit proposer le profil standard en réflexion et en vitesse. Les exemples utilisent la branche d’API en développement. Un appel avec de vrais accès dépend d’une installation activée et peut consommer son budget.

1. Lancer `node examples/commerce/assistant-poste.mjs new-id` et conserver l’UUID dans le dossier d’assistance côté serveur **avant** la demande. L’éditeur associe chaque dossier à son établissement, à sa session et à la procédure choisie. Un UUID ne confère aucun droit.
2. Sur le serveur, exécuter `node examples/commerce/assistant-poste.mjs start UUID caisse` ou remplacer `caisse` par `drive`. Remplacer `UUID` par la valeur conservée. Le catalogue autorisé est consulté avant l’envoi.
3. Pour un dossier `running` ou `unknown`, utiliser `node examples/commerce/assistant-poste.mjs read UUID`. Une lecture `not_found` après un incident ne prouve pas que la première demande a échoué. Conserver l’identifiant et rapprocher à nouveau avec le serveur. Éviter les interrogations automatiques rapprochées.
4. Exécuter `node examples/commerce/assistant-poste.mjs cancel UUID` si l’utilisateur choisit d’annuler. Le reçu indique l’état effectif et la valeur de `cancelRequested`. Une opération achevée peut rester `complete`. Un appel fournisseur en cours peut avoir déjà consommé du budget.

Pour l’intégrer au logiciel métier, importer `createWorkstationClient` dans le backend et créer le client avec `{origin, key, model}` issus de la configuration serveur. Les méthodes `start(id, 'caisse' | 'drive')`, `read(id)` et `cancel(id)` renvoient des objets destinés à une présentation adaptée au rôle. L’application hôte authentifie et autorise l’établissement et la session avant chaque action. Elle conserve leur association avec l’opération, efface l’écran au changement d’utilisateur et affiche les réponses en texte brut. Le navigateur et le terminal n’obtiennent jamais la clé. L’exemple ne crée aucune route publique.

## Lire le résultat

| État | Action sur le poste |
| --- | --- |
| `complete`, `partial` | Sur une consultation, afficher la réponse avec sa mention de vérification et proposer la procédure locale. Un reçu d’annulation contient uniquement l’état. |
| `running`, `unknown`, `reconciliation_required` | Garder l’identifiant et utiliser la lecture. La caisse ou la préparation du drive peut continuer. |
| `limited`, `unavailable` | Afficher la procédure locale. Le service peut manquer de débit, de budget, d’un profil adapté ou d’une dépendance disponible. |
| `denied`, `conflict`, `rejected` | L’opérateur contrôle respectivement les droits, l’identité du dossier ou la demande. |
| `failed`, `blocked`, `cancelled`, `not_found` | Afficher le statut réel. En cas de recherche après un incident, conserver l’identifiant pour rapprochement. |

Un résultat perdu, illisible ou incertain après une écriture déclenche une seule lecture avec le même UUID. Aucune écriture n’est réémise automatiquement. L’API refuse la réutilisation du même UUID avec un contenu différent. L’essai local utilise des réponses simulées, sans fournisseur distant ni identifiant réel.

```sh
node --test examples/commerce/assistant-poste.test.mjs
```

## Tester le guide ONE sur un seul ordinateur

Pour faire fonctionner les quatre exercices du [poste de travail PURAMA ONE](https://github.com/puramapro-oss/purama-one/tree/6c3bb5f6e502652c33fdfa3dfc300c8dfde87414/public/iao-poste), fournir une copie de son dossier `public/iao-poste` dont l’interface prend en charge la capacité `purama-workstation-rephrase`. La version du guide doit afficher l’action de reformulation lorsque cette capacité est déclarée.

```sh
node examples/commerce/hote-local.mjs /chemin/vers/purama-one/public/iao-poste
```

Ouvrir l’URL locale affichée et choisir un poste, un incident puis l’action de reformulation. L’hôte écoute sur un port éphémère de `127.0.0.1`. Il utilise le même catalogue pour servir la procédure au navigateur et préparer la consultation côté serveur. Le navigateur envoie uniquement l’identifiant de la fiche. Chaque demande passe par le client serveur IAO et son contrôle du catalogue, avec un transport simulé en mémoire. La réponse est une présentation déterministe des étapes de la fiche et de sa consigne d’escalade. Le texte d’origine reste la référence du poste. Aucune configuration de clé ou de fournisseur n’est nécessaire. L’hôte ne conserve aucun identifiant après la requête. Redémarrer l’hôte après mise à jour des fichiers ONE, puis arrêter la commande pour fermer le service.

```sh
node --test examples/commerce/assistant-poste.test.mjs examples/commerce/hote-local.test.mjs
```

Pour rejouer le client avec le serveur KARTA du dépôt, exécuter les commandes suivantes depuis `karta/`. Les trois parcours dédiés réutilisent le serveur HTTP, les migrations SQL appliquées à PGlite et le SDK fournisseur avec transport local simulé. Ils couvrent également un appel relu après coup, un changement de procédure sous le même UUID, l’isolation de projets et une annulation antérieure à la création.

```sh
npm ci
npm test -- test/publicApiTransport.test.ts test/publicApiSql.test.ts test/publicApiIntegration.test.ts
```
