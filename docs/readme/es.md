<h1 align="center">IIPark</h1>

<p align="center">
  <a href="../../README.md">English</a> · <a href="zh-CN.md">简体中文</a> · <a href="zh-TW.md">繁體中文</a> · <a href="ja.md">日本語</a> · <a href="ko.md">한국어</a> · <strong>Español</strong><br>
  <a href="fr.md">Français</a> · <a href="de.md">Deutsch</a> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="it.md">Italiano</a> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  Dirige un equipo de IA en una oficina de pixel art desde tu escritorio.<br>
  <a href="https://iipark.work">Sitio web</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">Descargar</a> · <a href="https://iipark.work/#work">Ver una tarea de principio a fin</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="Campus 1"> <img width="32%" src="../images/park-2.webp" alt="Campus 2"> <img width="32%" src="../images/park-3.webp" alt="Campus 3"></a>
</p>

<p align="center"><a href="#team">Equipo</a> · <a href="#campus">Campus</a> · <a href="#source">Código</a> · <a href="#architecture">Arquitectura</a></p>

Le encargas un proyecto a Mina y le explicas qué debe cumplir el resultado. Ella divide el trabajo, lo reparte entre asistentes de IA, revisa lo que han hecho y pasa por tu despacho cuando necesita que tomes una decisión. Entra en su estudio para seguir la ejecución de un comando, abrir un archivo o revisar los cambios por tu cuenta.

## Tu primer encargo

> Añade una cuenta atrás a la página de inicio del festival. Cuando empiece la venta de entradas, sustituye el contador por un botón de **Comprar entradas**. Deja que los visitantes elijan entre un pase de un día y uno de fin de semana. Enséñame qué ocurre un segundo antes y un segundo después de llegar a cero.

1. **Elige un proyecto.** Abre una carpeta local, conecta una cuenta de agente en Ajustes y elige a alguien del equipo. Dale acceso al proyecto y adjunta los archivos de referencia.
2. **Define el alcance.** Pídele a Iris, tu secretaria, que proponga un plan. Antes de confirmarlo puedes cambiar la persona responsable, el objetivo y los permisos de acceso al proyecto. También puedes ir al estudio de Mina y encargarle la tarea directamente.
3. **Sigue el trabajo.** Un asistente puede implementar el contador mientras otro comprueba la transición. Si el contador se queda en cero, Mina puede avisar al mismo asistente y revisar la corrección sin perder el contexto.
4. **Decide qué publicar.** Abre el informe, sigue los enlaces a los archivos y revisa las diferencias. Si falta comprobar la vista móvil, pídelo antes de aceptar la entrega. En el panel de Git, elige qué cambios preparados incluir en el commit.

En la [demostración de la venta de entradas](https://iipark.work/#work) verás cómo Mina detecta que falta el botón, vuelve a revisar el trabajo y te presenta el resultado.

| Explica la tarea a Iris, tu secretaria. | «Comprar» aparece a tiempo. Un clic muestra los tipos de entrada. |
| --- | --- |
| [![Explica la tarea a Iris, tu secretaria.](../images/secretary.webp)](https://iipark.work/#work) | [![«Comprar» aparece a tiempo. Un clic muestra los tipos de entrada.](../images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## El día a día con tu equipo

### Contratación, habilidades y memoria

| | Puesto | Ejemplo de tarea |
| :---: | --- | --- |
| <img alt="" width="50" src="../images/crew/01.png"> | **Desarrollo frontend** | Convierte este diseño en una página web fácil de usar también en el móvil. |
| <img alt="" width="50" src="../images/crew/02.png"> | **Gestión de producto** | Ordena las solicitudes de la semana por prioridad y enumera las funciones para la próxima versión. |
| <img alt="" width="50" src="../images/crew/03.png"> | **Análisis de datos** | Compara las dos últimas semanas e identifica en qué paso perdemos más usuarios. |
| <img alt="" width="50" src="../images/crew/04.png"> | **Control de calidad** | Prueba el registro e indica los pasos para reproducir cada error. |
| <img alt="" width="50" src="../images/crew/05.png"> | **Diseño visual** | Diseña iconos de tres estilos distintos para el nuevo producto. |
| <img alt="" width="50" src="../images/crew/06.png"> | **Edición de contenidos** | Redacta un anuncio de la actualización que nuestros usuarios entiendan fácilmente. |
| <img alt="" width="50" src="../images/crew/07.png"> | **Desarrollo backend** | Añade una API para filtrar pedidos por fecha. |
| <img alt="" width="50" src="../images/crew/08.png"> | **Investigación de usuarios** | Lee las entrevistas e identifica los tres problemas que más se mencionan. |

Describe el puesto que necesitas cubrir o elige un perfil predefinido. Si buscas a alguien de control de calidad, concreta qué esperas recibir, por ejemplo, los pasos para reproducir el fallo, las pantallas afectadas y una grabación breve. Puedes elegir por separado el modelo de cada empleado y el modelo predeterminado de sus asistentes.

La biblioteca de habilidades reúne instrucciones de la empresa, los empleados, los proyectos y las herramientas de los agentes. Importa un flujo de trabajo, vincula las habilidades de un proyecto a un empleado o desactiva una habilidad para un proyecto concreto. Así, la lista de comprobaciones para publicar puede acompañar al repositorio y la guía de estilo puede quedarse con la persona que redacta los textos.

Cada empleado tiene instrucciones de trabajo editables y un cuaderno aparte para lo que va aprendiendo. Comenta una entrega, revisa las notas resultantes y deshaz el cambio si la conclusión es demasiado general. «Comprobar el botón de compra al llegar a cero» corresponde a este proyecto. «Probar siempre los instantes de transición» puede servir para muchos otros.

### Reuniones que se convierten en tareas

Invita a personas de producto, ingeniería y pruebas. Añade los proyectos pertinentes y un orden del día. Para el festival, plantea si conviene poner las entradas a la venta por tandas o usar una cola. Menciona a alguien para darle la palabra, pausa la discusión, elige quién la retoma y pide una conclusión.

Si la pasarela de pago admite **200 personas por minuto**, convierte la decisión en dos tareas. Encarga a una persona limitar el acceso y a otra comprobar que los visitantes conserven su turno al actualizar la página. Edita las propuestas y asigna solo las que apruebes.

| ¿Vender entradas por tandas o usar una cola virtual? | El equipo elige la cola virtual. Pasarán 200 personas por minuto. |
| --- | --- |
| [![¿Vender entradas por tandas o usar una cola virtual?](../images/meeting.webp)](https://iipark.work/#work) | [![El equipo elige la cola virtual. Pasarán 200 personas por minuto.](../images/summary.webp)](https://iipark.work/#work) |

### Estudios, decisiones y entregas

- **Campus.** Busca personas y salas en el directorio. Abre un estudio desde el mapa o selecciona a quien espera en tu despacho para ir directamente al asunto que requiere tu atención.
- **Estudio.** Sigue la cronología, examina las herramientas que ha usado un asistente y abre los archivos relacionados. Una pregunta solicita información. Una solicitud de aprobación pide permiso para una operación concreta.
- **Despacho.** Una persona puede tener varios asuntos en curso. Responde a la pregunta correspondiente, solicita cambios o acepta un informe. Leer, aceptar y archivar son acciones independientes. Puedes recuperar una entrega archivada.

| Sigue el progreso | Todo listo. Mina viene a mostrarte el resultado. |
| --- | --- |
| [![Sigue el progreso](../images/studio.webp)](https://iipark.work/#work) | [![Todo listo. Mina viene a mostrarte el resultado.](../images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## Personaliza tu campus

| [Diseña el aspecto del equipo](https://iipark.work/#style) | [Remodela el campus](https://iipark.work/#build) |
| --- | --- |
| [![Prueba de un nuevo atuendo en el estudio](../images/style.webp)](https://iipark.work/#style) | [![Vista previa de una estación espacial](../images/build.webp)](https://iipark.work/#build) |
| Pide al estilista dos diseños para Mina, una bruja lunar y un gato espacial. Pruébalos, guarda tu favorito y observa cómo se mueve por la oficina. Puedes recuperar el aspecto anterior o pedir que rediseñe tu propio personaje. | Selecciona parcelas y describe el lugar que imaginas. Traslada los estudios a una nave espacial, conéctalos con caminos y añade un núcleo luminoso. Compara la propuesta con el diseño actual, pide ajustes y decide si aplicar los cambios. También puedes deshacer la remodelación. |

| [Clima y ambiente](https://iipark.work/#weather) | [La vida entre encargos](https://iipark.work/#life) |
| --- | --- |
| [![Clima y ambiente](../images/weather.webp)](https://iipark.work/#weather) | [![La vida entre encargos](../images/life.webp)](https://iipark.work/#life) |
| Deja que el tiempo de tu localidad marque el ambiente y pide al diseñador que transforme las gotas de lluvia en estrellas luminosas. Observa cómo quedan los reflejos dorados y azules sobre los caminos antes de elegir el efecto final. | Mientras esperas una entrega, Mina podría invitarte a ver una lluvia de estrellas desde la azotea. Tu respuesta puede influir en el afecto y la confianza. Ignorar una invitación puede reducir el afecto. En su perfil puedes repasar las promesas y los recuerdos que compartís. |

| [Conduce en un circuito de neón](https://iipark.work/#venues) | [Observa una partida de Hombres lobo](https://iipark.work/#werewolf) |
| --- | --- |
| [![Carrera nocturna en el circuito del campus](../images/venue.webp)](https://iipark.work/#venues) | [![Mesa con doce jugadores](../images/wolf-game.webp)](https://iipark.work/#werewolf) |
| Pide al diseñador un circuito de carreras, aprueba su ubicación y entra para ponerte al volante. | Construye una cabaña a la luz de la luna y deja que Iris dirija una partida con doce empleados. Sigue las acciones nocturnas, contrasta lo que dice cada persona durante el día con su voto y descubre los roles al final. |

## Conecta un agente

| Integración | Conexión |
| --- | --- |
| Codex, Antigravity | Adaptadores específicos para las herramientas de línea de comandos `codex` y `agy`. |
| Claude Code, Hermes Agent, WorkBuddy Code, Qoder, Cursor, OpenCode, GitHub Copilot, Kimi Code, Kiro | Integraciones mediante Agent Client Protocol (ACP). Claude Code utiliza Claude Agent ACP. |
| Agente ACP personalizado | Configura el ejecutable y sus argumentos en Ajustes. Usa un agente que se comunique por ACP a través de la entrada y la salida estándar. |

Activa la herramienta, sigue los pasos para iniciar sesión y elige un modelo disponible. Los modelos, las herramientas y los límites de uso dependen del proveedor y de la cuenta. Una tarea real puede enviar contexto del proyecto al proveedor, consumir tu cuota, ejecutar comandos y modificar archivos locales. Elige con cuidado el proyecto y los permisos.

<a id="source"></a>

## Ejecuta la aplicación desde el código fuente

Los siguientes comandos están pensados para la terminal de macOS. Instala Git, **Node.js 22.12+**, npm y Xcode Command Line Tools. El módulo nativo de geolocalización necesita los archivos de cabecera de Node en `../include/node`, ruta relativa al directorio que contiene el ejecutable de Node.

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

Para explorar la aplicación con datos de ejemplo, ciérrala y ejecuta el siguiente comando desde la raíz del repositorio. La vista de la empresa cargará esos datos en un perfil temporal, separado de tu espacio de trabajo habitual.

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## Cómo funciona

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

**Sigue el recorrido de un clic por el código.** El proceso de renderizado de React llama a [`window.iipark.company`][bridge] mediante el puente de precarga aislado de Electron. Los [manejadores de IPC][ipc] comprueban la clave activa `spaceKey` antes y después de cada llamada asíncrona. El [entorno de ejecución][runtime] conecta los servicios de la empresa, el almacenamiento de proyectos, las sesiones de los agentes y el servidor local de Model Context Protocol (MCP).

| API | Cuándo usarla |
| --- | --- |
| `snapshot(spaceKey)` | Carga a la vez la plantilla, la distribución del campus, las tareas, la cola y las reuniones. |
| `command(query)` | Envía una consulta de tipo `CompanyQuery` con una acción como `meeting_pause` o `secretary_confirm`. |
| `onEvent(callback)` | Suscríbete a los cambios. Guarda la función que devuelve para cancelar la suscripción al cerrar la vista. |
| `taskDetail(spaceKey, taskId)` | Consulta el objetivo, los proyectos asociados, la cronología, los asuntos y los asistentes. |
| `robotTrace(spaceKey, taskId, robotId)` | Examina la actividad de un asistente concreto en esa tarea. |

Este fragmento del proceso de renderizado enumera las decisiones que tienes pendientes en la tarea seleccionada. La vista proporciona los valores activos de `spaceKey` y `taskId`.

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

Los [eventos de la empresa][types] incluyen una clave de espacio y un número de secuencia. La animación puede detenerse cuando el mapa está oculto. Los eventos de las tareas y de la cola siguen llegando al resto de la interfaz. [CampusCanvas][canvas] dibuja la escena isométrica con Canvas 2D, programa los fotogramas con `requestAnimationFrame` y determina a qué persona o sala apuntan las coordenadas del cursor.

### Del encargo a la aceptación

1. [`office_item`][items] registra un título y `done_means`, la condición que debe cumplir el empleado. Una conversación puede llevar el seguimiento de varios asuntos por separado.
2. [`subagent_spawn`][mcp] vincula un asistente al asunto mediante `item_id`. La espera de `subagent_wait` termina cuando llega un evento relevante. El asistente puede pedir una aclaración con `subagent_ask_parent` o devolver un resultado con `subagent_report_done`.
3. El empleado recibe el informe del asistente para revisarlo. Las preguntas sin responder y los asistentes que aún trabajan pueden bloquear la entrega. El empleado puede seguir trabajando con el asistente original mediante `subagent_send`.
4. El [asunto][employee] registra uno de estos estados, `in_progress`, `waiting`, `needs_you`, `done` o `cancelled`. Al entregar el informe, pasa a `done`. La aceptación y el archivo tienen sus propias marcas de tiempo, `acceptedAt` y `archivedAt`.

### Espacios de trabajo y Git

| Modo del asistente | Dónde se realizan los cambios |
| --- | --- |
| `shared` | En la copia de trabajo seleccionada. Los demás procesos que usan el directorio ven los cambios. |
| `worktree` | En un árbol de trabajo de Git independiente para editar en paralelo. Si omites `base_branch`, usa `copy_changes: false` para partir del commit de `HEAD` sin copiar los cambios locales. |
| `existing` | En un directorio autorizado o un árbol de trabajo vinculado que elijas explícitamente. |

La [revisión de Git][git] distingue entre cambios preparados, sin preparar y de la rama. Antes de crear un commit, comprueba la rama, `HEAD` y las entradas seleccionadas del índice. Un índice temporal de Git permite incluir en el commit solo esas entradas preparadas y conservar en el árbol de trabajo las modificaciones posteriores.

### Datos locales

El perfil predeterminado se guarda en `~/.iipark-community`. Para usar otro directorio, define `IIPARK_COMMUNITY_DATA_DIR` antes de iniciar la aplicación. El espacio de trabajo personal se organiza así dentro de `workspaces/personal/`.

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

El [cuaderno][notes] guarda las instrucciones de trabajo en `soul.md` y las notas de consulta en `memory.md`. Ninguno de los dos archivos otorga permisos para usar herramientas. Mantén el perfil en privado. Antes de compartir datos de diagnóstico, elimina las credenciales, las instrucciones enviadas al modelo y el contenido del proyecto.

## Desarrollo

`npm run build` compila, en este orden, los [tipos y esquemas del protocolo][protocol], los [conectores][connector] y la aplicación de escritorio. Para la aplicación se compila el proceso principal de TypeScript, se empaqueta el script de precarga con esbuild y se genera la interfaz de React con Vite.

| Comando | Función |
| --- | --- |
| `npm run typecheck` | Comprueba los tipos de los espacios de trabajo, incluidos el proceso principal, la precarga y el renderizado. |
| `npm test` | Ejecuta las pruebas de escritorio con el ejecutor de pruebas de Node y `tsx`. |
| `npm run dev:renderer` | Inicia Vite en el puerto 5175. Después de la primera compilación, ejecuta `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start` en otra terminal. |
| `npm run package:macos` | Genera una compilación local de prueba con firma ad hoc en `build/local-preview/`. |

**Dónde hacer cambios.** Para añadir una acción de empresa, empieza por [`CompanyCommand`][types], sigue su recorrido por el [servicio][service] y conéctala al [almacén de estado del proceso de renderizado][store]. Para integrar un agente, revisa las [definiciones de los proveedores][providers] y la [configuración de ACP][acp]. Para trabajar en la traducción, empieza por [`SUPPORTED_LOCALES`][locales] y los [catálogos de mensajes][messages].

## Licencia

La licencia [AGPL-3.0-only][license] se aplica a la aplicación de escritorio y al resto del código propio del proyecto, salvo los paquetes [protocol][protocol-license] y [connector][connector-license], que usan Apache-2.0. Consulta los avisos de [ORCA][orca] y [agent-browser][agent-browser].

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
