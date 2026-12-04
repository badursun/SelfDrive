# Solución de problemas

**El agente no arranca y dice "not installed".** Asegúrate de que la herramienta está instalada y en el `PATH` (`claude --version`,
`codex --version`). Si lo inicias desde la barra de menús, abre SelfDrive una vez desde la terminal con `pnpm start`.

**El gestor está parado y no avanza.** Mira si hay un aviso en la campana de la barra de herramientas. Puede que haya saltado el fusible; en el aviso elige "Reanudar"
o sube el límite del fusible. Asegúrate de que el Piloto automático está activado.

**La pregunta "¿Confiar en la carpeta?".** Claude la hace la primera vez que se abre en una carpeta. Elige **Sí** en la tarjeta que aparece en la
cabecera del agente.

**Límite alcanzado.** El proyecto se pausa solo y se reanuda a la hora en que se restablece el límite. La barra de dirección indica cuándo se
reanudará.

**Olvidé la contraseña.** En la máquina donde se ejecuta SelfDrive, `selfdrive reset-password` (desde el código fuente: `node scripts/reset-password.mjs`).
Se cierra la sesión de todos y se muestra un enlace de un solo uso para la contraseña nueva; ábrelo en esa máquina.

**Dice "Ataque de contraseñas: inicio de sesión cerrado temporalmente".** Si en diez minutos se prueban más de 30 contraseñas incorrectas desde distintas direcciones, SelfDrive cierra el inicio de sesión
para todos (también para ti) durante un máximo de 10 minutos; cuando se reabre, **Para mí** indica cuándo fue y cuántos intentos hubo. Si no fuiste tú,
otra persona tiene la dirección de tu túnel: cierra el túnel o cambia su dirección, y cambia tu contraseña si es corta. Mientras tanto, los agentes siguen
trabajando.

**¿Dónde están los datos?** En `~/.selfdrive/`: la base de datos, las skills que añadiste y el registro (`daemon.log`). Para otra ubicación usa
`SELFDRIVE_HOME`; para otro puerto, `SELFDRIVE_PORT`.

**La máquina no aparece en la lista de SelfDrive de la red.** Comprueba si SelfDrive está abierto en esa máquina, si tiene activada la **Conexión entre máquinas**
y si Tailscale está activo en las dos máquinas con la misma cuenta. Si sigue sin aparecer, escribe en **Si no está en la lista, introduce la dirección a mano** la
dirección de Tailscale de esa máquina (`100.x.y.z` o `maquina.tailnet.ts.net`).

**"Conexión rechazada" / "inalcanzable".** En la otra máquina, SelfDrive está cerrado, tiene desactivada la conexión entre máquinas o
Tailscale no está conectado. En servidores Linux, asegúrate de que el cortafuegos permite el tráfico que llega por la interfaz `tailscale0`.

**"El emparejamiento con esta máquina ya no es válido".** Se quitó el emparejamiento en la otra máquina. Vuelve a emparejarla desde la ventana Máquinas.

**¿Dónde están los emparejamientos y la identidad de la máquina?** En `~/.selfdrive/node.json` (esta máquina) y `~/.selfdrive/peers.json` (máquinas emparejadas,
con permisos que solo tú puedes leer). Si se borra `peers.json`, se pierden todos los emparejamientos.
