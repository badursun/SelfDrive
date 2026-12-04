# Suscripciones y sesiones existentes

## No hace falta una clave de API: se usa tu propia suscripción

SelfDrive no se conecta por sí mismo a los modelos. Ejecuta las herramientas de agentes instaladas en tu ordenador, y esas herramientas usan
**la cuenta con la que iniciaste sesión**:

| Herramienta | Cómo se conecta | Qué usa |
|---|---|---|
| Claude Code | Interfaz de terminal de `claude`, hooks | Tu suscripción de Claude (Pro / Max) |
| Codex | `codex app-server` | Tu suscripción de ChatGPT |
| opencode y otras | Agent Client Protocol (ACP) | La configuración propia de esa herramienta |

Por eso:

- No hay una factura de API aparte; el uso se descuenta de los límites de tu suscripción.
- La sección **USO** de la izquierda muestra el uso de 5 horas / semanal de Claude y Codex.
- Si se alcanza un límite, el proyecto se pausa y se reanuda solo cuando el límite se restablece.
- Cuando a tu sesión de Claude le queda poco para caducar, aparece un aviso. La renuevas en la terminal con `claude auth login`.

## Retomar sesiones existentes

Si antes de SelfDrive trabajaste en una carpeta con Claude o Codex, puedes continuar esa conversación:

1. Abre el proyecto.
2. Haz clic en el **icono del reloj** (Sesiones) en la cabecera del agente.
3. La lista muestra todas las conversaciones abiertas en esa carpeta, también las que iniciaste fuera de SelfDrive.
4. Al pulsar **Continuar desde esta sesión**, el agente se reinicia con esa conversación.

![Selector de sesiones](../img/sessions.png)

El **icono del lápiz** (Nueva sesión) de la cabecera del agente, en cambio, empieza una conversación limpia.

Siguiente: [Primer proyecto](03-ilk-proje.md)
