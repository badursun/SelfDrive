<p align="center">
  <img src="web/src/assets/self-drive-logo.png" alt="SelfDrive" width="360">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.tr.md">Türkçe</a> · <a href="README.de.md">Deutsch</a> · <b>Español</b> · <a href="README.ru.md">Русский</a>
</p>

<p align="center">
  <b>Ejecuta Claude Code, Codex y OpenCode como un equipo de desarrollo de IA autónomo.</b><br>
  Gestor, desarrollador y auditor en un mismo tablero kanban — sin supervisión durante la noche, en todas tus máquinas, con tus propias suscripciones.
</p>

<p align="center">
  <a href="https://github.com/badursun/SelfDrive/releases/latest"><img alt="Última versión" src="https://img.shields.io/github/v/release/badursun/SelfDrive"></a>
  <a href="LICENSE"><img alt="Licencia: Apache-2.0" src="https://img.shields.io/github/license/badursun/SelfDrive"></a>
  <img alt="macOS y Linux" src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-informational">
</p>

```bash
curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
```

SelfDrive ejecuta agentes de programación con IA como un pequeño equipo en tu propia máquina. Cada proyecto tiene un
**gestor** que planifica y revisa, un **desarrollador** que escribe el código en una terminal real y, de forma
opcional, un **auditor** independiente que verifica el trabajo terminado antes de aceptarlo. Comparten un tablero
kanban, se despiertan entre sí y siguen trabajando mientras no estás. Lo sigues y lo diriges todo desde el navegador.

<p align="center">
  <img src="docs/assets/selfdrive-board.png" alt="SelfDrive: gestor, desarrollador y auditor alrededor de un tablero kanban" width="900">
</p>

Los agentes son las herramientas de línea de comandos que ya usas: [Claude Code](https://code.claude.com/docs),
[Codex](https://github.com/openai/codex), [opencode](https://opencode.ai) o cualquier herramienta que hable el Agent
Client Protocol. Cada rol puede usar una distinta, siempre con tu propia suscripción.

**Idiomas:** la interfaz, los mensajes del daemon, la guía integrada y la app de la barra de menús de macOS están en
English, Türkçe, Deutsch, Español y Русский. El idioma sigue al de tu navegador; cámbialo en Ajustes → Apariencia o en
la pantalla de inicio de sesión. Los agentes te escriben en el idioma que elijas.

## Funciones

**Planificación y tablero**

- **Asistente de planificación de proyectos**: describe lo que quieres, elige una tecnología (propuesta por el gestor o
  la tuya) y el gestor escribe los documentos del proyecto, coloca en el tablero fases y tareas con criterios de
  aceptación y comprueba la coherencia del plan. Tú lo revisas, pides cambios y lo aceptas; solo entonces empieza el
  trabajo.
- **Gestor / desarrollador / auditor por proyecto**, cada uno con su propia herramienta, modelo, nivel de razonamiento
  y permisos. El gestor habla contigo en un chat con Markdown completo (tablas, enlaces, listas de tareas); el
  desarrollador trabaja en una terminal real en la que puedes escribir.
- **Tablero kanban** que los agentes leen y escriben mediante herramientas MCP: fases (`P01`, `P02`… a partir de los
  títulos), un límite de trabajo en curso, criterios de aceptación como líneas `- [ ]` e historial de cada movimiento.
- **Esperando tu respuesta**: una lista en la barra lateral con cada pregunta que necesita tu respuesta, de todos los
  proyectos. Solo el gestor escribe en ella: el desarrollador y el auditor le preguntan al gestor, que les responde o,
  cuando solo tú puedes decidir, añade la pregunta a la lista. Cada pregunta es una línea que parpadea; haz clic,
  escribe tu respuesta y envíala. Aunque respondas horas después, la respuesta llega al gestor con la pregunta, su
  motivo y su antigüedad.

**Verificar, no confiar**

- **Verificación en lugar de confianza**: SelfDrive registra qué cambió mientras se ejecutaba una tarea, ejecuta tus
  comprobaciones de «terminado» y (opcionalmente) hace que el auditor acepte o rechace el trabajo criterio por
  criterio. Lo rechazado vuelve al desarrollador con los hallazgos.
- **El navegador propio de los agentes**: los agentes de Claude y Codex reciben un navegador sin interfaz propio
  (Playwright MCP con un perfil desechable) para comprobar interfaces con evidencia textual: árbol de accesibilidad,
  consola, red. Nunca toca tu navegador ni tu pantalla y funciona en servidores sin pantalla. Ajustes → Navegador de los
  agentes lo desactiva.
- **Punto de control de git por cada tarea cerrada** (con diff y reversión en un clic) y un **informe matutino** de lo
  ocurrido.

**Sin supervisión**

- **Automático total**: latidos, el tablero avanza de fase en fase, un fusible contra autodespertares sin fin y un
  vigilante que detecta comandos colgados y presión de memoria crítica. Los agentes nunca se paran sin más: si te
  necesitan, la pregunta llega a tu lista, a una notificación y al informe matutino.
- **Progreso en vivo**: qué hace cada agente, con un reloj en marcha mientras el modelo prepara su respuesta y un
  aviso mientras compacta su conversación.
- **Límites de uso**: el uso por sesión y semanal de Claude y Codex se muestra en vivo; al alcanzar un límite el
  proyecto se pausa y se reanuda solo tras el reinicio del límite.
- **Agentes de respaldo**: hasta cuatro por rol. Los errores temporales del proveedor se reintentan; después, o ante
  un límite de uso o una sesión perdida, el siguiente agente toma el relevo con una nota de traspaso, y el principal
  vuelve después de la tarea. Un selector de modelos muestra contexto, razonamiento, precio de lista y si un modelo
  funciona con tu suscripción o por token.
- **Pausa y reinicio seguro**: los agentes llevan su paso actual a un punto seguro; SelfDrive se reinicia y los
  recupera en las mismas sesiones. Si cambias el modelo o los ajustes de un agente a mitad de turno, el cambio se
  aplica en cuanto termina ese turno.

**Varias máquinas**

- **Todas en una pantalla**: empareja el SelfDrive de otro ordenador con un código de un solo uso (por Tailscale o
  por internet a través de tu propio túnel https) y cambia todo el espacio de trabajo a él desde la barra lateral.
  Instálalo en una máquina nueva con un comando desde la tuya, actualízalo con un clic, abre terminales en ella,
  instala y conecta allí las herramientas de los agentes (el inicio de sesión se ejecuta en esa máquina y lo ves en tu
  navegador).
- **Un proyecto en dos máquinas**: vincula el mismo repositorio git en dos máquinas y elige la principal; la otra
  trabaja en sus propias ramas y no puede hacer push a main, y la principal fusiona cuando el auditor lo aprueba. Se
  vigilan los cambios de rama y las máquinas se comunican mediante un buzón con hilos (peticiones, respuestas, un
  archivo con búsqueda).
- **Mover un proyecto a otra máquina**: el tablero (se conservan los números de tarea), comentarios, historial,
  evidencias, chat y puntos de control viajan con él; los agentes empiezan de cero allí con una nota de traspaso (API
  local, ver abajo).
- **Proyectos desde una URL de git**: clona un repositorio directamente en la carpeta de proyectos de una máquina;
  para otra máquina, SelfDrive configura una deploy key con escritura solo para ese repositorio a través de tu propio
  inicio de sesión de `gh`.
- **Para mí**: una bandeja de entrada (la campana) para todo lo que te espera, en cada máquina: preguntas, pausas,
  tareas bloqueadas, sesiones a punto de caducar.

**Y además**

- **Skills**: incluidas y revisadas (planificación, TDD, depuración sistemática, revisiones de seguridad,
  Semgrep/CodeQL, un sistema de diseño para paneles de administración y más, ver
  [skills/NOTICE.md](skills/NOTICE.md)) y las tuyas; el gestor propone skills y tú las apruebas. Los **documentos del
  proyecto** se referencian desde `CLAUDE.md` / `AGENTS.md`.
- **App de la barra de menús** de macOS con resumen de proyectos, avisos como notificaciones, pausar/reanudar,
  reinicio seguro e iniciar/detener.

## Requisitos

- macOS o Linux (x64/arm64, glibc) — por ejemplo, un servidor al que accedes por Tailscale. La app de la barra de menús
  y el bloqueo del reposo son solo para macOS.
- Al menos una herramienta de agente con sesión iniciada: `claude`, `codex` u `opencode` (SelfDrive puede instalarlas
  por ti).
- Para el navegador de los agentes en un servidor Linux, las bibliotecas de sistema de Chromium una vez, como root:
  `npx playwright install-deps chromium` (Chromium en sí se descarga en el primer uso).
- Solo desde el código fuente: Node.js 24 o posterior y pnpm; las Xcode Command Line Tools para compilar la app de la
  barra de menús.

## Instalación

El comando del principio descarga el paquete de la versión para tu plataforma y la compilación oficial de Node.js,
comprueba ambos con el sha256 fijado en el manifiesto de la versión, instala en `~/.selfdrive` e inicia SelfDrive como
servicio (launchd o systemd). No hace falta nada más en la máquina. En Linux como root crea un usuario `selfdrive` y
se ejecuta como ese usuario. Al final abre (o, en un servidor, imprime) un enlace de un solo uso,
`http://127.0.0.1:1881/#setup=ABCD-EFGH`: ábrelo **en esa máquina** y elige una contraseña. Solo la cuenta con la que
se ejecuta SelfDrive puede leer el código que contiene, así que nadie más en esa máquina puede fijar la contraseña
antes que tú.

El comando `selfdrive` gestiona la instalación:

| Comando | |
|---|---|
| `selfdrive status` / `logs` / `version` | estado, registro, versión instalada |
| `selfdrive start` / `stop` / `restart` | el servicio |
| `selfdrive update` / `rollback` | la versión más reciente / volver a la anterior (volver a ejecutar el instalador también actualiza) |
| `selfdrive setup-link` | muestra de nuevo el enlace de configuración |
| `selfdrive reset-password` | vuelve a la configuración inicial si se pierde la contraseña |
| `selfdrive uninstall` | lo elimina (tus proyectos no se tocan) |

### Desde el código fuente

```bash
git clone https://github.com/badursun/SelfDrive.git
cd SelfDrive
pnpm install
pnpm build
pnpm start
```

`pnpm start` imprime el enlace de configuración de un solo uso: ábrelo **en la misma máquina** y elige una
contraseña. Los inicios de sesión posteriores, también a través de un túnel, usan esa contraseña. Si la olvidas:
`node scripts/reset-password.mjs` imprime un enlace nuevo.

Para desarrollo (recarga automática, interfaz en el puerto 5317): `pnpm dev`.

App de la barra de menús (opcional): `menubar/build.sh --install` compila y abre `~/Applications/SelfDrive Menu.app`.

### En otra máquina, desde la tuya

**Máquinas → Instalar en una máquina nueva** da un comando de una línea
(`curl -fsSL http://<tailnet-ip>:1881/mesh/install/<token> | sh`, válido 30 minutos). Ejecútalo en la máquina nueva:
instala desde la versión de tu máquina y se empareja con ella al final. Las actualizaciones posteriores son un clic
(**Actualizar** en la fila de esa máquina).

## Primer proyecto

1. **Añadir proyecto**: elige una carpeta o pega una URL de git. Se leen el `CLAUDE.md` / `AGENTS.md` del proyecto.
2. En la cabecera de cada agente elige la herramienta, el modelo y los permisos. Los modos bypass ejecutan comandos
   sin preguntar: úsalos solo con código en el que confíes.
3. Pulsa **Iniciar** y dile al gestor qué quieres construir (o deja que primero el asistente de planificación escriba
   el plan).
4. Activa **Automático total** al irte; el tablero sigue avanzando y todo lo que te necesite llega a tu lista
   **Esperando tu respuesta**, a una notificación y al informe matutino.

La aplicación incluye una guía paso a paso con capturas (el icono del libro, abajo a la izquierda), también en
[docs/help](docs/help/es/01-baslarken.md): [Español](docs/help/es/01-baslarken.md) ·
[English](docs/help/en/01-baslarken.md) · [Türkçe](docs/help/01-baslarken.md) ·
[Deutsch](docs/help/de/01-baslarken.md) · [Русский](docs/help/ru/01-baslarken.md).

## Datos y configuración

Todo el estado vive en `~/.selfdrive/`: la base de datos SQLite, el hash de la contraseña, tus propias skills, los
registros. En tus proyectos no se escribe nada salvo lo que hagan los agentes y, si añades documentos del proyecto,
`docs/agents/` y un bloque marcado en `CLAUDE.md` / `AGENTS.md`.

| Variable | Predeterminado | |
|---|---|---|
| `SELFDRIVE_PORT` | `1881` | puerto HTTP |
| `SELFDRIVE_HOME` | `~/.selfdrive` | carpeta de datos |

Puedes añadir herramientas de agente propias sin código en `~/.selfdrive/adapters.json`; consulta
[docs/guide.tr.md](docs/guide.tr.md).

**API local** (para scripts en la misma máquina; solo loopback, token en `~/.selfdrive/local-token`, cabecera
`x-selfdrive-local`): `GET /api/local/summary`, pausar/reanudar/ejecutar un proyecto, `POST /api/local/safe-restart`,
`POST /api/local/projects/:id/agents/:role/message` y mover un proyecto con `GET /api/local/projects/:id/export` +
`POST /api/local/projects/import` (copia la carpeta en sí con rsync o git).

## Seguridad

- El daemon solo escucha en `127.0.0.1`. El acceso remoto depende de ti (un túnel como cloudflared o ngrok); lo
  protegen la contraseña, una cookie de sesión HttpOnly y comprobaciones de mismo origen.
- Las máquinas emparejadas (opcional, desactivado por defecto) se comunican por Tailscale mediante un listener aparte,
  ligado a la dirección del tailnet, que solo sirve rutas entre máquinas, o por https. Cada lado guarda solo un hash
  del token que emitió; un par no puede añadir ni quitar máquinas en el otro lado.
- La primera contraseña solo puede fijarse desde la propia máquina, con el enlace de configuración de un solo uso.
- La API local solo acepta peticiones loopback con el token vigente, comprobado antes de leer el cuerpo de la
  petición.
- Un agente en modo de permisos bypass es una shell remota. Pon una autenticación fuerte delante de cualquier túnel.

## Estructura del proyecto

```
server/      daemon: orquestador, adaptadores de agentes, servidor MCP, vigilante, informes
web/         interfaz del navegador (React + xterm.js)
menubar/     app de la barra de menús de macOS (Swift)
i18n/        traducciones de la interfaz (en, de, es, ru; el texto original es turco)
skills/      skills incluidas con sus licencias (skills/NOTICE.md)
agent-kit/   la skill de SelfDrive que se carga en cada agente
tests/       pruebas unitarias (tests/unit) y de extremo a extremo con agentes simulados (tests/e2e)
docs/        guía de usuario en cinco idiomas (docs/help/), capturas
scripts/     instalador, versiones, restablecer contraseña, herramientas de traducción
```

## Desarrollo

```bash
pnpm test         # pruebas unitarias
pnpm test:e2e     # daemons reales con agentes simulados, sin gastar suscripción
pnpm typecheck
pnpm build
pnpm i18n:check   # todos los textos de la interfaz traducidos
```

Para traductores: `pnpm i18n:extract` añade los textos nuevos a `i18n/locales/*.json`, después
`node scripts/i18n-validate.mjs`.

Paquetes de versión: `pnpm release` los compila desde el código confirmado en `release/` (los paquetes de Linux
necesitan Docker); `pnpm release:publish` sube el más reciente como versión de GitHub, que luego usa el instalador.

## Licencia

Apache License 2.0 — ver [LICENSE](LICENSE). Úsalo, modifícalo, haz un fork, distribúyelo; conserva el archivo
[NOTICE](NOTICE) (y su atribución) en copias y obras derivadas. Las skills incluidas mantienen sus propias licencias
([skills/NOTICE.md](skills/NOTICE.md)).
