# Primeros pasos

SelfDrive hace trabajar como un equipo de proyecto a las herramientas de programación con IA de tu ordenador (Claude Code, Codex, opencode):

- El **Gestor** planifica el trabajo, lo divide en tareas, se las da al desarrollador y revisa el resultado. Hablas con él en la ventana de chat.
- El **Desarrollador** escribe el código en una terminal real. Si quieres, tú también puedes escribir directamente en la terminal.
- El **Auditor** (opcional) verifica de forma independiente cada trabajo que se da por "terminado".

Los agentes trabajan sobre un tablero kanban común, se despiertan entre sí y siguen avanzando mientras no estás.

## Instalación

Una sola línea (macOS o Linux; la máquina no necesita nada más):

```bash
curl -fsSL https://github.com/badursun/SelfDrive/releases/latest/download/install.sh | sh
```

El instalador descarga el paquete de SelfDrive para tu plataforma y el Node.js oficial, verifica el checksum (SHA-256) de ambos,
los instala en `~/.selfdrive` e inicia SelfDrive como servicio (launchd en macOS, systemd en Linux; arranca solo al encender
la máquina). En Linux, si lo ejecutas como `root`, crea un usuario aparte, `selfdrive`, y SelfDrive se ejecuta con ese usuario.
Volver a ejecutar el mismo comando más adelante actualiza SelfDrive; los datos se conservan.

Al terminar la instalación, el navegador se abre solo (en Linux, el enlace se escribe en la terminal): `http://127.0.0.1:1881/#setup=ABCD-EFGH`.
Allí defines tu contraseña; los siguientes inicios de sesión (también a través del túnel) se hacen con ella. El código del enlace es de un solo uso y
solo puede leerlo la cuenta con la que se ejecuta SelfDrive: así nadie más en esa máquina, ni ningún otro programa, puede
definir la contraseña antes que tú. Si perdiste el enlace: `selfdrive setup-link`. Si lo ejecutas desde el código fuente, el enlace aparece en la
salida de `pnpm start`.

Después de la instalación, en la terminal: `selfdrive status`, `selfdrive logs`, `selfdrive restart`, `selfdrive rollback` (volver a
la versión anterior), `selfdrive uninstall` (desinstalar; detalles: [Instalación en una máquina nueva → Desinstalación](12-yeni-makineye-kurulum.md)).

### Desde el código fuente

Si quieres desarrollar o prefieres no usar el instalador (necesitas Node.js 24+ y pnpm):

```bash
git clone https://github.com/badursun/SelfDrive.git
cd SelfDrive
pnpm install
pnpm build
pnpm start
```

## Requisitos

- macOS o Linux (x64/arm64, glibc).
- Al menos una herramienta de agentes con la sesión iniciada en tu cuenta: `claude`, `codex` u `opencode`. Si no está instalada, puedes
  instalarla e iniciar sesión desde la ventana **herramientas de agentes** de SelfDrive.

Siguiente: [Suscripciones y sesiones existentes](02-abonelik-ve-oturumlar.md)
