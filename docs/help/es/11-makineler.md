# Máquinas: varios ordenadores, una sola pantalla

Si SelfDrive también se ejecuta en otros ordenadores (un segundo Mac, un servidor Linux…), puedes gestionarlos todos desde una sola pantalla. Cada proyecto se ejecuta en la máquina donde está su código; la pantalla solo cambia qué máquina estás mirando.

## Selector de máquina

Encima de la sección Proyectos está la fila **MÁQUINA**. Al hacer clic se listan las máquinas emparejadas; al elegir una, todo el espacio de trabajo (proyectos, agentes, kanban, uso, sistema) pasa a esa máquina. Mientras miras una máquina remota, la fila se colorea y muestra **REMOTA**; el nombre de la máquina también aparece en el título de la pestaña del navegador.

Si no se puede alcanzar la máquina remota, aparece un aviso tanto debajo de la fila como encima del área principal. Cuando vuelve la conexión, la pantalla se actualiza sola; con **Volver a esta máquina** regresas cuando quieras.

## Emparejar dos máquinas

1. **En las dos máquinas**: selector de máquina → **Añadir y gestionar máquinas…** → activa la **Conexión entre máquinas**. Si está desactivada, ninguna máquina puede conectarse.
2. En la máquina que se va a añadir, pulsa **Crear código de emparejamiento**. Aparece un código de un solo uso válido durante 10 minutos (p. ej. `K7M-Q3X`).
3. En la otra máquina, busca esa máquina en la sección **Añadir máquina**, escribe el código y pulsa **Emparejar**.

El emparejamiento es bidireccional: las dos máquinas se ven en la lista. Si una máquina no se puede alcanzar desde la otra (p. ej. no tiene dirección de internet), el emparejamiento es unidireccional y la ventana te lo indica.

## Vía de conexión

| Vía | Cuándo | Qué necesita |
|---|---|---|
| **Tailscale** (recomendado) | Si las máquinas están en la misma cuenta de Tailscale | Que Tailscale esté activo en las dos máquinas. **Buscar SelfDrive en la red** las encuentra solo. |
| **Internet** | Una máquina que no usa Tailscale | Una dirección **https** de la máquina de destino, abierta con tu propio túnel (p. ej. Cloudflare Tunnel). Se escribe en el campo **Dirección de internet** de esa máquina. |

En la vía Tailscale, SelfDrive abre una puerta aparte solo en la dirección de Tailscale de esa máquina (`100.x.y.z:1881`); por esa puerta solo pasan las solicitudes entre máquinas y no se abre ningún puerto a internet. En la vía Internet se rechaza el `http` sin cifrar.

## Instalar SelfDrive en una máquina nueva

Desde aquí puedes instalarlo con un solo comando en una máquina sin SelfDrive: **Instalar en una máquina nueva** → ejecuta el comando en la máquina nueva →
al terminar la instalación se empareja sola. Explicación paso a paso: [Instalación en una máquina nueva](12-yeni-makineye-kurulum.md).

## Terminal en la máquina

Selector de máquina → **… terminal…** (o el menú **⋯** del proyecto → **Terminal en este proyecto…**) abre una shell real en la máquina que está
en pantalla; también funciona en máquinas remotas. En un servidor, la terminal se abre con el usuario con el que se ejecuta SelfDrive (`selfdrive` en la instalación,
no root).

- Cerrar la ventana no cierra la terminal: al volver a abrirla aparece la misma sesión, con su historial. Como máximo 8 terminales por máquina.
- **Nueva terminal** la abre en la carpeta personal; con **en otra carpeta…** puedes abrirla en la carpeta de un proyecto. "Terminal en este proyecto…"
  muestra la terminal abierta en esa carpeta si la hay; si no, abre una nueva.
- La **×** de la lista cierra la terminal (también termina el proceso que se esté ejecutando dentro).
- Si SelfDrive se reinicia en esa máquina (p. ej. por una actualización), las terminales se cierran. Una máquina con terminales abiertas no se actualiza
  con **Actualizar**.

## Herramientas de agentes e inicio de sesión

Selector de máquina → ventana **herramientas de agentes**: muestra si Claude Code, Codex y opencode están instalados en la máquina que está en pantalla,
su versión y si tienen la sesión iniciada.

- **Instalar / Actualizar / Quitar:** la herramienta se instala desde npm en la carpeta propia de SelfDrive (`~/.selfdrive/tools`). Antes de instalarla se
  consulta el paquete en npm: si está obsoleto, no se instala; si lleva mucho tiempo sin publicarse, se muestra una advertencia.
- **Iniciar sesión:** el flujo de inicio de sesión propio de la herramienta se abre en una terminal real de esa máquina y tú lo ves en el navegador. Así puedes
  activar tu suscripción incluso en un servidor que no tienes delante. Codex inicia sesión con un código de dispositivo (enlace + código); Claude Code
  y opencode te dan un enlace y, al aprobarlo, pegas el código en la terminal. Los datos de inicio de sesión se quedan en esa máquina.

## Proyecto compartido: el mismo proyecto en dos máquinas

Ejemplo de principio a fin (instalación, inicio de sesión, acceso al repositorio, vinculación, flujo diario): [Proyecto compartido en dos máquinas](13-iki-makine-ortak-proje.md).

Si el mismo repositorio git está abierto como proyecto en las dos máquinas, puedes vincularlos; por ejemplo, equipos de agentes distintos trabajan
en la misma aplicación en el Mac y en el servidor.

**Vincular:** menú **⋯** del proyecto → **Proyecto compartido (con otra máquina)…**. La ventana lista los proyectos de las máquinas emparejadas que usan el mismo repositorio (la misma
dirección remota o el mismo primer commit); elige la **máquina principal** y pulsa **Vincular**. En un proyecto vinculado aparece una pequeña insignia en la barra de herramientas
(un icono de fusión en la máquina principal y un icono de rama en la otra).

**Reglas:**
- El código fluye a través del **repositorio remoto (origin)** común.
- La máquina que no es la principal solo trabaja en ramas `sd/<maquina>/<hilo>` y hace push de su rama a origin; **no puede hacer push a main**
  (SelfDrive coloca allí un hook de git; si ya existe otro hook, no lo toca y te lo indica).
- El gestor de la máquina principal fusiona esas ramas en main **tras la aprobación del auditor**; si hay conflicto, te pregunta.
- En la máquina principal, SelfDrive hace pull de origin cada pocos minutos; informa al gestor de los eventos de rama nueva, commit nuevo, fusión y
  eliminación.

**Buzón:** encima de la pestaña Comunicación aparece la elección **En esta máquina / Entre máquinas**. En la vista Entre máquinas:
- A la izquierda, los **hilos**: el título de cada hilo, su último mensaje y de quién se espera respuesta ("se espera respuesta: aquí" en amarillo).
  Pestañas **Abiertos** y **Archivo**; la búsqueda busca tanto en los títulos como en los mensajes.
- A la derecha, la **línea de tiempo** del hilo seleccionado: quién (máquina + rol) escribió a quién, si es un mensaje, una solicitud o una respuesta, y los eventos de git.
- Abajo, el cuadro de escritura: **Para** (el gestor, el desarrollador o el auditor de la otra máquina) y **Respuesta / Solicitud**.
- Cuando termina el hilo, **Cerrar**: pasa al archivo en las dos máquinas; se reabre con un clic. Los eventos de una rama se agrupan en su propio hilo,
  y cuando la rama se fusiona en main, el hilo se cierra solo.

Si la otra máquina está apagada en ese momento, el mensaje se queda aquí como "pendiente de envío" y se envía solo cuando la máquina se enciende.

Los agentes también usan el mismo buzón (`shared_mail_send`, `shared_mail_list`, `shared_mail_close`); una solicitud que llega de la otra máquina
le llega al agente correspondiente con el hilo y el remitente en su encabezado.

## Seguridad

- Nadie que no conozca el código puede emparejar; tras 5 intentos fallidos, el código deja de ser válido.
- Las dos máquinas emparejadas se conectan entre sí con un token largo y aleatorio. Cada máquina guarda solo el hash del token que ella misma emitió.
- Una máquina emparejada puede gestionarte con permisos completos (incluido iniciar agentes y enviar mensajes). Empareja solo tus propias máquinas.
- Una máquina emparejada no puede gestionar tu lista de máquinas: no puede generar códigos de emparejamiento ni añadir máquinas nuevas.
- Tu navegador nunca se conecta directamente a otra máquina; las solicitudes pasan por el SelfDrive que tienes delante. Tu contraseña de inicio de sesión se queda en la máquina.
- **Quitar** elimina el emparejamiento en los dos lados (si la otra máquina está encendida, también se le avisa). No se tocan los proyectos. Las deploy keys
  de GitHub dadas a esa máquina con "Desde una dirección git" también se borran de GitHub; la ventana de confirmación indica qué repositorios son.

## A tener en cuenta

- SelfDrive debe usar el mismo protocolo en las dos máquinas; si las versiones son incompatibles, se indica durante el emparejamiento.
- Todavía no se pueden repartir los agentes de un proyecto entre máquinas distintas (el gestor en una y el desarrollador en otra); cada proyecto se ejecuta en una sola máquina.

Siguiente: [Instalación en una máquina nueva](12-yeni-makineye-kurulum.md)
