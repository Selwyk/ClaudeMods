import type { EngineInterface, McpToolResult, Register } from 'claude-code'

// Servidores propios de la app de escritorio: fuera de ella el cambio falla con aviso.
const SESSIONS = 'ccd_session_mgmt'
const VIEW = 'ccd_view'
const POLL_MS = 2000

/** La azul es «sin leer»: se suma a cualquier otro estado sin sustituirlo. */
const BLUE = '🔵'

const STATES = [
  { key: 'progress', icon: '🟡', label: 'En progreso' },
  { key: 'review', icon: BLUE, label: 'Para revisar' },
  { key: 'uat', icon: '🟣', label: 'UAT' },
  { key: 'blocked', icon: '🔴', label: 'Bloqueada' },
  { key: 'done', icon: '🟢', label: 'Terminada' },
  { key: 'none', icon: '', label: 'Quitar estados' },
]

const PREFIX = /^(?:(?:🟡|🔵|🔴|🟢|🟣)\s*)+/u

type Marks = { isUnread: boolean; state: string }

const split = (title: string) => {
  const prefix = PREFIX.exec(title)?.[0] ?? ''
  const marks: Marks = {
    isUnread: prefix.includes(BLUE),
    state: STATES.find(s => s.icon !== '' && s.icon !== BLUE && prefix.includes(s.icon))?.icon ?? '',
  }
  return { marks, base: title.slice(prefix.length) }
}

/** La azul va delante y la del estado detrás: `🔵🟣 Mi sesión`. */
const compose = ({ isUnread, state }: Marks, base: string) => {
  const icons = `${isUnread ? BLUE : ''}${state}`
  return icons === '' ? base : `${icons} ${base}`
}

const call = async (
  $: EngineInterface,
  server: string,
  tool: string,
  args: Record<string, unknown>,
) => {
  const result: McpToolResult = await $.mcp.call(server, tool, args)
  const text = result.content.map(block => ('text' in block ? String(block.text) : '')).join('\n')
  if (result.isError) throw new Error(text.slice(0, 200))
  return text
}

/** Cambia las marcas del título de esta sesión y devuelve cómo queda. */
const retitle = async ($: EngineInterface, change: (marks: Marks) => Marks) => {
  const found = await call($, SESSIONS, 'get_session', { session_id: 'self' })
  const { title: current } = JSON.parse(found) as { title?: unknown }
  if (typeof current !== 'string' || current === '') throw new Error('sesión sin título')
  const { marks, base } = split(current)
  const next = change(marks)
  // Sin cambio de marcas no se toca el título, aunque venga escrito de otra forma.
  if (next.isUnread === marks.isUnread && next.state === marks.state) return current
  const title = compose(next, base)
  await call($, SESSIONS, 'set_session_title', { session_id: 'self', title })
  return title
}

/** Los cambios automáticos no avisan si fallan, como fuera de la app de escritorio. */
const setUnread = async ($: EngineInterface, isUnread: boolean) => {
  try {
    await retitle($, marks => ({ ...marks, isUnread }))
  } catch {
    // Sin marca automática; el menú sigue mostrando el motivo al usarlo.
  }
}

/** Si esta conversación está abierta en alguna ventana; null si no se puede saber. */
const isOnScreen = async ($: EngineInterface): Promise<boolean | null> => {
  try {
    const text = await call($, VIEW, 'get_layout', {})
    // Sin ventanas, la app antepone una frase a los datos.
    const layout = JSON.parse(text.slice(text.indexOf('{'))) as { views?: unknown }
    return Array.isArray(layout.views) ? layout.views.length > 0 : null
  } catch {
    return null
  }
}

const press = async ($: EngineInterface, icon: string) => {
  try {
    const title = await retitle($, marks => {
      if (icon === '') return { isUnread: false, state: '' }
      // «Para revisar» pone o quita la azul; los demás cambian solo el estado.
      if (icon === BLUE) return { ...marks, isUnread: !marks.isUnread }
      return { ...marks, state: icon }
    })
    $.ui.toast(`Título: ${title}`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    $.ui.toast(`No se pudo cambiar el estado: ${reason}`)
  }
}

/** Quién escribe cuando es la persona; el resto son avisos y automatismos. */
const PERSON = ['composer', 'sdk', 'bridge']

/** Solo se limpia al entrar: una azul puesta a mano con el chat abierto se queda. */
type Seen = { wasOnScreen: boolean }

const look = async ($: EngineInterface, seen: Seen) => {
  const onScreen = await isOnScreen($)
  if (onScreen === null) return
  const hasEntered = onScreen && !seen.wasOnScreen
  seen.wasOnScreen = onScreen
  if (hasEntered) await setUnread($, false)
}

/** Marca como sin leer, salvo que la conversación esté a la vista. */
const markUnlessSeen = async ($: EngineInterface, seen: Seen) => {
  const onScreen = await isOnScreen($)
  seen.wasOnScreen = onScreen === true
  if (onScreen !== true) await setUnread($, true)
}

export const register: Register = on => {
  const seen: Seen = { wasOnScreen: false }

  on('session.start', async ($, e, next) => {
    void look($, seen)
    $.clock.every(POLL_MS, () => void look($, seen))

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.isMeta !== true && PERSON.includes(e.origin.kind)) await setUnread($, false)

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    // Un cuestionario o un plan esperan respuesta a mitad de turno.
    if (e.agentId === undefined && (e.tool === 'AskUserQuestion' || e.tool === 'ExitPlanMode')) {
      await markUnlessSeen($, seen)
      try {
        return await next(e)
      } finally {
        await setUnread($, false)
      }
    }

    return next(e)
  })

  // Un turno que acaba sin que lo estés mirando queda sin leer.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.reason !== 'aborted') await markUnlessSeen($, seen)

    return result
  })

  on('ui.render', { component: 'ContextMenu' }, ($, e, next) => {
    // El renombrado solo existe en la app de escritorio.
    if (e.surface !== 'desktop') return next(e)
    const { Box, Button } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {STATES.map(state => (
          <Button key={state.key} onPress={() => press($, state.icon)}>
            {`${state.icon} ${state.label}`.trim()}
          </Button>
        ))}
      </Box>
    )
  })
}
