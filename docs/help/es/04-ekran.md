# Disposición de la pantalla

![Pantalla principal](../img/main.jpg)

| Zona | Qué contiene |
|---|---|
| Izquierda | Proyectos, uso (Claude / Codex), sistema (CPU, memoria, disco). Al hacer clic en los encabezados se pliegan. |
| Barra superior | Iniciar/cerrar, pausar, ruta del proyecto, planificación, tres píldoras (**Conducción**, **Ritmo**, **Protección**), avisos |
| Centro | A la izquierda el **Gestor** (chat), a la derecha el **Desarrollador** (terminal). Colores: gestor morado, desarrollador naranja, auditor cian. |
| Abajo | Kanban, historial, comunicación, subagentes, procesos, flujo, disparadores |
| Barra derecha | Auditor, verificación, skills, documentos, puntos de control; abajo del todo, el Vigilante |

## Cabecera del agente

Haciendo clic en la etiqueta del rol eliges la herramienta (Claude Code, Codex…), el modelo y el nivel de **permisos**. Las opciones de permisos son
las propias de la herramienta:

| Herramienta | Opciones (de la que más pregunta a la que nunca pregunta) |
|---|---|
| Claude Code | Ask every time · Accept edits · Plan only · Auto (classifier) · Bypass permissions |
| Codex | Read only (ask) · Workspace write, ask when needed · Workspace write, never ask · Bypass approvals and sandbox |

Las opciones **Bypass** no preguntan nada; úsalas solo con código en el que confíes. Cuando están seleccionadas, la cabecera del agente avisa con un
marco rojo. Para el auditor basta una opción de solo lectura.

Otros botones de la cabecera: detener el turno, compactar el contexto, reiniciar, cerrar, sesiones, nueva sesión.

## Cuadro de escritura

- **Enter** envía, **Shift+Enter** hace una nueva línea.
- Con el cuadro vacío, **↑** recupera los últimos mensajes que enviaste.
- Si el agente está ocupado, tu mensaje se pone en cola y se entrega cuando termine su turno.

## Aprobaciones

Cuando un agente pide permiso o espera una decisión tuya, el borde de la pantalla destella, se abre una ventana de aviso y (si lo
permitiste) llega una notificación de escritorio. Si pospones el aviso con "Más tarde", lo vuelves a abrir con la campana de la barra de herramientas.

## Las píldoras de la barra superior

Los ajustes relacionados están juntos en una píldora. Los iconos indican con su color el estado del ajuste (con color si está activo, atenuado si está desactivado);
al pasar el ratón por encima (en el teléfono, al tocar) se muestran el nombre de cada ajuste, una breve descripción y su interruptor.

| Píldora | Contenido |
|---|---|
| **Conducción** | Piloto automático (brújula), Automático total (rayo) |
| **Ritmo** | Heartbeat (corazón; el número de la esquina son minutos), Disparadores (calendario; el número de la esquina es la cantidad), "Despertar ahora" |
| **Protección** | Fusible (escudo; se vuelve amarillo cuando está cerca de llenarse), Vigilante (ojo; su color es el estado del Vigilante) |

## Para mí

La **campana** de la parte inferior de la barra izquierda muestra el total de lo que te espera en todas las máquinas. La ventana que se abre al hacer clic está
separada por máquina: las preguntas de los agentes (si tienen opciones, se responden directamente), los proyectos pausados por límite o por memoria
(**Reanudar**), las tareas bloqueadas y las herramientas de agentes sin sesión iniciada (**Iniciar sesión**). **Abrir** muestra ese proyecto en pantalla;
si está en otra máquina, la pantalla cambia a esa máquina.

Siguiente: [Kanban](05-kanban.md)

## En el teléfono y en pantallas estrechas

Si la pantalla mide menos de 860 píxeles de ancho, la disposición cambia:

- **Pestañas en el centro:** Gestor · Desarrollador · Auditor (si está activo) · Kanban. El punto de cada pestaña muestra el estado de ese agente.
- **Cabecera del agente:** nombre de la herramienta (punto rojo = funciona sin pedir aprobación), ocupación del contexto y un único botón principal (**Detener** si está trabajando, **Iniciar** si está apagado). Las demás acciones (compactar, reiniciar, cerrar, sesiones, modelo y permisos) están en el menú **⋯**. La línea de debajo dice qué está haciendo el agente; al tocarla se muestra entera.
- **Kanban:** las columnas se muestran de una en una; la columna se elige con los chips de arriba. Al abrirlo por primera vez aparece la primera columna con trabajo.
- **Barra izquierda:** el icono de la carpeta abre el cajón Proyectos · Uso · Sistema; se cierra al elegir un proyecto.
- **Barra derecha:** bajo los iconos aparecen sus nombres cortos. Los paneles se abren sobre el contenido; se cierran con **‹ Atrás**.
- **Barra de herramientas:** tiene dos filas; bajo los botones se indica para qué sirven. Los que se usan poco están en el menú **Otros**.
