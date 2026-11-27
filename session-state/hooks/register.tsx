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

const PREFIX = /^(?:(?:🟡|🔵|🔴|🟢|🟣)\s*)+/u

const call = async ($: EngineInterface, tool: string, args: Record<string, unknown>) => {
  const result: McpToolResult = await $.mcp.call(SERVER, tool, args)
  const text = result.content.map(block => ('text' in block ? String(block.text) : '')).join('\n')
  if (result.isError) throw new Error(text.slice(0, 200))
  return text
}

const setState = async ($: EngineInterface, icon: string) => {
  try {
    const found = await call($, 'get_session', { session_id: 'self' })
    const { title: current } = JSON.parse(found) as { title?: unknown }
    if (typeof current !== 'string' || current === '') throw new Error('sesión sin título')
    const base = current.replace(PREFIX, '')
    const title = icon === '' ? base : `${icon} ${base}`
    if (title !== current) await call($, 'set_session_title', { session_id: 'self', title })
    $.ui.toast(`Título: ${title}`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    $.ui.toast(`No se pudo cambiar el estado: ${reason}`)
  }
}

export const register: Register = on => {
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
