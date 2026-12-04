# Kanban

![Kanban](../img/kanban.png)

## Columnas

**Backlog** → **Por hacer** → **En curso** → **En revisión** → **Hecho**, y además **Bloqueado**.

- La tarea en la que trabaja el desarrollador aparece en **amarillo intenso**.
- Puedes mover las tarjetas arrastrándolas. Se deja una nota automática al gestor.
- La marca `0/2` de las tarjetas indica cuántos criterios de aceptación se han cumplido, y `↻2`, cuántas veces ha vuelto la tarea
  de la verificación.

## Fases

Los títulos de las tareas empiezan por la fase: `P01-T02 — …`. La línea de la parte superior del tablero muestra las fases:

- Los puntos verdes son las fases terminadas, el punto azul es la fase actual y los atenuados, las siguientes.
- El anillo alrededor del punto muestra cuánto de esa fase está terminado.
- Al hacer clic en un punto, el tablero se filtra por esa fase.

Ajustes de la derecha:

- **WIP**: número de tareas que el desarrollador puede tener a la vez (por defecto 1).
- **Cambio de fase**: al terminar una fase, el gestor te pregunta (**preguntarme**) o pasa a la siguiente por sí mismo (**automático**).

## Tarjeta de tarea

Se abre al hacer clic en la tarjeta:

![Tarjeta de tarea](../img/task-card.jpg)

- A la izquierda, la descripción y los comentarios. Con **Editar** cambias el texto.
- A la derecha, el estado, la prioridad, el **Progreso** (criterios de aceptación; se marcan con un clic), la última decisión de verificación y el historial de la tarea.
- **Enviar al desarrollador** da la tarea directamente al desarrollador.

Los criterios de aceptación son las líneas `- [ ] elemento` de la descripción.

## Historial

La pestaña **HISTORIAL** de abajo muestra, hora a hora, adónde fue cada tarea desde el momento que elijas. El botón **Informe** genera
un resumen de una página del mismo periodo. Cuando vuelves tras pasar un tiempo fuera, aparece arriba la banda "Mira lo que pasó mientras no estabas…".

Siguiente: [Auditor](06-denetci.md)
