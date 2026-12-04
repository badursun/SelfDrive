# Guía de funciones

Para cada función, en pocas palabras: para qué sirve, dónde está y cómo se usa.

## Los agentes trabajando juntos

### Piloto automático
- **Para qué sirve:** hace que los agentes se despierten entre sí solos. Cuando el desarrollador entrega su informe, el gestor se despierta, lo revisa y
  le da el siguiente trabajo.
- **Dónde:** icono de la brújula en la barra de herramientas.
- **Si está desactivado:** los mensajes entre agentes esperan en cola; tú pones en marcha al gestor escribiéndole o con **Despertar**.

Si le dices al gestor "para" o "hagamos una pausa", él mismo **pausa** el proyecto (`project_pause`): los agentes terminan su paso en un punto
seguro y se detienen; si le indicas un tiempo, se reanuda solo al cumplirse.

### Heartbeat
- **Para qué sirve:** despierta al gestor a intervalos fijos; revisa el tablero y, si algo está atascado, lo hace avanzar.
- **Dónde:** icono del corazón en la barra de herramientas (p. ej. `10 min`). 5, 10, 15, 30, 60 minutos o desactivado.
- **Cuándo funciona:** solo con el Piloto automático activado y con el gestor en marcha e inactivo. No inicia por su cuenta un agente apagado.

### Fusible
- **Para qué sirve:** limita el número de reactivaciones automáticas que pueden hacerse sin que escribas nada. Evita que los agentes entren en un bucle
  infinito y agoten tu suscripción.
- **Dónde:** en la parte inferior de la ventana que se abre al hacer clic en el icono del corazón.
- **Cuando se llena:** el Piloto automático se desactiva y se abre una ventana de aviso: **Reanudar (reiniciar el contador)**, **Quitar el límite y reanudar**
  o **Que siga detenido**.
- **Para la noche:** sube el límite o ponlo a 0 (sin límite); el Vigilante y el seguimiento de límites detectan además los bucles largos.

### Automático total
- **Para qué sirve:** avanzar hasta terminar el tablero mientras no estás.
- **Dónde:** icono del rayo en la barra de herramientas.
- **Qué cambia:** las solicitudes de permiso se aprueban automáticamente; si los dos agentes quedan inactivos y hay trabajo en el tablero, se da un toque al gestor; al
  terminar una fase, según el ajuste **Cambio de fase**, se te pregunta o se pasa a la siguiente fase; si tras tres toques no hay avance, se te pregunta.

### Disparadores
- **Para qué sirve:** reglas del tipo "cuando pase esto, dile esto a este agente".
- **Dónde:** pestaña **DISPARADORES** del panel inferior.
- **Eventos:** cuando el desarrollador termina su turno, informa o pregunta; cuando el gestor termina su turno; cuando cambia el estado de una tarea; en cada
  heartbeat; cuando se compacta el contexto.
- **Ejemplo:** "Cuando el desarrollador informa, al gestor: `Revisa el informe, pide la salida de las pruebas`".
- Con una coincidencia (regex) opcional, solo actúa con textos concretos. Solo funciona con el Piloto automático activado. El gestor también puede
  añadir sus propias reglas.

### Mensajes entre agentes
- **Para qué sirve:** la correspondencia entre el gestor y el desarrollador: tarea, pregunta, respuesta, nota.
- **Dónde:** pestaña **COMUNICACIÓN** del panel inferior.
- **Nota (btw):** información adicional que se entrega sin detener el trabajo. Si el agente está ocupado, se incorpora a su turno; si está inactivo, la lee en el siguiente turno.
- Tú también puedes escribir a un agente desde el cuadro de chat. Si el agente está ocupado, tu mensaje se pone en cola.

### Subagentes
- **Para qué sirve:** ver los agentes auxiliares que inician los propios agentes.
- **Dónde:** pestaña **SUBAGENTES**. Se ven los que están en marcha, qué hacen y sus transcripts.

### Procesos
- **Para qué sirve:** ver los comandos de shell, servidores y puertos abiertos que iniciaron los agentes.
- **Dónde:** pestaña **PROCESOS**. Desde aquí puedes terminar un proceso atascado.

### Agentes de respaldo y elección de modelo

Cada rol (gestor, desarrollador, auditor) puede tener un **agente principal** y hasta **4 respaldos** ordenados; cada eslabón es una herramienta
(Claude Code, Codex, opencode…), un modelo, un nivel de razonamiento y un modo de permisos. Haz clic en el nombre en la cabecera del agente → ventana **agente y
respaldos**.

- **Error temporal** (proveedor sobrecargado, 5xx, conexión cortada): se reintenta con el mismo agente a los 30 s, 2 min y 5 min.
  En la cabecera aparece **intento 1/3**.
- **Si se agotan los intentos, se alcanza el límite o se pierde la sesión:** se pasa al siguiente respaldo. En la cabecera aparece **respaldo 2/5**.
  El respaldo recibe una **nota de traspaso**: por qué toma el relevo, qué se le pidió por última vez, la tarea abierta, el último mensaje del agente anterior y
  los cambios en git. Así no empieza el trabajo desde cero.
- **Al terminar la tarea** se vuelve al agente principal (si el límite del agente principal sigue alcanzado, el respaldo continúa).
- Si no quedan respaldos, todo funciona como antes: con un límite, el proyecto se pausa hasta la hora en que se restablece; con otros errores, se deja una nota en el chat.

El botón **elegir modelo** abre una tabla: ventana de contexto, razonamiento, precio de lista por 1M de tokens (models.dev), fecha de
lanzamiento, número de límites que SelfDrive ha visto con ese modelo en los últimos 7 días y tipo de pago (**suscripción** o **API**). Al hacer clic en el encabezado
de una columna se ordena; hay búsqueda y un filtro "solo suscripción". Como no se publican los límites por modelo de las suscripciones,
la columna "Límite 7 d" es una observación propia de SelfDrive.

## Planificación y tablero

### Planificación
Planifica un proyecto que empieza desde cero antes de escribir código. Detalles: [Primer proyecto](03-ilk-proje.md).

### Límite WIP y fases
- **WIP:** número de tareas que el desarrollador puede tener a la vez (por defecto 1). El gestor no puede enviar una nueva sin que termine
  la anterior.
- **Fases:** los `P01`, `P02`… del título de la tarea. El avance se ve en la línea de la parte superior del tablero; al terminar una fase, el gestor te pregunta.
- **Contador de devoluciones:** si una tarea vuelve tres veces de la verificación, se pide dividirla.

### Controles de terminado
- **Para qué sirve:** comandos que SelfDrive ejecuta él mismo cuando se da una tarea por "terminada" (p. ej. `pnpm test`, `make ci`).
  Sus resultados se usan como evidencia en la verificación.
- **Dónde:** en la barra derecha, en la parte superior del panel **Verificación** (visible con el auditor activado). Un comando por línea.

### Historial e informe
- Pestaña **HISTORIAL**: cada movimiento de tareas desde el momento que elijas.
- **Informe:** resumen de una página de ese periodo. También se prepara automáticamente cada mañana (Ajustes → Informe de la mañana).

### Puntos de control
El registro git de cada tarea terminada y la reversión con un clic. En la barra derecha, el icono que está sobre el Vigilante.

## Skills

- **Para qué sirve:** paquetes de instrucciones que enseñan a los agentes cómo hacer ciertos trabajos: desarrollo guiado por pruebas, revisión
  de seguridad, concurrencia, planificación…
- **Dónde:** **Skills** en la barra derecha. Se activan o desactivan por proyecto.
- **Reglas de uso:** haz clic en la skill → **Reglas de uso**: qué rol, cuándo, si es obligatoria, prioridad. El agente debe usar las obligatorias
  en cada trabajo en que encajen y mencionarlas en su informe.

### El gestor elige skills
1. Mientras planifica el proyecto, o cuando se lo pides, el gestor sugiere las skills adecuadas para el proyecto, con su justificación.
2. En pantalla se abre una ventana de aprobación: qué skill y por qué.
3. Si pulsas **Aprobar**, se activa; los agentes empiezan a usarla cuando terminan su turno. Si pulsas **Rechazar**, el gestor no vuelve a
   hacer la misma sugerencia.

Si quieres, puedes escribirle directamente al gestor "sugiere skills adecuadas para este proyecto".

### Añadir tu propia skill
**+** en el panel Skills: desde un enlace de GitHub, desde tu ordenador (una carpeta o un `SKILL.md`) o escribiéndola desde cero. Antes de añadirla
se hace un análisis de seguridad; se muestran la licencia, los scripts y los enlaces.

## Documentos

Los documentos que los agentes deben leer (incluidos los que escribe la planificación). **Documentos** en la barra derecha. Detalles:
[Skills y documentos](08-skill-ve-belgeler.md).

## Supervisión y red de seguridad

| Función | Para qué sirve | Dónde |
|---|---|---|
| Uso | Uso de 5 horas y semanal de Claude / Codex, caducidad de la sesión | Panel izquierdo |
| Sistema | CPU, memoria, disco, carga de los agentes, últimos 30 minutos | Panel izquierdo |
| Vigilante | Comandos atascados, memoria, límites, decisiones pendientes | Parte inferior de la barra derecha |
| Pausar | Detener los agentes en un punto seguro y reanudar después | Barra de herramientas |
| Reinicio seguro | Seguir donde lo dejó tras una actualización | Ajustes → Sistema |
| Avisos | Cuando un agente espera algo de ti | Campana de la barra de herramientas; para todas las máquinas, la campana de abajo a la izquierda (Para mí) |
| Notificaciones y efectos | Destello de pantalla, sonido, notificación de escritorio | Ajustes |

Siguiente: [Máquinas](11-makineler.md)
