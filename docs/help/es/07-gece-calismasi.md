# Mientras no estás: Automático total, pausa, Vigilante

## Automático total

El **icono del rayo** de la barra de herramientas. Cuando está activado:

- Las solicitudes de permiso se aprueban automáticamente.
- Si los agentes quedan inactivos y hay trabajo en el tablero, se da un toque al gestor.
- Al terminar una fase, según el ajuste, se te pregunta o se pasa a la siguiente fase.

Estos ajustes están en las píldoras **Conducción**, **Ritmo** y **Protección** de la barra superior; se abren al pasar el ratón por encima.
El **Piloto automático** (icono de la brújula) hace que los agentes se despierten entre sí solos; si está desactivado, solo tú los diriges.
El **Heartbeat** despierta al gestor a intervalos fijos. El **Fusible** limita el número de reactivaciones automáticas que pueden hacerse
sin que escribas nada; cuando se llena, el Piloto automático se desactiva y se te pregunta. Para trabajar de noche, sube el límite o ponlo a 0 (sin límite).

## Pausar

El botón **pausar** de la barra de herramientas:

- Los agentes en marcha llevan el paso en curso a un punto seguro y se detienen. No se cierran.
- Mientras está en pausa, los mensajes entre agentes, las reactivaciones y el heartbeat quedan en espera. Lo que escribas tú se entrega igualmente.
- Con **Reanudar** siguen donde lo dejaron.

Mientras está en pausa, la barra de dirección del proyecto se divide en dos y a la derecha aparecen el estado y el botón **Reanudar**.

## Vigilante

El personaje de la parte inferior de la barra derecha. Cada 20 segundos revisa:

- **Comandos largos**: a los 20 minutos pregunta al agente si está atascado, a los 45 minutos te pregunta a ti y, en Automático total, a los 90 minutos
  corta el turno.
- **Memoria**: si la presión es crítica, pausa los proyectos y los reanuda cuando vuelve a la normalidad.
- **Límites de uso** y **decisiones que te esperan**.

![Vigilante](../img/bekci.png)

## Informe de la mañana

Cada día, a la hora que elijas (por defecto 08:00), se prepara un informe de una página para los proyectos con actividad ese día: tareas terminadas,
devueltas, bloqueadas, decisiones que se esperan de ti, eventos, commits y avance de las fases.

## Reinicio seguro

**Ajustes → Sistema → Reinicio seguro** (o la aplicación de la barra de menús): los proyectos se pausan, SelfDrive se reinicia y
los agentes se abren con las mismas sesiones y siguen donde lo dejaron.

## Puntos de control

El panel **Puntos de control** de la barra derecha guarda el registro git de cada tarea terminada: commits, líneas modificadas y un aviso de cambios sin
commit. **Revertir** deshace los commits de la tarea con `git revert`; el historial no se borra.

Siguiente: [Skills y documentos](08-skill-ve-belgeler.md)
