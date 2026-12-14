# Web PAPER compilé

Ce lancement optionnel concerne uniquement le service web en mode MKD PAPER. Le scheduler et PostgreSQL restent en place. Conserver le répertoire web, les paramètres, les montages et les dépendances de la version précédente pour le retour arrière. Avant la bascule, vérifier la sauvegarde par une restauration indépendante.

## Construction isolée

Exporter le commit validé avec `git archive` dans un répertoire neuf. Installer les dépendances de ce répertoire avec `npm ci --include=dev` et le verrou du dépôt, sur la même image Node 22 que celle du serveur. Épingler l’image par digest. Pour un build hors ligne, utiliser une copie privée de ces dépendances avec leur index npm. Monter ce répertoire de dépendances en lecture seule. La tâche de construction n’a besoin ni de réseau, ni d’environnement applicatif, ni de volumes de données.

Depuis la racine exportée, avec le SHA Git complet de cet export dans `WEINSTEIN_WEB_SHA`, exécuter la commande suivante. Conserver la sortie hors du répertoire web.

```sh
sh scripts/build-paper-web.sh > ../web-digest
```

Le build utilise un seul processeur Next et le SHA comme identifiant des ressources. La commande refuse de reconstruire une version en place. Le digest est propre à chaque artefact. Conserver l’artefact exact testé, y compris les ressources statiques. Le contrôle porte sur les fichiers applicatifs, l’index des dépendances, les manifestes et la sortie Next hors cache et trace. L’index npm ne garantit pas l’intégrité du contenu installé. Conserver les dépendances immuables et vérifiées séparément.

## Démarrage et recette

Monter l’artefact et ses dépendances en lecture seule à `/app` et `/app/node_modules`. Conserver les montages lecture seule de l’archive et du cache de recherche. Fournir l’environnement PAPER MKD existant uniquement au démarrage, ainsi que `NODE_ENV=production`, `NEXT_TELEMETRY_DISABLED=1`, `WEINSTEIN_WEB_SHA` et le contenu du fichier de contrôle dans `WEINSTEIN_WEB_DIGEST`. Utiliser `["sh", "scripts/start-paper-web.sh"]` comme commande dans `/app`. Le serveur écoute sur 3000 dans le conteneur. Garder la publication locale sur 127.0.0.1. Aucun paquet n’est installé au démarrage.

Valider sur base restaurée en lecture seule. Comparer les réponses de `/api/dashboard`, `/api/paper-candidates`, `/api/scanner?snapshot=latest`, des variantes EUR et USD et des simulations courantes et archivées. Sur la copie seulement, vérifier qu’un scan en échec remplace immédiatement le succès précédent dans l’interface. Tester l’affichage mobile et ordinateur. Vérifier le refus d’un digest erroné et de tout paramètre autorisant un courtier ou le réel.

Après CI et recette, appliquer uniquement au web avec la configuration validée et `docker compose up -d --no-deps --no-build --pull never web`. Répéter les comparaisons. En cas d’écart, réappliquer au web la configuration précédente avec le même projet Compose et le répertoire antérieur. Aucune migration ni restauration de portefeuille ne fait partie de cette procédure.

## Horodatage PAPER du règlement

La politique automatique est décrite dans [Ouverture différée](paper-eod.md). Les ordres et les événements de séance ont des horodatages distincts.
