# Proyecto compartido en dos máquinas: paso a paso

Ejemplo: tienes SelfDrive en marcha en tu Mac y quieres que un segundo equipo (gestor + desarrollador + auditor) trabaje en el mismo proyecto también en un
servidor Linux. El Mac será la **máquina principal**: solo allí se fusiona en main. El servidor trabaja en sus propias ramas.
Los dos usan el mismo repositorio de GitHub.

## 1. Instala SelfDrive en el servidor

1. Que Tailscale esté activo en el Mac y en el servidor, y en la misma cuenta.
2. En el Mac, selector de máquina → **Añadir y gestionar máquinas…** → activa la **Conexión entre máquinas**.
3. En la misma ventana, **Instalar en una máquina nueva** → **Crear comando de instalación**. Ejecuta el comando que aparece en el servidor como `root`.
   Al final muestra `Paired: <nombre del Mac>`; el servidor aparece en la lista **Máquinas emparejadas** del Mac.

Detalles: [Instalación en una máquina nueva](12-yeni-makineye-kurulum.md). Para las siguientes actualizaciones no hace falta el comando: tras ejecutar
`pnpm release` en el Mac, aparece **Actualizar** en la fila del servidor.

## 2. Instala las herramientas de agentes en el servidor e inicia sesión

Cambia al servidor con el selector de máquina (la pantalla pasa a él) → selector de máquina → **<servidor>: herramientas de agentes…**

1. Pulsa **Instalar** junto a las herramientas que vayas a usar (Claude Code, Codex, opencode). SelfDrive las instala en su propia carpeta.
2. **Iniciar sesión** junto a cada herramienta. La terminal se abre en el servidor y tú la ves en tu navegador; los datos de inicio de sesión se quedan en el servidor.

| Herramienta | Qué pasa en la terminal | Qué haces tú |
|---|---|---|
| **Claude Code** | Un enlace `claude.ai/oauth/authorize…` y la línea `Paste code here if prompted >` | Abre el enlace en tu navegador, apruébalo con tu cuenta de Claude, pega el código que te den en la terminal y pulsa Enter |
| **Codex** | La dirección `https://auth.openai.com/codex/device` y un código válido 15 minutos | Abre la dirección, inicia sesión con tu cuenta de ChatGPT y escribe el código; la terminal termina sola |
| **opencode** | Una lista de proveedores | Elige el proveedor con las flechas y pulsa Enter; si es una suscripción, abre el enlace que aparece; si es una clave de API, pégala |

Al terminar el inicio de sesión, la ventana de herramientas muestra **Sesión iniciada**. Una herramienta sin sesión iniciada aparece en **Para mí** (la campana de abajo a la izquierda)
con el botón **Iniciar sesión**.

## 3. Abre el repositorio como proyecto en el servidor (el acceso es automático)

Con el servidor en pantalla: **Nuevo proyecto** → **Desde una dirección git** → pega la dirección del repositorio (`git@github.com:usuario/repo.git`
o `https://github.com/usuario/repo`) → **Clonar y añadir**.

Si en tu Mac tienes sesión iniciada en GitHub CLI (`gh auth status`; si no, una vez `gh auth login`), la ventana muestra **Acceso: automático** y
SelfDrive hace lo siguiente por sí mismo:

1. El servidor genera su propia clave SSH para este repositorio (solo accede a este repositorio).
2. El Mac, con tu sesión de GitHub, añade esa clave al repositorio como **deploy key con permiso de escritura** ("SelfDrive · <servidor>").
3. El servidor clona el repositorio en su propia carpeta de proyectos (`/var/lib/selfdrive/selfdrive-projects/<repo>`); los agentes pueden enviar
   sus ramas desde aquí.

No tienes que entrar en GitHub ni copiar claves. Si el asistente de planificación está marcado, desmárcalo: el proyecto ya está planificado en el Mac.

- Necesitas permiso de administrador en el repositorio (para añadir la deploy key).
- Si cierras la sesión de gh (o le retiras la autorización a gh), las deploy keys que añadió gh también se borran de GitHub.
- **Repositorios fuera de GitHub / sin gh:** copia la clave de la sección **Clave SSH de esta máquina** de la misma ventana y añádela tú
  al repositorio (GitHub: Settings → Deploy keys → Add, "Allow write access"); luego clona.

## 4. Vincula los dos proyectos

Con el selector de máquina, **vuelve al Mac** → abre el proyecto en el Mac → **⋯** → **Proyecto compartido (con otra máquina)…**

- En la sección **El mismo repositorio en otras máquinas** aparece el proyecto del servidor (la misma dirección remota o el mismo primer commit).
- Elige **Máquina principal: esta máquina** → **Vincular**.

En la barra de herramientas de los dos lados aparece una insignia. Los agentes del servidor ahora solo trabajan en ramas `sd/<servidor>/…`; un hook de git
les impide hacer push a main.

## 5. Flujo diario

- **Dar trabajo:** el trabajo que deba hacerse en el servidor escríbeselo al gestor de allí con la pantalla en el servidor (o añádelo a su kanban).
  El desarrollador del servidor abre una rama `sd/<servidor>/<hilo>` por tarea, hace commits y envía la rama.
- **El Mac se entera:** el Mac hace pull del repositorio cada pocos minutos; las ramas y commits nuevos se notifican al gestor del Mac y
  aparecen en el hilo de esa rama en Comunicación → **Entre máquinas**.
- **Fusión:** el gestor del Mac hace que el auditor revise la rama; si el auditor la aprueba, la fusiona en main y la envía. Cuando la rama
  se fusiona, el hilo se cierra solo y se comunica "fusionada" al gestor del servidor. Si hay conflicto, se te pregunta.
- **Hablar:** cualquiera de los dos lados abre un hilo en Comunicación → **Entre máquinas** (una **Solicitud** espera la respuesta de la otra parte y se ve
  "se espera respuesta: aquí" en amarillo). Los agentes también usan el mismo buzón. **Cierra** el hilo terminado; lo encuentras en **Archivo**.
- **Seguimiento:** la campana de abajo a la izquierda muestra en un solo sitio todo lo que te espera en las dos máquinas.

## Consejo: hacer algo a mano en el servidor

Si necesitas ejecutar un comando en el servidor (p. ej. `git status` o mirar un log), no hace falta SSH: con el servidor en pantalla,
menú **⋯** del proyecto → **Terminal en este proyecto…**.

## Si hay problemas

- **El servidor no está en la lista / no se puede alcanzar:** ¿está Tailscale activo en las dos máquinas?; en el servidor, `selfdrive status`.
- **Al clonar, "No se pudo acceder al repositorio":** si el acceso automático no funcionó (no hay sesión de gh, no eres administrador del repositorio), añade la clave a mano.
- **"No tienes permiso para añadir una deploy key":** si el repositorio es de otra persona, pide a su propietario permiso de administrador o que añada él la clave.
- **"El mismo repositorio en otras máquinas" está vacío:** el repositorio no está abierto como proyecto en el servidor, o los dos lados apuntan a repositorios distintos.
- **El desarrollador del servidor no puede hacer push a main:** es el comportamiento esperado; basta con que envíe su rama.
- **Inicié sesión, pero la herramienta sigue en "sin iniciar sesión":** cierra y vuelve a abrir la ventana de herramientas (el estado se vuelve a leer).

Siguiente: [Solución de problemas](14-sorun-giderme.md)
