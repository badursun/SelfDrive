# Instalación en una máquina nueva

Instalas SelfDrive en otro ordenador o servidor con un solo comando, desde tu SelfDrive en marcha. Al terminar la instalación, la máquina
nueva queda emparejada con la tuya y aparece en el selector de máquina.

## Requisitos

| Dónde | Qué |
|---|---|
| **Máquina de origen** (donde se ejecuta SelfDrive) | Conexión entre máquinas **activada**; Tailscale activo; un paquete de versión listo (ver abajo). |
| **Máquina nueva** | macOS o Linux (x64/arm64, glibc — Ubuntu, Debian, Fedora…). En la misma cuenta de Tailscale y con Tailscale activo. `curl` y `tar`. |

La máquina nueva **no necesita** Node.js, compilador ni npm; el instalador trae su propio Node. No se admiten sistemas basados en musl
como Alpine.

## Paso a paso

**1. Prepara el paquete de versión (en la máquina de origen, una vez).** En la carpeta de SelfDrive:

```
pnpm release
```

Solo toma el código con commit; genera paquetes con las dependencias ya preparadas para macOS, Linux x64 y Linux arm64 (los paquetes de Linux
se compilan con Docker y tardan unos minutos). Vuelve a ejecutarlo cada vez que actualices SelfDrive.

**2. Obtén el comando de instalación.** Selector de máquina → **Añadir y gestionar máquinas…** → **Instalar en una máquina nueva** → **Crear comando de instalación**.
Aparece un comando parecido a este (válido 30 minutos):

```
curl -fsSL http://100.x.y.z:1881/mesh/install/… | sh
```

Si estás en una máquina que no tienes delante y sin contraseña, `selfdrive invite` también te da el mismo comando en la terminal.

**3. Ejecuta el comando en la máquina nueva.**

- **Servidor Linux:** como `root` (`sudo -i` o SSH como root). El instalador crea un usuario del sistema llamado `selfdrive`
  y ejecuta SelfDrive con él; los agentes **nunca se ejecutan como root**. Los datos van a `/var/lib/selfdrive/.selfdrive`.
- **Mac o tu propia cuenta de Linux:** con tu propio usuario (no root). Los datos van a `~/.selfdrive`.

El instalador hace lo siguiente, en orden, y escribe cada paso en pantalla:

1. Detecta la plataforma y obtiene la información de versión.
2. Descarga Node.js de nodejs.org y el paquete de SelfDrive de la máquina de origen; compara el **checksum SHA-256** de ambos con el valor
   de la información de versión. Si no coincide, se detiene sin instalar nada.
3. Lo instala y lo inicia como servicio (macOS: launchd, Linux: systemd). Arranca solo al encender la máquina y, si falla, vuelve a levantarse.
4. Activa la conexión entre máquinas y se **empareja** con la máquina de origen.

La última línea muestra `✓ SelfDrive … installed` y `Paired: …`.

**4. Empieza a usar la máquina nueva.** En la máquina de origen, elige la máquina nueva en el selector de máquina; la pantalla cambia a ella. No hace falta
poner una contraseña aparte en la máquina nueva: la gestionas desde la máquina de origen, a través del emparejamiento. Si quieres, más adelante puedes definir
la contraseña propia de esa máquina con el enlace de un solo uso que da `selfdrive setup-link`; como el código solo puede leerlo la cuenta con la que se ejecuta
SelfDrive, nadie más en esa máquina puede poner una contraseña antes que tú.

- **Herramientas de agentes:** selector de máquina → **… herramientas de agentes…**. Instala desde ahí Claude Code, Codex u opencode.
- **Iniciar sesión:** en la misma ventana, **Iniciar sesión**; el flujo de inicio de sesión de la herramienta se abre en esa máquina y tú lo ves en tu navegador. Así
  activas tu suscripción; los datos de inicio de sesión se quedan en esa máquina.
- **Proyecto:** cada proyecto se ejecuta en la máquina donde está su código. La ventana de nuevo proyecto muestra las carpetas de esa máquina y
  empieza en la **Carpeta del proyecto**: `~/Developer/projects` si existe; si no, `~/selfdrive-projects` (en un servidor Linux,
  `/var/lib/selfdrive/selfdrive-projects`). Si no eliges carpeta y solo escribes un nombre, el proyecto se crea en esta carpeta, en su propia
  subcarpeta.

## Comandos en la máquina nueva

| Comando | Qué hace |
|---|---|
| `selfdrive status` | versión, servicio, si está en marcha |
| `selfdrive logs` | sigue el registro |
| `selfdrive restart` / `stop` / `start` | gestiona el servicio |
| `selfdrive pair-code` | código de emparejamiento de 10 minutos para esta máquina (para añadirla desde otra) |
| `selfdrive invite` | comando de instalación desde esta máquina para otra |
| `selfdrive setup-link` | vuelve a mostrar el enlace de un solo uso para la primera contraseña |
| `selfdrive reset-password` | borra la contraseña, cierra la sesión de todos y da un enlace para una contraseña nueva |
| `selfdrive rollback` | vuelve a la versión anterior |
| `selfdrive uninstall` | quita el servicio y el programa (los datos se conservan) |

## Desinstalación

En una terminal de esa máquina (en Linux, como `root` o con `sudo`):

```
selfdrive uninstall
```

Detiene y quita el servicio, y borra el programa y su propio Node.js. **Los datos se conservan** (proyectos, emparejamientos, herramientas de agentes y
sus sesiones): `~/.selfdrive` (en un servidor Linux, `/var/lib/selfdrive/.selfdrive`). Si también quieres borrarlos, ejecuta la línea `rm -rf …`
que muestra el comando al final. En Linux también se conserva el usuario que creó el instalador; para borrarlo del todo:
`sudo userdel -r selfdrive` (se elimina junto con su carpeta personal, los proyectos que contenga y sus claves SSH).

Quita también la máquina de la lista de las demás máquinas: en la máquina principal, Máquinas → **papelera** en la fila de esa máquina. Las deploy keys de GitHub
que se le dieron a través de SelfDrive también se borran de GitHub en ese momento (la ventana de confirmación indica qué repositorios
son).

## Actualización

Prepara el paquete nuevo en la máquina de origen con `pnpm release`. En la ventana Máquinas, en la fila de la máquina emparejada que ejecuta una versión distinta,
aparece **Actualizar**: al pulsarlo, esa máquina descarga el paquete, verifica su checksum, pasa a la versión nueva y se reinicia, y la fila
se actualiza con la versión nueva. Una máquina con agentes en marcha no se actualiza (pausa primero el proyecto). Con un paquete que cambia la versión de Node,
vuelve a ejecutar el comando de instalación en la máquina. Los datos, los emparejamientos, las herramientas de agentes instaladas y sus sesiones se conservan; la versión
anterior se guarda para `selfdrive rollback`.

## Si hay problemas

- **"checksum mismatch"**: el archivo descargado está dañado o ha sido modificado. No se instaló nada; vuelve a intentarlo y, si persiste, vuelve a ejecutar
  `pnpm release` en la máquina de origen.
- **"este enlace de instalación no es válido o ha caducado"**: pasaron 30 minutos; obtén un comando nuevo.
- **"127.0.0.1:1881 is in use"**: en esa máquina ya hay un SelfDrive (u otra cosa) usando este puerto.
  Si estás actualizando, el instalador detiene su propio servicio; si no, indica otro puerto con `SELFDRIVE_PORT=1882`.
- **No se emparejó**: la instalación está completa igualmente. Empareja a mano desde la ventana Máquinas; en la máquina nueva, el código
  lo da `selfdrive pair-code`.
- **Detalles**: `selfdrive logs` (en macOS y en la instalación de usuario, `~/.selfdrive/daemon.log`; en un servidor Linux instalado como root, el registro del sistema: `sudo journalctl -u selfdrive`).

Siguiente: [Proyecto compartido en dos máquinas](13-iki-makine-ortak-proje.md)
