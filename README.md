# ClaudeMods

Mods para Claude Code, pensados para la pestaña **Code** de la app de escritorio. Un mod cambia la interfaz o el comportamiento de Claude Code sin modificar los archivos de la aplicación.

| Mod | Qué hace | ¿Le sirve a otra persona? |
| --- | --- | --- |
| [session-state](session-state) | Marca el estado de una sesión con un icono de color en su título | Sí, no depende de ningún método de trabajo |
| [work-stages](work-stages) | Panel con las etapas de las tareas de `work/<id>/` | Solo si usa ese formato de archivos |

Probados en Windows. En otros sistemas no se han probado.

## session-state

Al hacer **clic derecho en la conversación** aparecen estas opciones:

| Opción | Título resultante |
| --- | --- |
| En espera | 🟡 Mi sesión |
| Para revisar | 🔵 Mi sesión |
| UAT | 🟣 Mi sesión |
| Bloqueada | 🔴 Mi sesión |
| Terminada | 🟢 Mi sesión |
| Quitar estado | Mi sesión |

El icono se ve en el listado de sesiones. Al elegir otro estado se sustituye el anterior y el resto del título no cambia.

**Límites**

- Cambia la sesión abierta, no la que se señale en el listado: la API de mods no permite añadir opciones al menú del listado ni colorearlo.
- Solo funciona en la app de escritorio. Usa una herramienta interna de la app (`ccd_session_mgmt`) para renombrar, así que una actualización podría romperlo; en ese caso muestra un aviso con el error.

Para cambiar los estados, edita `STATES` y `PREFIX` en [register.tsx](session-state/hooks/register.tsx).

## work-stages

Panel de **solo lectura** que muestra el avance de las tareas de un proyecto.

- Cada etapa con un punto de color y su estado en texto, y el recuento de etapas completadas.
- Al pulsar una etapa: valor, criterios de aceptación, dependencias, notas y evidencias.
- Bloqueos, aprobación pendiente y siguiente acción.
- Si hay varias tareas, sigue la actualizada más recientemente; se puede fijar otra.
- Se pliega pulsando el título, y recuerda si estaba plegado.
- Relee los archivos cada 3 segundos. Si no se pueden leer o plan y estado no coinciden, indica «Estado no actualizado» y conserva la última lectura válida.

Se abre al iniciar cada sesión. Para ver las tareas de otro proyecto:

```
/etapas <ruta del proyecto o de la tarea>
```

### Formato que espera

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

El lector de YAML es propio y reducido ([yaml.ts](work-stages/hooks/yaml.ts)): cubre mapas, listas y textos sencillos o en varias líneas, no todo YAML.

## Instalación

Hace falta una versión de Claude Code con soporte de mods (desarrollados con la 2.1.331).

1. Clona o copia este repositorio.
2. En `~/.claude/settings.json`, añade las carpetas de los mods que quieras, con rutas absolutas. Si ya tienes un bloque `env`, añade solo la variable.

```json
{
  "env": {
    "CLAUDE_CODE_PLUGIN_DIRS": "C:\\ruta\\ClaudeMods\\work-stages;C:\\ruta\\ClaudeMods\\session-state"
  }
}
```

El separador es `;` en Windows y `:` en macOS y Linux.

3. Abre una sesión nueva, o reinicia la app. `claude plugin list` debe mostrarlos como cargados.

Para desinstalar, quita las rutas de la variable.

Un mod ejecuta código en tu equipo: revísalo antes de instalarlo.

## Desarrollo

Cada mod se valida y se prueba por separado:

```
claude plugin validate work-stages
claude plugin test work-stages
claude plugin validate session-state
claude plugin test session-state
```

## Licencia

[MIT](LICENSE).
