# Primer proyecto: el asistente de planificación

## 1. Añade el proyecto

Pulsa el botón **+** del encabezado **PROYECTOS**, arriba a la izquierda.

![Nuevo proyecto](../img/new-project.png)

- **Carpeta**: dónde estará el proyecto. El explorador de la parte superior de la ventana muestra las carpetas de la máquina que está en pantalla y empieza en
  la **carpeta de proyectos** de esa máquina (`~/Developer/projects` si existe; si no, `~/selfdrive-projects`).
  - Cada parte de la barra de ruta se puede pulsar; **Carpeta del proyecto** / **Inicio** te llevan allí; el cuadro **filtrar…** acota la lista; el icono del
    ojo muestra los archivos ocultos; **Nueva carpeta** crea una carpeta donde estás y la selecciona.
  - Primero se listan las carpetas y luego los archivos, en color atenuado (con tamaño y fecha). Los repositorios git aparecen con una carpeta roja; la tecnología
    (Node, Go, Python…) y los que ya son proyectos de SelfDrive se muestran con una etiqueta.
  - Un clic selecciona, doble clic o Enter entra, Backspace sube a la carpeta superior y las flechas te mueven.
  - La vista previa de la derecha describe la carpeta seleccionada: su contenido, la rama git, CLAUDE.md / AGENTS.md y el principio del README.
  - Si escribes una ruta en el campo **Carpeta** y pulsas Enter, el explorador va allí. Si no eliges ninguna carpeta y solo escribes un **Nombre**,
    el proyecto se crea en la carpeta de proyectos, en su propia subcarpeta.
- **Empezar con el asistente de planificación**: déjalo marcado si empiezas desde cero.

## 2. ¿Qué vas a hacer?

El asistente tiene cuatro pasos. En el primero describes el proyecto: qué hará, quién lo usará, las funciones imprescindibles y
las restricciones. Si la carpeta ya tiene código, marca la última casilla; el gestor lo leerá primero.

![Asistente: qué vas a hacer](../img/plan-brief.jpg)

## 3. Tecnología

- **Que lo sugiera la IA**: el gestor prepara 2-3 opciones; de cada una ves sus componentes, ventajas, inconvenientes y por qué encaja.
  Elige una.
- **Lo decidiré yo**: escribe las tecnologías que quieres usar.

![Asistente: tecnología](../img/plan-stacks.jpg)

Al pulsar **Iniciar la planificación**, el gestor se pone a trabajar. Puedes cerrar la ventana; la planificación sigue en segundo plano y,
cuando esté lista, la ventana se vuelve a abrir.

## 4. Planificación: cómo organiza el gestor el proyecto

El gestor sigue los pasos de la skill **project-planning**, incluida en SelfDrive:

1. **Entiende:** lee el resumen y la tecnología elegida; si la carpeta tiene código, primero lo examina. Aclara qué entra y qué queda fuera del alcance, quiénes
   son los usuarios y qué significa "terminado".
2. **Escribe los documentos** (en `docs/agents/`; aparecen en el panel Documentos):
   - **brief**: problema, usuarios, alcance, criterios de éxito (obligatorio)
   - **architecture**: tecnología y su motivo, componentes, modelo de datos, ejecución e instalación
   - **decisions**: decisiones tomadas, sus alternativas y su justificación
   - **conventions**: estructura de carpetas, reglas de código, estrategia de pruebas, la definición de "terminado" de cada tarea (obligatorio)
3. **Divide en fases:** `P01` es siempre la base (esqueleto del proyecto, controles, el camino más simple que funcione de extremo a extremo). Cada fase siguiente
   entrega una porción que el usuario puede ver.
4. **Escribe las tareas:** del tipo `P02-T03 — Añadir el formulario de inicio de sesión`; cada tarea incluye contexto, lo que hay que hacer, dependencias y criterios de
   aceptación `- [ ]`. Las tareas de `P01` van a **Por hacer**; las demás, al **Backlog**.
5. **Hace un control de coherencia:** ¿cada función está cubierta por una tarea?, ¿las dependencias apuntan hacia atrás?, ¿cada tarea tiene
   un criterio comprobable?, ¿los documentos y las tareas dicen lo mismo?, ¿están planificadas las pruebas?
6. **Te lo presenta.** Durante este tiempo no se da trabajo al desarrollador ni se escribe código.

## 5. Revisión

![Asistente: revisión](../img/plan-review.jpg)

- Se ven el **resumen**, las **fases**, el **control de coherencia** y los **documentos**. Al hacer clic en el nombre de un documento se abre su contenido.
- Si algo no te gusta, escríbelo en el cuadro **Pedir cambios**. El gestor actualiza los documentos y las tareas y vuelve a presentar el plan.
- Cuando esté listo, pulsa **Aceptar e iniciar**. El gestor da la primera tarea al desarrollador y empieza el trabajo.

Durante la planificación, el gestor puede sugerir una skill; aparece una ventana de aprobación:

![Sugerencia de skill](../img/skill-approval.jpg)

Para abrir el asistente más adelante, usa el **icono de la varita** (Planificar) de la barra de herramientas.

Siguiente: [Disposición de la pantalla](04-ekran.md)
