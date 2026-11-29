# ClaudeMods

Mods para Claude Code, pensados para la pestaña **Code** de la app de escritorio. Un mod cambia la interfaz o el comportamiento de Claude Code sin modificar los archivos de la aplicación.

| Mod | Qué hace |
| --- | --- |
| ⭐ [side-panel](side-panel) | Panel lateral con tu consumo, la caché, las demás sesiones y las etapas de tus tareas |
| [session-state](session-state) | Marca el estado de cada sesión con un icono de color en su título |

Probados en Windows. En otros sistemas no se han probado. Funcionan por separado, y juntos se complementan: el panel recoge las sesiones que el otro marca.

## side-panel

Un panel al lado de la conversación, con tres bloques que se pliegan por separado y recuerdan cómo los dejaste.

### Consumo

- Porcentaje usado de la **semana** y de la ventana de 5 horas, con barra y tiempo hasta el reinicio. Es el porcentaje del límite del plan, no dinero.
- **Ritmo de gasto:** cuántos puntos vas por encima o por debajo de lo que tocaría repartiendo la semana por igual.
- **Caché del prompt:** minutos que quedan antes de que caduque. Cuando caduca, indica cuántos tokens releerá tu próximo mensaje.
- **Avisos** cuando la caché está a punto de caducar y, una vez por semana, al llegar al 80 % de uso.

El uso solo aparece con una suscripción y a partir de la primera respuesta. Los tiempos de caché y los tokens son estimaciones calculadas desde la última petición de esa conversación.

### Sesiones

- **En marcha:** las sesiones en las que Claude está trabajando ahora.
- **Requieren atención:** las que han terminado mientras mirabas (se marcan como vistas al pulsarlas) y las que tienen 🔵 o 🔴 en el título.

La app no informa de si una sesión está esperando un permiso o una respuesta, y desde el panel no se puede abrir otra sesión.

### Etapas

Vista de **solo lectura** del avance de las tareas guardadas en `work/<id>/`. Si el proyecto no tiene tareas, el bloque no aparece.

- Cada etapa con un punto de color y su estado en texto; al pulsarla, valor, criterios, dependencias, notas y evidencias.
- Resumen plegable con etapas completadas, bloqueos, aprobación pendiente y siguiente acción.
- Si hay varias tareas, sigue la actualizada más recientemente; se puede fijar otra.
- Si los archivos no se pueden leer, o plan y estado no coinciden, indica «Estado no actualizado» y conserva la última lectura válida.

El [formato de los archivos](#formato-de-las-tareas) está más abajo.

### Abrir y cerrar

El panel se abre al iniciar cada sesión. Al pie del cuadro de texto queda un botón, por ejemplo `Sem 16 % · ⏱ 59 min`, que lo abre y lo cierra.

```
/panel                      vuelve a abrirlo
/panel <ruta>               muestra las tareas de otro proyecto o de una tarea
```

## session-state

El título de cada sesión puede llevar dos marcas independientes: una de **estado** y la **azul**, que significa «sin leer». Conviven: `🔵🟣 Mi sesión`. El icono se ve en el listado de sesiones.

### A mano

Al hacer **clic derecho en la conversación** aparecen estas opciones:

| Opción | Efecto |
| --- | --- |
| En progreso | Estado 🟡 |
| UAT | Estado 🟣 |
| Bloqueada | Estado 🔴 |
| Terminada | Estado 🟢 |
| Para revisar | Pone o quita la 🔵, sin tocar el estado |
| Quitar estados | Quita las dos marcas |

Cada estado sustituye al anterior. El resto del título no cambia.

### Automático

- Si una conversación **termina y no la estás mirando**, se le pone la 🔵. También si muestra un cuestionario o un plan para aprobar.
- Se quita al **entrar** a leerla o al responder, y el estado que tuviera se queda.
- No marca los turnos que paras tú.
- Una 🔵 puesta a mano con la conversación abierta se mantiene hasta que sales y vuelves a entrar.

«Mirando» significa que la conversación está abierta en alguna ventana de la app: si la ventana está minimizada o detrás de otra, no se pone la azul.

### Límites

- El menú cambia la sesión abierta, no la que se señale en el listado: la API de mods no permite añadir opciones al menú del listado ni colorearlo.
- Solo funciona en la app de escritorio. Usa herramientas internas de la app (`ccd_session_mgmt` para el título y `ccd_view` para saber si está en pantalla), así que una actualización podría romperlo. La lista de sesiones de side-panel depende de lo mismo.
- Si el título lo escribiste tú, la app puede pedir confirmación para cambiarlo.

Para cambiar los estados, edita `STATES` y `PREFIX` en [register.tsx](session-state/hooks/register.tsx).

## Instalación

Hace falta una versión de Claude Code con soporte de mods (desarrollados con la 2.1.331).

1. Clona o copia este repositorio.
2. En `~/.claude/settings.json`, añade las carpetas de los mods que quieras, con rutas absolutas. Si ya tienes un bloque `env`, añade solo la variable.

```json
{
  "env": {
    "CLAUDE_CODE_PLUGIN_DIRS": "C:\\ruta\\ClaudeMods\\side-panel;C:\\ruta\\ClaudeMods\\session-state"
  }
}
```

El separador es `;` en Windows y `:` en macOS y Linux.

3. Abre una sesión nueva, o reinicia la app. `claude plugin list` debe mostrarlos como cargados.

Para desinstalar, quita las rutas de la variable.

Un mod ejecuta código en tu equipo: revísalo antes de instalarlo.

**Si usabas `work-stages`:** ahora es el bloque Etapas de `side-panel`. Cambia la ruta en la variable y usa `/panel` en lugar de `/etapas`.

## Formato de las tareas

Cada tarea es una carpeta `work/<id>/` con `state.json` y, cuando hay plan, `plan.yaml`.

`plan.yaml`:

```yaml
task_id: DEMO-001
plan_revision: 1
summary: Resumen del plan
stages:
  - id: ST-01
    title: Primera entrega
    value: Qué aporta
    acceptance_criteria: [AC-01]
    depends_on: []
```

`state.json`:

```json
{
  "task_id": "DEMO-001",
  "status": "in_progress",
  "updated_at": "2026-01-01T10:00:00Z",
  "delivery_plan": {
    "plan_revision": 1,
    "stages": [{ "id": "ST-01", "status": "in_progress", "notes": "", "evidence": [] }]
  },
  "criterion_results": [{ "id": "AC-01", "result": "not_run" }],
  "blockers": [],
  "pending_approval": null,
  "next_action": "Siguiente paso"
}
```

Estados de etapa: `pending`, `in_progress`, `awaiting_review`, `completed`, `blocked` y `cancelled`.

El lector de YAML es propio y reducido ([yaml.ts](side-panel/hooks/yaml.ts)): cubre mapas, listas y textos sencillos o en varias líneas, no todo YAML.

## Desarrollo

Cada mod se valida y se prueba por separado:

```
claude plugin validate side-panel
claude plugin test side-panel
claude plugin validate session-state
claude plugin test session-state
```

## Licencia

[MIT](LICENSE).
