<h1 align="center">IIPark</h1>

<p align="center">
  <a href="../../README.md">English</a> · <a href="zh-CN.md">简体中文</a> · <a href="zh-TW.md">繁體中文</a> · <a href="ja.md">日本語</a> · <a href="ko.md">한국어</a> · <a href="es.md">Español</a><br>
  <strong>Français</strong> · <a href="de.md">Deutsch</a> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="it.md">Italiano</a> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  Dirigez une équipe d’IA dans des bureaux en pixel art sur votre ordinateur.<br>
  <a href="https://iipark.work">Site web</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">Télécharger</a> · <a href="https://iipark.work/#work">Suivre une mission de bout en bout</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="Campus 1"> <img width="32%" src="../images/park-2.webp" alt="Campus 2"> <img width="32%" src="../images/park-3.webp" alt="Campus 3"></a>
</p>

<p align="center"><a href="#team">Équipe</a> · <a href="#campus">Campus</a> · <a href="#source">Code source</a> · <a href="#architecture">Architecture</a></p>

Vous confiez un projet à Mina et précisez ce que vous attendez du résultat. Elle décompose la mission, répartit le travail entre des assistants IA, vérifie leurs réalisations et passe dans votre bureau quand elle a besoin de votre avis. Entrez dans son studio pour suivre l’exécution d’une commande, ouvrir un fichier ou examiner les modifications vous-même.

## Votre première mission

> Ajoute un compte à rebours sur la page d’accueil du festival. À l’ouverture de la billetterie, remplace le compteur par un bouton **Acheter des billets**. Laisse les visiteurs choisir entre un pass journée et un pass week-end. Montre-moi ce qui se passe une seconde avant et une seconde après le passage à zéro.

1. **Choisissez un projet.** Ouvrez un dossier local, connectez un compte d’agent dans les paramètres et choisissez un membre de l’équipe. Donnez-lui accès au projet et joignez les documents de référence.
2. **Délimitez la mission.** Demandez à Iris, votre secrétaire, de proposer un plan. Avant de confirmer, vous pouvez modifier le responsable, l’objectif et les droits d’accès au projet. Vous pouvez aussi confier la mission directement à Mina dans son studio.
3. **Suivez le travail.** Un assistant peut programmer le compteur pendant qu’un autre vérifie la transition. Si le compteur reste bloqué à zéro, Mina peut signaler le problème au même assistant et examiner le correctif en gardant tout le contexte.
4. **Décidez quoi publier.** Ouvrez le rapport, suivez les liens vers les fichiers et examinez les différences. Si le cas mobile a été oublié, demandez à l’équipe de le vérifier avant de valider la livraison. Dans le panneau Git, choisissez les modifications indexées à inclure dans le commit.

La [démonstration de la billetterie](https://iipark.work/#work) montre comment Mina repère le bouton manquant, vérifie le correctif et vous présente le résultat.

| Confiez la mission à Iris, votre secrétaire. | « Acheter » apparaît à temps. Un clic affiche les types de billets. |
| --- | --- |
| [![Confiez la mission à Iris, votre secrétaire.](../images/secretary.webp)](https://iipark.work/#work) | [![« Acheter » apparaît à temps. Un clic affiche les types de billets.](../images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## Travailler avec votre équipe

### Recrutement, compétences et mémoire

| | Rôle | Exemple de mission |
| :---: | --- | --- |
| <img alt="" width="50" src="../images/crew/01.png"> | **Développement front-end** | Transforme cette maquette en une page web facile à utiliser sur mobile. |
| <img alt="" width="50" src="../images/crew/02.png"> | **Gestion produit** | Classe les demandes de la semaine par priorité et liste les fonctionnalités de la prochaine version. |
| <img alt="" width="50" src="../images/crew/03.png"> | **Analyse de données** | Compare les deux dernières semaines et repère l’étape où l’on perd le plus d’utilisateurs. |
| <img alt="" width="50" src="../images/crew/04.png"> | **Tests qualité** | Teste l’inscription et détaille les étapes pour reproduire chaque problème. |
| <img alt="" width="50" src="../images/crew/05.png"> | **Graphisme** | Propose trois styles d’icônes pour notre nouveau produit. |
| <img alt="" width="50" src="../images/crew/06.png"> | **Rédaction** | Rédige une annonce claire pour présenter cette mise à jour à nos utilisateurs. |
| <img alt="" width="50" src="../images/crew/07.png"> | **Développement back-end** | Ajoute une API pour filtrer les commandes par date. |
| <img alt="" width="50" src="../images/crew/08.png"> | **Recherche utilisateur** | Relis les entretiens et relève les trois problèmes les plus fréquents. |

Décrivez le poste à pourvoir ou partez d’un profil prédéfini. Pour un poste en assurance qualité, précisez les éléments à fournir, par exemple les étapes pour reproduire le problème, les écrans concernés et une courte vidéo. Choisissez séparément le modèle de chaque employé et le modèle par défaut de ses assistants.

La bibliothèque de compétences regroupe les consignes de l’entreprise, des employés, des projets et des outils des agents. Importez une procédure, associez les compétences d’un projet à un employé ou désactivez une compétence pour un projet précis. La liste des vérifications avant publication peut ainsi suivre le dépôt, tandis que le guide de style reste associé à la personne chargée de la rédaction.

Chaque employé dispose de consignes de travail modifiables et d’un carnet distinct pour ses apprentissages. Donnez votre avis sur une livraison, consultez les notes qui en découlent et annulez une modification si la conclusion est trop générale. « Vérifier le bouton d’achat au passage à zéro » concerne ce projet. « Toujours tester les instants de transition » peut servir sur plusieurs projets.

### Des réunions aux tâches

Invitez une personne de l’équipe produit, une autre du développement et une troisième des tests. Ajoutez les projets concernés et un ordre du jour. Pour le festival, demandez s’il vaut mieux vendre les billets par vagues ou mettre en place une file d’attente. Mentionnez un participant pour lui donner la parole, suspendez la discussion, choisissez qui la reprend et demandez une conclusion.

Si le système de paiement peut accueillir **200 personnes par minute**, traduisez cette décision en deux tâches. Confiez à une personne la limitation des entrées et à une autre la vérification qu’un visiteur garde sa place s’il actualise la page. Modifiez les actions proposées et n’attribuez que celles que vous approuvez.

| Vente par lots ou file d’attente virtuelle ? | L’équipe choisit la file virtuelle. 200 personnes passent par minute. |
| --- | --- |
| [![Vente par lots ou file d’attente virtuelle ?](../images/meeting.webp)](https://iipark.work/#work) | [![L’équipe choisit la file virtuelle. 200 personnes passent par minute.](../images/summary.webp)](https://iipark.work/#work) |

### Studios, décisions et livraisons

- **Campus.** Retrouvez les personnes et les salles dans l’annuaire. Ouvrez un studio depuis le plan ou sélectionnez une personne qui attend devant votre bureau pour accéder directement au sujet qui vous concerne.
- **Studio.** Parcourez la chronologie, examinez les outils utilisés par un assistant et ouvrez les fichiers associés. Une question appelle un renseignement. Une demande d’autorisation concerne une opération précise.
- **Bureau.** Un employé peut suivre plusieurs dossiers à la fois. Répondez à la question concernée, demandez des corrections ou validez un rapport. La lecture, la validation et l’archivage sont des actions distinctes. Vous pouvez restaurer une livraison archivée.

| Suivez le travail | Tout est bon. Mina vient vous présenter le résultat. |
| --- | --- |
| [![Suivez le travail](../images/studio.webp)](https://iipark.work/#work) | [![Tout est bon. Mina vient vous présenter le résultat.](../images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## Personnaliser votre campus

| [Habiller l’équipe](https://iipark.work/#style) | [Réaménager le campus](https://iipark.work/#build) |
| --- | --- |
| [![Essayage d’une nouvelle tenue dans le studio](../images/style.webp)](https://iipark.work/#style) | [![Aperçu d’une station spatiale](../images/build.webp)](https://iipark.work/#build) |
| Demandez au styliste deux créations pour Mina, une sorcière lunaire et un chat de l’espace. Essayez les deux, enregistrez votre préférée et regardez Mina se déplacer dans les bureaux. Vous pouvez retrouver sa tenue précédente ou demander au styliste de redessiner votre propre personnage. | Sélectionnez des parcelles et décrivez le lieu que vous imaginez. Installez les studios à bord d’un vaisseau spatial, reliez-les par des chemins et ajoutez un cœur lumineux. Comparez la proposition à l’aménagement actuel, demandez des retouches et appliquez le projet. Vous pouvez aussi annuler les travaux. |

| [Météo et ambiance](https://iipark.work/#weather) | [La vie entre deux missions](https://iipark.work/#life) |
| --- | --- |
| [![Météo et ambiance](../images/weather.webp)](https://iipark.work/#weather) | [![La vie entre deux missions](../images/life.webp)](https://iipark.work/#life) |
| Laissez la météo locale donner le ton, puis demandez au designer de transformer les gouttes de pluie en étoiles lumineuses. Observez les reflets bleus et dorés sur les allées avant de choisir l’effet final. | Pendant que vous attendez une livraison, Mina peut vous inviter à regarder une pluie d’étoiles filantes sur le toit. Votre réponse peut influencer son affection et sa confiance. Ignorer une invitation risque de réduire son affection. Ouvrez sa fiche pour retrouver vos promesses et vos souvenirs communs. |

| [Piloter sur un circuit éclairé au néon](https://iipark.work/#venues) | [Assister à une partie de Loups-garous](https://iipark.work/#werewolf) |
| --- | --- |
| [![Course de nuit sur le circuit du campus](../images/venue.webp)](https://iipark.work/#venues) | [![Douze joueurs autour de la table](../images/wolf-game.webp)](https://iipark.work/#werewolf) |
| Demandez au designer de créer un circuit, validez son emplacement et entrez sur la piste pour prendre le volant. | Construisez une cabane au clair de lune et laissez Iris animer la partie avec douze employés. Suivez les actions nocturnes, comparez les déclarations du jour avec les votes et découvrez les rôles de chacun à la fin. |

## Connecter un agent

| Intégration | Mode de connexion |
| --- | --- |
| Codex, Antigravity | Adaptateurs dédiés aux outils en ligne de commande `codex` et `agy`. |
| Claude Code, Hermes Agent, WorkBuddy Code, Qoder, Cursor, OpenCode, GitHub Copilot, Kimi Code, Kiro | Intégrations via Agent Client Protocol (ACP). Claude Code passe par Claude Agent ACP. |
| Agent ACP personnalisé | Indiquez l’exécutable et ses arguments dans les paramètres. Utilisez un agent qui communique en ACP via l’entrée et la sortie standard. |

Activez l’outil de votre choix, suivez les étapes de connexion et sélectionnez un modèle disponible. Les modèles, les outils et les quotas dépendent du fournisseur et du compte. Une tâche réelle peut transmettre au fournisseur des éléments du projet, consommer votre quota, exécuter des commandes et modifier des fichiers locaux. Choisissez avec soin le projet et le niveau d’accès.

<a id="source"></a>

## Exécuter l’application à partir des sources

Les commandes ci-dessous s’exécutent dans un terminal macOS. Installez Git, **Node.js 22.12+**, npm et Xcode Command Line Tools. Le module natif de géolocalisation a besoin des fichiers d’en-tête de Node dans `../include/node`, chemin relatif au dossier qui contient l’exécutable de Node.

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

Pour découvrir l’interface avec des données d’exemple, quittez l’application et lancez la commande suivante à la racine du dépôt. La vue de l’entreprise charge les données de démonstration dans un profil temporaire, distinct de votre espace de travail habituel.

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## Fonctionnement

```mermaid
flowchart TD
  UI["React · CampusCanvas"] <-->|window.iipark| Preload["Electron preload"]
  Preload <-->|IPC| Runtime["createIIParkRuntime"]
  Runtime --> Company["CompanyService"]
  Runtime --> Agents["LocalAgentEngine"]
  Runtime --> Projects["ProjectStore · Git"]
  Company -.->|CompanyStreamEvent| Preload
  Agents <--> MCP["SubagentMcpServer"]
  Agents --> Tools["Codex · Antigravity · ACP"]
```

**Suivez le parcours d’un clic dans le code.** Le processus de rendu React appelle [`window.iipark.company`][bridge] via la passerelle isolée du script de préchargement d’Electron. Les [gestionnaires IPC][ipc] vérifient la clé active `spaceKey` avant et après chaque appel asynchrone. L’[environnement d’exécution][runtime] relie les services de l’entreprise, le stockage des projets, les sessions des agents et le serveur local Model Context Protocol (MCP).

| API | Utilisation |
| --- | --- |
| `snapshot(spaceKey)` | Charger ensemble les effectifs, le plan du campus, les tâches, la file d’attente et les réunions. |
| `command(query)` | Envoyer une requête de type `CompanyQuery` avec une action comme `meeting_pause` ou `secretary_confirm`. |
| `onEvent(callback)` | S’abonner aux changements. Conserver la fonction renvoyée pour se désabonner à la fermeture de la vue. |
| `taskDetail(spaceKey, taskId)` | Consulter l’objectif, les projets associés, la chronologie, les éléments de travail et les assistants. |
| `robotTrace(spaceKey, taskId, robotId)` | Examiner l’activité d’un assistant précis sur cette tâche. |

Cet extrait du processus de rendu liste les décisions qui vous attendent sur la tâche sélectionnée. La vue fournit les valeurs actives de `spaceKey` et de `taskId`.

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

Les [événements de l’entreprise][types] portent une clé d’espace et un numéro de séquence. L’animation peut s’arrêter lorsque le plan est masqué. Les événements liés aux tâches et à la file d’attente continuent d’arriver au reste de l’interface. [CampusCanvas][canvas] dessine la scène isométrique avec Canvas 2D, planifie les images avec `requestAnimationFrame` et identifie les personnes et les salles à partir des coordonnées du pointeur.

### De la demande à la validation

1. [`office_item`][items] enregistre un titre et le champ `done_means`, qui précise le critère que l’employé doit satisfaire. Une même conversation peut suivre plusieurs éléments indépendamment.
2. [`subagent_spawn`][mcp] rattache un assistant à l’élément via `item_id`. L’attente de `subagent_wait` prend fin lorsqu’un événement pertinent survient. L’assistant peut demander une précision avec `subagent_ask_parent` ou transmettre un résultat avec `subagent_report_done`.
3. L’employé reçoit le rapport de l’assistant pour le vérifier. Des questions sans réponse ou des assistants encore au travail peuvent bloquer la livraison. L’employé peut poursuivre les échanges avec l’assistant initial via `subagent_send`.
4. L’[élément de travail][employee] prend l’un des états `in_progress`, `waiting`, `needs_you`, `done` ou `cancelled`. Un rapport livré est à l’état `done`. La validation et l’archivage ont chacun leur propre horodatage, `acceptedAt` et `archivedAt`.

### Espaces de travail et Git

| Mode de l’assistant | Emplacement du travail |
| --- | --- |
| `shared` | La copie de travail sélectionnée. Les autres processus utilisant ce répertoire voient les modifications. |
| `worktree` | Une arborescence de travail Git distincte, pour modifier des fichiers en parallèle. Si vous omettez `base_branch`, utilisez `copy_changes: false` pour partir du commit de `HEAD` sans reprendre les modifications locales. |
| `existing` | Un répertoire autorisé ou une arborescence de travail liée que vous sélectionnez explicitement. |

La [revue Git][git] distingue les modifications indexées, celles qui ne le sont pas et celles de la branche. Avant de créer un commit à partir d’une sélection, elle vérifie la branche, `HEAD` et les entrées sélectionnées dans l’index. Un index Git temporaire permet de ne retenir que ces entrées dans le commit tout en préservant les modifications ultérieures dans l’arborescence de travail.

### Données locales

Le profil par défaut se trouve dans `~/.iipark-community`. Définissez `IIPARK_COMMUNITY_DATA_DIR` avant le lancement pour utiliser un autre répertoire. L’espace de travail personnel suit cette structure sous `workspaces/personal/`.

```text
projects.json
sessions/
company/
├── company.json
├── people.json
├── meetings/
├── secretary/threads/
└── notes/<botId>/
    ├── soul.md
    ├── memory.md
    └── history/
```

Le [carnet][notes] conserve les consignes de travail dans `soul.md` et les notes de référence dans `memory.md`. Aucun de ces fichiers n’accorde de droits sur les outils. Gardez votre profil privé. Avant de partager des données de diagnostic, retirez les identifiants, les consignes envoyées aux modèles et le contenu du projet.

## Développement

`npm run build` compile dans l’ordre les [types et schémas du protocole][protocol], les [connecteurs][connector] et l’application de bureau. Cette dernière étape compile le processus principal en TypeScript, regroupe le script de préchargement avec esbuild et génère l’interface React avec Vite.

| Commande | Fonction |
| --- | --- |
| `npm run typecheck` | Vérifie les types dans les espaces de travail, y compris le processus principal, le préchargement et le rendu. |
| `npm test` | Lance les tests de l’application de bureau avec le moteur de test de Node et `tsx`. |
| `npm run dev:renderer` | Démarre Vite sur le port 5175. Après la première compilation, lancez `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start` dans un second terminal. |
| `npm run package:macos` | Génère une application de prévisualisation locale avec une signature ad hoc dans `build/local-preview/`. |

**Où intervenir dans le code.** Pour ajouter une action d’entreprise, partez de [`CompanyCommand`][types], suivez son traitement dans le [service][service] et reliez-la au [gestionnaire d’état du processus de rendu][store]. Pour intégrer un agent, consultez les [définitions des fournisseurs][providers] et la [configuration ACP][acp]. Pour les traductions, commencez par [`SUPPORTED_LOCALES`][locales] et les [catalogues de messages][messages].

## Licence

La licence [AGPL-3.0-only][license] couvre l’application de bureau et le reste du code propre au projet, à l’exception des paquets [protocol][protocol-license] et [connector][connector-license], placés sous licence Apache-2.0. Consultez les mentions relatives à [ORCA][orca] et à [agent-browser][agent-browser].

[bridge]: ../../apps/desktop/src/preload/index.ts
[ipc]: ../../apps/desktop/src/main/company/ipc.ts
[runtime]: ../../apps/desktop/src/main/runtime.ts
[types]: ../../apps/desktop/src/shared/company.ts
[canvas]: ../../apps/desktop/src/renderer/campus/CampusCanvas.tsx
[items]: ../../apps/desktop/src/main/agents/work-items.ts
[mcp]: ../../apps/desktop/src/main/agents/subagent-mcp-server.ts
[employee]: ../../apps/desktop/src/shared/employees.ts
[git]: ../../apps/desktop/src/main/workspace/git-review.ts
[notes]: ../../apps/desktop/src/main/company/notebook-repo.ts
[protocol]: ../../packages/protocol/src
[connector]: ../../packages/connector/src
[service]: ../../apps/desktop/src/main/company/service-base.ts
[store]: ../../apps/desktop/src/renderer/state/store.ts
[providers]: ../../apps/desktop/src/main/agents/providers.ts
[acp]: ../../apps/desktop/src/main/agents/external-agents.ts
[locales]: ../../packages/protocol/src/i18n.ts
[messages]: ../../apps/desktop/src/shared/messages
[license]: ../../LICENSE
[protocol-license]: ../../packages/protocol/LICENSE
[connector-license]: ../../packages/connector/LICENSE
[orca]: ../../apps/desktop/ORCA-LICENSE
[agent-browser]: ../../apps/desktop/AGENT-BROWSER-LICENSE
