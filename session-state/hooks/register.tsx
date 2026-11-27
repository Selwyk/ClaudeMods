import type { EngineInterface, McpToolResult, Register } from 'claude-code'

// Servidor propio de la app de escritorio: fuera de ella el cambio falla con aviso.
const SERVER = 'ccd_session_mgmt'

const STATES = [
  { key: 'waiting', icon: '🟡', label: 'En espera' },
  { key: 'review', icon: '🔵', label: 'Para revisar' },
  { key: 'uat', icon: '🟣', label: 'UAT' },
  { key: 'blocked', icon: '🔴', label: 'Bloqueada' },
  { key: 'done', icon: '🟢', label: 'Terminada' },
  { key: 'none', icon: '', label: 'Quitar estado' },
]

const BLUE = '🔵'

const PREFIX = /^(?:(?:🟡|🔵|🔴|🟢|🟣)\s*)+/u

const call = async ($: EngineInterface, tool: string, args: Record<string, unknown>) => {
  const result: McpToolResult = await $.mcp.call(SERVER, tool, args)
  const text = result.content.map(block => ('text' in block ? String(block.text) : '')).join('\n')
  if (result.isError) throw new Error(text.slice(0, 200))
  return text
}

/** Cambia el título de esta sesión con `change` y devuelve cómo queda. */
const retitle = async ($: EngineInterface, change: (current: string) => string) => {
  const found = await call($, 'get_session', { session_id: 'self' })
  const { title: current } = JSON.parse(found) as { title?: unknown }
  if (typeof current !== 'string' || current === '') throw new Error('sesión sin título')
  const title = change(current)
  if (title !== current) await call($, 'set_session_title', { session_id: 'self', title })
  return title
}

/** Los cambios automáticos no avisan si fallan, como fuera de la app de escritorio. */
const quietly = async ($: EngineInterface, change: (current: string) => string) => {
  try {
    await retitle($, change)
  } catch {
    // Sin marca automática; el menú sigue mostrando el motivo al usarlo.
  }
}

// La marca automática no pisa un estado puesto a mano, y solo quita la azul.
const askAttention = ($: EngineInterface) =>
  quietly($, current => (PREFIX.test(current) ? current : `${BLUE} ${current}`))
const attended = ($: EngineInterface) =>
  quietly($, current => (current.startsWith(BLUE) ? current.replace(PREFIX, '') : current))

/** Quién escribe cuando es la persona; el resto son avisos y automatismos. */
const PERSON = ['composer', 'sdk', 'bridge']

const setState = async ($: EngineInterface, icon: string) => {
  try {
    const title = await retitle($, current => {
      const base = current.replace(PREFIX, '')
      return icon === '' ? base : `${icon} ${base}`
    })
    $.ui.toast(`Título: ${title}`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    $.ui.toast(`No se pudo cambiar el estado: ${reason}`)
  }
}

export const register: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    if (e.isMeta !== true && PERSON.includes(e.origin.kind)) {
      await attended($)
    }

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    // Mientras espera una respuesta a mitad de turno, se marca y luego se quita.
    if (e.agentId === undefined && (e.tool === 'AskUserQuestion' || e.tool === 'ExitPlanMode')) {
      await askAttention($)
      try {
        return await next(e)
      } finally {
        await attended($)
      }
    }

    return next(e)
  })

  // Todo turno que acaba pide atención, salvo el que para la propia persona.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.reason !== 'aborted') await askAttention($)

    return result
  })

  on('ui.render', { component: 'ContextMenu' }, ($, e, next) => {
    // El renombrado solo existe en la app de escritorio.
    if (e.surface !== 'desktop') return next(e)
    const { Box, Button } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {STATES.map(state => (
          <Button key={state.key} onPress={() => setState($, state.icon)}>
            {`${state.icon} ${state.label}`.trim()}
          </Button>
        ))}
      </Box>
    )
  })
}
