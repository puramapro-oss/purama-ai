# CHEF — sélection de capacités : correction du 28 novembre 2026

## Résultat et périmètre

**PASS local** pour les correctifs ciblés ; **PARTIEL** pour l'orchestration globale demandée. Aucun déploiement, migration distante, appel fournisseur payant ni ouverture de droits n'est qualifié par ce lot.

- Dépôt : `puramapro-oss/purama-ai`.
- Base exacte : `3ffd261162d289bb9de051f31e28caf15710e611`, branche de consolidation `audit/reliability-oauth-20261110`.
- Branche de revue : `fix/iao-capability-selection-20261128-e205`.
- Identité : `CHATGPT-IAO-CAPABILITY-SELECTION-20261128-E205`.
- Une source d'exécution modifiée : `karta/src/chef/capability-selection.ts`.
- Deux nouveaux fichiers de tests ; documentation existante complétée, suivi conservé, déploiement automatique Vercel désactivé pour cette seule branche.

Le sélecteur auto existant pouvait refuser une mission faisable après une mauvaise première combinaison. Le correctif conserve le chemin rapide et ajoute un rattrapage déterministe sur les candidats déjà admis. Il explore au plus 4 096 ensembles exacts. L'épuisement de cette borne produit `selection_search_limit`, sans sélection partielle ni coût fictif, et n'est pas présenté comme une impossibilité mathématique.

La priorité des refus web terminaux est restaurée lorsque des dépendances sont indisponibles, non qualifiées ou non autorisées, ou qu'un autre connecteur de la fermeture rencontre d'abord un obstacle technique récupérable. Les exclusions explicites restent prioritaires. Les budgets, dépendances, versions et choix manuels sont conservés.

`CodexCliChefDriver` continue de refuser une sélection qu'il ne sait pas appliquer (`capability_adapter_unavailable`). Aucun deuxième orchestrateur, catalogue de production, adaptateur de découverte GitHub ou schéma n'est créé ici. Le contrat de raccordement demandé est dans `docs/chef-capability-selection.md`.

## Preuves exécutées

| Contrôle | Résultat observé | Preuve |
| --- | --- | --- |
| Nouveaux cas sur la base avant correction | 10 échecs attendus, 14 réussites, total 24 ; sortie 1 | `before-recovery.txt` |
| Suite finale de sélection, runtime, driver, supervision et persistance | 252/252, neuf fichiers ; sortie 0 | `after-targeted.txt` |
| Nouveaux tests compris dans la suite finale | 24 récupération/refus + 2 borne de recherche | Les deux fichiers de tests et manifeste |
| Oracle génératif indépendant | 200 catalogues, au plus sept capacités, seed 20261128 ; inclus dans un des 252 tests | `chefCapabilitySelectionRecovery.test.ts` |
| TypeScript KARTA, après le dernier ajout de test | PASS ; sortie 0 | `typecheck.txt` |
| Compilation KARTA | PASS ; sortie 0 | `build.txt` |
| Revue indépendante du code et de la documentation | Aucun défaut bloquant identifié ; lecture seule, distincte des tests | Synthèse ci-dessous |

Les frontières de processus Node et PGlite sont réellement exercées par les suites ciblées. Les fournisseurs, identités et comptes externes y sont des fixtures. Cela ne prouve pas une exécution métier de bout en bout dans ONE, un catalogue GitHub vivant ou une connexion au compte d'un client.

Le runtime de cette qualification est Node 24.22.3 / Vitest 5.0.3. Les workflows distants peuvent employer une autre version de Node ; leur résultat n'est pas déduit de ce passage local. Les avertissements npm relatifs à `http-proxy` sont conservés dans les journaux.

## Reproduction ciblée

Depuis `karta/` :

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test -- --run test/chefCapabilitySelection.test.ts test/chefCapabilitySelectionRecovery.test.ts test/chefCapabilitySelectionSearchBound.test.ts test/chefCapabilityRuntime.test.ts test/chefCodexCliDriver.test.ts test/chefDriver.test.ts test/webCapabilityPlan.test.ts test/chefSupervisor.test.ts test/chefCapabilityPersistence.test.ts
npm run typecheck
npm run build
```

L'oracle énumère les sous-ensembles admissibles des petits catalogues et les compare à la faisabilité du sélecteur. Il ne recopie pas la stratégie de parcours. Il ne prouve pas un coût globalement minimal et ne couvre pas tous les catalogues possibles.

## Analyse d'impact : deux mesures distinctes

GitNexus 1.6.12 a indexé le périmètre KARTA sur la base avant correction. L'index contient 449 fichiers, 12 884 nœuds, 40 217 relations et 675 flux. L'indexation globale du dépôt n'a pas abouti et a été arrêtée ; cet index ciblé n'est pas un graphe complet de PURAMA. Les avertissements de parcours tronqués et l'absence de FTS sont conservés.

L'appel initial d'impact, effectué avant édition, a échoué faute d'index disponible. L'analyse exploitable a ensuite utilisé l'index ciblé de la base : **LOW**, trois appelants en amont (`prepareChefCapabilities`, `ProcessChefDriver.run`, `runChefWorkerCycle`). Son résultat a été rapproché de la lecture des sources et des suites exercées. Ce n'est pas une preuve que toutes les dépendances hors de KARTA sont connues.

La détection du diff ciblé indique **HIGH**, 14 symboles et six flux dans le seul fichier de sélection. Cette différence de classement est conservée, sans choisir seulement le classement favorable. Les nœuds de propriétés et fonctions imbriquées inclus dans le diff expliquent en partie la surface comptée ; le risque signalé n'est pas effacé par ce commentaire. La revue indépendante et les suites du runtime, drivers et superviseur couvrent les chemins affectés identifiés.

La détection finale du staging, incluant les deux nouveaux fichiers de tests, indique **HIGH**, trois fichiers, 44 symboles et les mêmes six flux (`gitnexus-detect-staged.txt`). Les 14 symboles précédents concernent le seul diff de la source ; les comptes ne sont pas interchangeables.

La comparaison avec `main` indique **CRITICAL**, 443 fichiers, 11 022 symboles et 675 flux dans KARTA. Elle inclut l'écart historique de toute la consolidation avec la branche par défaut. Elle ne constitue pas le périmètre de ce correctif, dont la proposition de revue cible la consolidation exacte. La liste imprimée est plafonnée ; les comptes sont ceux renvoyés par l'outil.

La première détection utilisait des chemins relatifs à la racine Git alors que l'index ciblé utilise des chemins relatifs à KARTA : elle a explicitement signalé des fichiers modifiés sans symboles correspondants. Ce résultat n'a pas été interprété comme un arbre propre. La détection a été relancée avec `diff.relative=true` uniquement pour le processus de contrôle, sans changer la configuration permanente du dépôt.

## Revue indépendante

La revue de l'algorithme n'a identifié aucun blocage : sous la borne d'exploration, tout achèvement faisable doit inclure une option couvrant le besoin non satisfait choisi ; l'union exacte des dépendances conserve coût et cardinalité. La mémorisation porte sur les identifiants exacts, pas seulement la couverture ou le prix. Le tri et les empreintes restent déterministes.

La revue documentaire confirme la séparation entre corrections réalisées et contrat cible, le compte correct des tests, le maintien du refus Codex et le caractère non qualifié des raccordements de production. La modification Vercel ne désactive que le déploiement de la branche de revue exacte, sans changer les autres règles.

Ces avis sont des revues statiques par un autre agent, pas une certification externe ni une preuve métier supplémentaire.

## Réception restante

| Sujet | État | Condition de clôture |
| --- | --- | --- |
| Correctifs de sélection | PASS local | Preuves présentes dans ce dossier |
| Sélection depuis une demande naturelle | NON TESTÉ ici | Corpus de demandes réelles et critères métier observables |
| Catalogues privés et communautaires | NON TESTÉ de bout en bout | Audience, provenance, licence, version, qualification et retrait |
| GitHub / Find Skills dans le runtime IAO | NON TESTÉ de bout en bout | Découverte, admission, chargement réel puis résultat vérifié |
| Adaptateurs de capacités | PARTIEL | Vérifier le contenu chargé et le reçu de chaque tentative ; le direct Codex reste fermé |
| Dimensionnement adaptatif global | PARTIEL | Relier limites de concurrence, total, profondeur, coût et temps aux propriétaires actuels |
| Modes, fournisseurs et exécution locale | NON TESTÉ par ce lot | Matrice réelle de compatibilité et absence de repli non autorisé |
| CI distante | NON TESTÉ à la création de ce dossier | Consulter le résultat du commit proposé, sans l'inférer des logs locaux |
| Production | NON TESTÉ | Réception ONE → orchestration → capacités appliquées → preuve |

Les empreintes de la source, des tests, de la documentation et des preuves figurent dans `verification.json`. Elles rattachent cette réception à un contenu précis. Les tests ne sont pas présentés comme une garantie sur une infinité de requêtes.
