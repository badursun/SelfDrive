# Skills y documentos del proyecto

## Skills

Una skill es un paquete de instrucciones que explica al agente cómo hacer un trabajo concreto (desarrollo guiado por pruebas, revisión de seguridad,
planificación…). El panel **Skills** de la barra derecha:

- Lista las skills incluidas en SelfDrive, con origen y licencia verificados. Las activas o desactivas por proyecto.
- Al hacer clic en una skill puedes leer su contenido, editarlo y definir sus **reglas de uso** (qué rol, cuándo, si es obligatoria).
- Con **+** añades tu propia skill: desde un enlace de GitHub, desde tu ordenador o escribiéndola desde cero. Antes de añadirla se hace un análisis
  de seguridad, y no se añade nada hasta que lo elijas.

Las skills que añades no se guardan en el proyecto, sino en `~/.selfdrive/skills/`.

El gestor puede sugerir skills adecuadas para el proyecto, con su justificación; en pantalla se abre una ventana de aprobación y, si apruebas, se activan.
Detalles: [Guía de funciones → El gestor elige skills](10-ozellik-rehberi.md).

## Documentos del proyecto

El panel **Documentos** de la barra derecha gestiona los documentos que los agentes deben leer (matriz de skills, contrato de API, reglas adicionales…):

- Los documentos se guardan en el proyecto, en `docs/agents/`.
- Se añade una sección marcada en `CLAUDE.md` / `AGENTS.md`; así Claude, Codex y opencode también los ven fuera de
  SelfDrive. La parte que escribiste tú no se toca.
- Cada documento tiene la opción "¿Cuándo debe leerse?" y la opción **obligatorio**.

Los documentos que escribe el asistente de planificación también están en este panel.

Siguiente: [Ajustes y barra de menús](09-ayarlar.md)
