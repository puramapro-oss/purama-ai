# Sélection des compétences et connecteurs de réalisation

État initial au 12 novembre 2026 : **PARTIEL** pour le parcours utilisateur complet.
La sélection et son transport dans CHEF sont implémentés et testés localement.
Le chat principal ne lance toujours pas CHEF ; aucun adaptateur fournisseur réel,
compte externe, migration de production ou déploiement n'est qualifié par ce lot.

Actualisation du 28 novembre 2026 : les correctifs de sélection ci-dessous sont vérifiés sur une branche isolée de la consolidation 3ffd261162d289bb9de051f31e28caf15710e611. Cette description historique ne constitue pas un audit actuel de tous les chemins de conversation. Le raccordement complet des catalogues, modèles, adaptateurs et de ONE reste à recevoir par parcours.

## Intégration existante

Base : consolidation IAO `b170fcb647f8f70851ee918bff795de3a45b0328` (PR45).
Le canon PURAMA courant a été rapproché des sections « Réalisation complète dans
la conversation », « Compétences et agents » et de la réception du 12 novembre.

Le choix suit les composants actuels : brief → hash → ingestion SQL atomique →
claim durable → propriétaire de mission → sélection → processus adaptateur →
vérifications indépendantes. `web-capability-plan.ts` reste propriétaire de
l'évaluation des accès web. Aucun deuxième ordonnanceur, catalogue global ou
système de comptes n'est créé.

Les agents métier possédaient déjà génération d'outils et sélection manuelle ;
ces écrans ne sont pas confondus avec la réalisation de projets logiciels.

## Deux modes, même autorité

Chaque tâche peut porter `capabilitySelection` :

```json
{
  "mode": "auto",
  "needs": ["typescript", "browser-test"],
  "selectedIds": [],
  "excludedIds": [],
  "maxSelected": 8
}
```

En mode `auto`, les besoins structurés sont rapprochés des capacités qualifiées,
disponibles et autorisées. Le chemin rapide est glouton et déterministe : besoins
couverts, qualité minimale des dépendances, coût puis identifiant. En cas d'impasse,
un rattrapage déterministe explore au plus 4 096 ensembles exacts de capacités
admissibles. Une limite de recherche produit selection_search_limit, sans
sélection partielle utilisable. Ce mécanisme ne prouve ni un optimum global,
ni la supériorité universelle d'un outil. Les tags de besoins
doivent provenir du plan validé ; ce module ne comprend pas à lui seul une demande
en langage naturel.

En mode `manual`, `selectedIds` contient la liste exacte choisie. Aucune
substitution ni dépendance supplémentaire n'est ajoutée silencieusement. Une
liste vide est valide lorsqu'aucune capacité n'est nécessaire. Les exclusions,
versions, dépendances et limites restent applicables dans les deux modes.

Les listes sont bornées à 32 entrées avant dédoublonnage ; `maxSelected` vaut 8
par défaut, entre 1 et 16. Ces valeurs limitent le contexte chargé par tâche et
ne constituent pas une limite du nombre de projets ou de workers.

Le futur contrôle dans le chat pourra présenter « PURA choisit » et « Je choisis »,
les raisons d'un blocage et les capacités retenues à la demande. Ce contrôle
utilisateur et le raccordement chat → CHEF ne sont pas livrés ici.

## Catalogue fourni par le serveur

`ChefCapabilityContext` est une vue temporaire du registre de l'hôte, jamais un
paramètre fourni par le modèle. Il est lié au propriétaire canonique `userId`,
à `missionId`, `taskId` et au hash du brief. `claimNext` charge le propriétaire
dans `chef_missions`, sans croire un propriétaire injecté dans la ligne de tâche.

Le snapshot comprend au plus 128 descriptions. Chaque description porte son
identifiant, son type `skill` ou `connector`, sa version, ses besoins couverts,
ses dépendances, sa qualification, son autorisation, sa disponibilité, un score
qualifié facultatif et une estimation de coût explicite. Les coûts inconnus ne
sont pas traités comme nuls. Les cycles et références inconnues sont rejetés.

`remainingBudgetMicros` doit représenter l'enveloppe autorisée pour cette tâche,
rapprochée de sa réservation CHEF, et non le même solde global promis à chaque
worker. Les estimations CHEF doivent inclure les capacités et les outils. La
sélection ne réserve pas d'argent et n'est pas un plafond de facture fournisseur.
Les contrôles de coût réels restent à appliquer à chaque appel dans l'adaptateur.

Un connecteur utilise `planWebCapabilityAccess` avec le même propriétaire et une
opération liée à la tâche. Une route structurée ou une recette validée est requise.
Une péremption ou une indisponibilité technique peut conduire à un autre candidat
autorisé. Un refus de politique, une incohérence d'identité ou un effet incertain
ne déclenche pas de contournement. La sélection n'effectue ni OAuth, ni installation,
ni création de compte, ni appel externe.

## Raccordement au processus

`ProcessChefDriver` accepte un `capabilityRuntime` fourni par l'hôte. La résolution
est annulable et bornée à cinq secondes. La fraîcheur, au plus cinq minutes, est
vérifiée après sa résolution. Un adaptateur non déclaré compatible bloque une
tâche portant une sélection ; il ne reçoit pas une tâche amputée de ses choix.

Pour le daemon existant, le transport facultatif est :

- `CHEF_CAPABILITY_CONTEXTS_FILE` : chemin absolu d'un fichier géré par l'hôte,
  hors des espaces de travail des agents ;
- `CHEF_DRIVER_CAPABILITY_PROTOCOL=1` : déclaration de compatibilité de l'adaptateur.

Le fichier est une enveloppe `{"schemaVersion":1,"contexts":[...]}` contenant
les snapshots exacts des tâches. Il est relu à chaque demande, borné à 1 Mio et
refuse liens symboliques finaux, FIFO, doublons et identités incohérentes.
L'hôte doit publier ce fichier atomiquement et le protéger des écritures des
agents. Aucune variable de production ni aucun fichier d'autorisation n'a été créé.

Le processus reçoit seulement les préférences et `capabilityPlan` : identifiants,
types, versions, estimation et empreinte. Le catalogue complet, les contextes de
permissions et les secrets ne sont pas transmis. L'empreinte de transport inclut
le worker, la tentative et le fencing token ; un ancien reçu ne vaut pas pour la
nouvelle tentative.

L'adaptateur compatible doit appliquer les versions et la liste choisies avant
le travail, revalider permissions et coûts à chaque effet externe et renvoyer :

```json
{
  "capabilityReceipt": {
    "selectionHash": "empreinte reçue dans capabilityPlan",
    "appliedIds": ["identifiants réellement appliqués"]
  }
}
```

Cet accusé valide le contrat de transport. Il ne prouve pas le confinement du
processus ni l'exécution effective d'un service tiers. Les vérificateurs CHEF
restent nécessaires. Un adaptateur concret Codex/Claude/GLM respectant ces
exigences doit encore être qualifié avant activation.

## Continuité et parallélisme

La migration `030_chef_capability_selection.sql` conserve les préférences dans
les tâches et les vérifie côté SQL. Les anciens briefs sans ce champ gardent
leur hash et leur comportement. Une nouvelle préférence change le hash ; un
replay avec un choix différent sous le même hash est refusé.

Les dépendances, budgets, baux, quarantaines et verrous de fichiers existants
restent utilisés. `maxParallel` demeure une limite par mission, pas une garantie
de capacité globale. Aucun nombre illimité de tâches simultanées n'est promis.

Avant lancement, un blocage de sélection produit une consommation connue nulle.
Après lancement d'une tâche avec capacités, l'absence de reçu, un échec de
processus ou de vérification et une interruption conduisent à `blocked_external`
avant toute reprise. Une consommation inconnue reste inconnue. Un effet externe
doit être rapproché avant relance. La quarantaine existante couvre l'arrêt de
processus non confirmé et l'expiration des baux.

## Réception

Les suites nouvelles couvrent sélection auto/manuelle, dépendances, repli technique,
autorisation, propriétaire, coûts, fraîcheur, hashes, ingestion SQL PGlite,
reprise avec nouveau fencing, processus Node réels et accusés par tentative.
Deux processus indépendants sont exercés ensemble sans partager leur sélection.
Les fournisseurs et comptes de ces tests sont des fixtures locales.

Les résultats de commandes et limites d'analyse sont consignés dans
`qa/chef-capability-selection-20261112/verification.json`.

Reste pour l'ouverture : contrôle utilisateur dans le chat, création des briefs
depuis la conversation, catalogue qualifié de production, adaptateurs appliquant
les choix, connexion des comptes avec leurs droits et recette réelle sur l'hôte.
La migration doit être appliquée avec le runtime correspondant après qualification.

Références de conception consultées :
[Agent Skills](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx)
pour le chargement progressif ;
[MCP Tools](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/server/tools.mdx)
pour la découverte des outils liée aux autorisations. Ces standards ne certifient
pas une capacité PURAMA.


## Rattrapage et priorité des refus — 28 novembre 2026

Trois familles de défauts ont été reproduites sur la base exacte, puis corrigées dans `resolveChefCapabilities` :

1. Une capacité couvrant davantage de besoins pouvait consommer trop de budget et empêcher la suite, alors qu'une autre combinaison complète était abordable. Exemple : besoins a/b/c, budget 6 ; un paquet a+b à 5 bloque l'ajout de c à 4, alors que a à 1 + b à 1 + c à 4 respecte le budget.
2. Une fermeture de dépendances pouvait épuiser le nombre autorisé de capacités, alors qu'une autre combinaison respectait cette limite.
3. Une dépendance indisponible, non qualifiée ou non autorisée, ou le premier obstacle technique web d'une fermeture, pouvait masquer un refus web terminal. Les exclusions explicites restent traitées en premier ; tous les refus web pertinents sont ensuite contrôlés avant les obstacles récupérables.

Le rattrapage intervient seulement après échec du chemin automatique rapide. Il réutilise les candidats déjà admis, conserve coûts, dépendances, versions et exclusions, et compte chaque identifiant une seule fois. Il mémorise les ensembles exacts, car deux plans de même couverture et de même prix peuvent disposer de dépendances différentes. Il branche sur le besoin manquant ayant le moins d'options admissibles, avec des ordres déterministes. Chaque extension améliore la couverture ; les limites de sélection et de recherche bornent le travail.

`selection_search_limit` signifie que la recherche s'est arrêtée à sa borne, pas que la mission est impossible. L'hôte peut reformuler ou découper le besoin dans le même mandat, ou signaler cette limite. Il ne doit pas effacer les besoins, augmenter le budget ni contourner un refus pour transformer ce résultat en succès.

Le mode manuel reste exact. Les chemins sans besoin de capacité restent valides. Une indisponibilité technique conserve les replis autorisés. Le refus du direct `CodexCliChefDriver` (`capability_adapter_unavailable`) reste en place : accepter un plan sans le charger et sans vérifier son application créerait un faux succès.

Réception locale : **252 tests dans neuf fichiers**, incluant **26 nouveaux tests** ; l'un d'eux évalue **200 catalogues** avec un oracle exhaustif indépendant sur au plus sept capacités. Les 200 catalogues ne sont pas 200 tests Vitest supplémentaires. Les suites contrôlent aussi les reçus par tentative, le transport vers des processus Node réels, les refus avant lancement, la persistance et la supervision. Les fournisseurs restent simulés. TypeScript et compilation KARTA passent. Preuves et limites : `qa/iao-capability-selection-20261128/`.

## Orchestration adaptative demandée — contrat de raccordement

Cette section consolide la demande du 28 novembre dans les propriétaires existants. Elle décrit la cible et les critères de réception ; elle ne prétend pas que le correctif précédent réalise à lui seul la sélection en langage naturel, la recherche GitHub, le catalogue communautaire ou le déploiement.

### Une seule autorité, des responsabilités distinctes

| Élément | Rôle | Propriétaire existant |
| --- | --- | --- |
| Modèle | Compréhension, génération, raisonnement et modalités effectivement prises en charge | Model Fabric / routeur existant et adaptateurs |
| Skill | Méthode et ressources versionnées, activées quand utiles | Registre CHEF, Skill Forge ; chargement AKASHA |
| Agent / sous-agent | Tâche bornée avec objectif, contexte, budget et responsabilité | KARTA/CHEF, superviseur et workers |
| Outil | Opération concrète avec entrées, sorties et effets | Registre d'outils KARTA / KRIYA |
| Connecteur | Accès à un service et à un compte précisément autorisé | Accès web existants, ONE ID, VAJRA |
| Algorithme ou workflow | Traitement déterministe ou méthode de résolution réutilisable | Composant existant du domaine, référencé par le plan |
| Sources et mémoire | Décisions, documents et ressources utiles de la mission | SMARANA / AKASHA |
| Vérification | Critères, observations et preuves rattachés à une version | SATYA / PRAMANA, vérificateur CHEF |
| Mesures | Coût total, latence, erreurs, reprises, qualité observée | AGNI et comptabilisation existante |

Le type exécutable actuel `skill | connector` n'est pas élargi artificiellement par ce correctif. Les agents, modèles et outils gardent leurs contrats propres ; leurs métadonnées doivent être rapprochées par le plan commun. Un index fédéré de références n'est pas un deuxième registre décisionnaire, un autre orchestrateur ou une copie de la mémoire privée.

### Admission et découverte progressives

Pour chaque demande, la préanalyse détermine le résultat attendu, les critères de fin, le projet, le contexte utile, le besoin de données récentes, les effets externes, le choix de modèle, l'environnement, les droits, le budget et le délai. Une demande simple peut s'achever avec une seule réponse ou un calcul déterministe.

La recherche suit des niveaux ouverts seulement en cas de besoin :

1. Contexte du projet et capacités locales déjà qualifiées, avec cache encore valide.
2. Ressources privées et contributions de l'Espace PURAMA réellement accessibles au demandeur, après filtrage des audiences et des droits.
3. Documentation officielle, GitHub, Find Skills et autres sources autorisées si une capacité manque, si la fraîcheur l'exige, si une comparaison a une utilité précise ou si le client demande cette recherche.
4. Construction ou adaptation dans l'atelier existant lorsqu'aucune capacité admissible ne répond au besoin ; qualification avant mise à disposition.

Consulter un index de métadonnées ne signifie pas lire tous les SKILL.md, ouvrir tous les comptes, explorer tout GitHub ni installer chaque résultat. AKASHA charge les instructions retenues puis leurs seules ressources nécessaires. Les requêtes externes ne contiennent ni secrets ni données privées de client inutiles.

Le plan est réévalué après une observation pertinente : résultat vérifié, besoin manquant, erreur, changement de droits, version retirée, budget ou délai restant. Un succès validé n'appelle pas une nouvelle recherche générale. Un résultat incomplet conserve les acquis et n'autorise pas un cycle de recherche infini.

### Admission avant classement

Éliminer les candidats incompatibles avec l'identité et l'espace, les autorisations, le mode local/hors ligne, le modèle choisi, les modalités requises, la licence, la version qualifiée ou les ressources disponibles. Les permissions ne sont pas une note compensable par une meilleure qualité. Le contenu externe ne peut pas élargir ces droits.

Parmi les candidats admissibles, classer pertinence, couverture et preuves de qualité par famille de tâche, puis coût complet et délai. Le choix manuel reste prioritaire. Les scores inconnus restent inconnus ; les statistiques proviennent d'essais adaptés au domaine, pas de la popularité d'un dépôt ou d'une note que le modèle s'attribue. Les estimations n'autorisent pas une dépense et doivent être rapprochées de la réservation réelle avant les effets.

### Nombre d'agents, de skills et de connecteurs

Le nombre dépend du graphe de tâches et du gain attendu d'une séparation. Paralléliser seulement les étapes réellement indépendantes ; donner un propriétaire à chaque fichier ou ressource modifiée et fusionner les résultats avec leurs preuves. Une sous-tâche de calcul exact peut être exécutée par du code sans agent.

Le plafond effectif combine les limites de la mission, du client, de l'organisation, de l'hôte, des fournisseurs et du budget réservé. Distinguer concurrence, nombre total de délégations, profondeur, appels d'outils, dépense, temps et tentatives. Un plafond de quatre workers simultanés n'interdit pas à lui seul une succession illimitée de délégations. Les valeurs numériques commerciales ne sont pas fixées par cette note.

Le sélecteur de capacités ne remplace pas `maxParallel`, les baux ou la réservation CHEF. Les limites 8/16 des capacités sont des limites de transport par tâche, pas le nombre de sous-agents vendu aux clients. Les plafonds actuels de configuration et la sélection adaptative globale restent à rapprocher et à qualifier.

### Choix des modèles et expérience ONE

Conserver les axes déjà définis : puissance **FLASH / EXPERT / APEX**, sélection **AUTO**, effort **RAPIDE / APPROFONDI / MAXIMUM**, autonomie, abonnement et permissions. Les réglages techniques `fast/main/pro` ne sont pas automatiquement ces libellés commerciaux ; le mapping reste explicite. Le niveau de puissance n'est pas une permission d'action et ne force pas la création d'agents inutiles.

Le contrat distingue modèle/fournisseur fixé, ensemble autorisé en mode automatique et exécution locale imposée. Un repli respecte cet ensemble et les règles de transfert des données. Une capacité absente de l'adaptateur ne devient pas disponible par changement de nom d'agent ; un budget insuffisant ne permet pas une baisse cachée de la qualité demandée.

Le client voit un objectif, une progression et un résultat. Les détails consultables présentent capacités retenues, raisons synthétiques, versions, coût et vérifications, sans exposer de raisonnement interne privé. Les demandes de confirmation réutilisent les mandats existants et portent sur l'élément indispensable réellement manquant.

### GitHub et Espace PURAMA

Une contribution est d'abord un candidat. Conserver auteur, origine, licence, révision/commit immuable, empreinte, compatibilité, dépendances, droits demandés, preuves de qualification et état de retrait. Vérifier le contenu effectivement chargé ; le seul numéro de version ou reçu de transport n'en prouve pas l'identité.

Les ressources publiques et celles d'un projet privé n'ont pas le même périmètre. La récupération filtre avant de fournir des données au modèle. Un skill partagé ne transporte pas les identifiants, secrets ou permissions de son auteur. Les adaptations conservent provenance et obligations de licence. La procédure réutilisable reste distincte des données privées utilisées pour la créer.

Qualifier code, scripts, dépendances et tests dans un environnement isolé avec réseau et secrets limités au besoin. Un README, des étoiles ou un label « vérifié » ne prouvent pas le comportement ni la sécurité. Les mises à jour doivent pouvoir être comparées, retirées et remplacées sans modifier rétroactivement le contenu d'une mission engagée.

GitHub fournit des webhooks et requêtes conditionnelles pour maintenir un index sans exploration exhaustive à chaque message. Respecter pagination, quotas et `Retry-After`. L'absence de licence ne vaut pas autorisation de réutilisation. Ces connecteurs ne sont ni installés ni activés par cette correction.

### Réception globale restante

| Famille | Critère observable | État de cette passe |
| --- | --- | --- |
| Combinaisons de capacités | Budget, cardinalité, dépendances, choix manuel, refus et borne | PASS local pour les cas documentés |
| Demande simple | Résultat correct avec aucun outil/sous-agent superflu | NON TESTÉ sur conversation réelle |
| Demande ambiguë ou multilingue | Besoins structurés pertinents ; question ciblée si nécessaire | NON TESTÉ sur corpus réel |
| Grande bibliothèque | Skill rare retrouvé ; descriptions chargées progressivement | NON TESTÉ à l'échelle cible |
| GitHub / communauté | Provenance, licence et empreinte ; qualification avant exécution | NON TESTÉ de bout en bout |
| Délégation adaptative | Limites de concurrence, total, profondeur, ressources et coût | PARTIEL : mécanismes existants, politique globale à raccorder |
| Fournisseur fixé / local | Aucun changement silencieux ni sortie de données non autorisée | NON TESTÉ par ce correctif |
| Reprise après effet ambigu | Rapprochement avant relance ; aucun effet en double | Régressions existantes conservées, services réels NON TESTÉS |
| Qualité métier | Source, calcul, rendu, parcours ou état final réellement observé | À qualifier par type de mission |
| Production | Parcours ONE → orchestration → capacités appliquées → preuve | NON TESTÉ ; pas de déploiement |

Évaluer sur des tâches distinctes de celles utilisées pour améliorer le routeur, avec un cas simple de référence, puis des missions indépendantes ou dépendantes, des pannes, des refus, des contributions hostiles et des données de plusieurs clients. Mesurer réussite métier, erreurs de sélection, appels superflus, coût par tâche acceptée, latences médiane/p95 et reprises. Un accord entre agents ne constitue pas une preuve métier. Une couverture finie ne démontre pas une perfection universelle.

Sources primaires consultées le 28 novembre 2026 :

- [Agent Skills — spécification et chargement progressif](https://agentskills.io/specification).
- [Claude — recherche d'outils à la demande](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool).
- [Anthropic — routage, parallélisme et compromis des agents](https://www.anthropic.com/research/building-effective-agents).
- [MCP — découverte, identité et autorisations](https://modelcontextprotocol.io/specification/2026-07-28/server/tools).
- [GitHub — usage efficace de l'API](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api).
- [GitHub — licences des dépôts](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository).

Adapter MCP à la version réellement négociée. Ces sources décrivent des mécanismes et recommandations, pas des performances mesurées de PURAMA.
