# Auditor

El auditor es el tercer agente: comprueba **de forma independiente** el trabajo que el desarrollador da por "terminado". No acepta el informe tal cual:
lee el código modificado, ejecuta las pruebas él mismo y marca cada criterio de aceptación uno por uno. Sin su aprobación la tarea no se cierra.

## Activarlo

1. Haz clic en el icono **Auditor** de la barra derecha.
2. **Añadir el auditor**.
3. Elige su herramienta y su modelo en la cabecera. Elegir un modelo distinto al del desarrollador reduce los puntos ciegos.

![Auditor](../img/auditor.png)

El auditor no modifica código; solo lee y comprueba.

## Cómo funciona

1. El desarrollador termina la tarea e informa. La tarea pasa a la columna **En revisión**.
2. SelfDrive ha registrado qué cambió durante la tarea: commits, archivos, comandos ejecutados. Si el proyecto tiene controles de "terminado",
   también los ejecuta.
3. El auditor examina todo eso y el código, y emite su decisión:
   - **Aceptado**: la tarea pasa a **Hecho**.
   - **Necesita corrección** o **Falta evidencia**: la tarea vuelve, los hallazgos van al gestor y el gestor vuelve a asignar la tarea.
4. Si una tarea vuelve tres veces, se pide dividirla.

Las decisiones y las evidencias aparecen tarea por tarea en el panel **Verificación** de la barra derecha. A la derecha de la tarjeta de tarea también están la última decisión y
los resultados punto por punto.

Si el auditor está desactivado, la verificación la hace el gestor.

Siguiente: [Trabajo nocturno](07-gece-calismasi.md)
