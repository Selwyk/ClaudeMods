import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const MENU = { plugin: 'session-state', surface: 'desktop', component: 'ContextMenu', props: {} } as const

/** La app: el título de la sesión y si está abierta en pantalla. */
const app = (on: On) => {
  const it = { title: 'Mi sesión', isOnScreen: true, during: '' }
  const clock = mock.clock(on)
  on('mcp.call', (_, e) => {
    if (e.tool === 'set_session_title') it.title = String(e.args?.title)
    const text =
      e.tool === 'get_session'
        ? JSON.stringify({ title: it.title })
        : e.tool === 'get_layout'
          ? // Así responde la app: con una frase delante cuando no está abierta.
            it.isOnScreen
            ? JSON.stringify({ views: [{ placement: 'primary' }], open_panes: [] })
            : `This session isn't open in any window right now, so its view was left alone.\n${JSON.stringify({ views: [], open_panes: [] })}`
          : 'ok'
    return { value: { content: [{ type: 'text', text }], isError: false } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('tool.call', () => {
    it.during = it.title
    return { result: {} }
  })
  return { it, clock }
}

test('menú: el estado se sustituye y la azul se suma o se quita aparte', async ($, on) => {
  const { it } = app(on)
  const ui = await $.ui.mount(MENU)
  const expectAfter = async (key: string, title: string) => {
    await ui.press({ key })
    expect(it.title).toBe(title)
  }

  await expectAfter('progress', '🟡 Mi sesión')
  await expectAfter('review', '🔵🟡 Mi sesión')
  await expectAfter('uat', '🔵🟣 Mi sesión')
  await expectAfter('review', '🟣 Mi sesión')
  await expectAfter('blocked', '🔴 Mi sesión')
  await expectAfter('review', '🔵🔴 Mi sesión')
  await expectAfter('none', 'Mi sesión')
  await expectAfter('review', '🔵 Mi sesión')
  await ui.unmount()
})

test('azul al terminar sin mirar y fuera al entrar a leer', async ($, on) => {
  const { it, clock } = app(on)
  const end = (reason: 'answer' | 'aborted' = 'answer', agentId?: string) =>
    $.turn.complete({
      turnId: 't',
      reason,
      answer: 'Hecho.',
      durationMs: 1,
      isAborted: reason === 'aborted',
      agentId,
    })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()

  it.title = '🟣 Mi sesión'
  await end()
  expect(it.title).toBe('🟣 Mi sesión')

  it.isOnScreen = false
  await end('aborted')
  await end('answer', 'subagente')
  expect(it.title).toBe('🟣 Mi sesión')
  await end()
  expect(it.title).toBe('🔵🟣 Mi sesión')
  await clock.advance(2000)
  expect(it.title).toBe('🔵🟣 Mi sesión')

  it.isOnScreen = true
  await clock.advance(2000)
  expect(it.title).toBe('🟣 Mi sesión')

  // Puesta a mano mientras se mira: se queda hasta volver a entrar.
  it.title = '🔵🟣 Mi sesión'
  await clock.advance(4000)
  expect(it.title).toBe('🔵🟣 Mi sesión')
  it.isOnScreen = false
  await clock.advance(2000)
  it.isOnScreen = true
  await clock.advance(2000)
  expect(it.title).toBe('🟣 Mi sesión')
})

test('responder la quita y un cuestionario sin mirar la pone', async ($, on) => {
  const { it } = app(on)
  const reply = (kind: 'composer' | 'task-notification') =>
    $.prompt.submit({ text: 'vale', origin: { kind }, wait: false } as never)

  it.title = '🔵🔴 Mi sesión'
  await reply('task-notification')
  expect(it.title).toBe('🔵🔴 Mi sesión')
  await reply('composer')
  expect(it.title).toBe('🔴 Mi sesión')

  it.isOnScreen = false
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never)
  expect(it.during).toBe('🔵🔴 Mi sesión')
  expect(it.title).toBe('🔴 Mi sesión')
})

test('si la app rechaza la lectura no renombra y avisa', async ($, on) => {
  const tools: string[] = []
  const toasts: string[] = []
  on('mcp.call', (_, e) => {
    tools.push(e.tool)
    return { value: { content: [{ type: 'text', text: 'denegado' }], isError: true } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  const ui = await $.ui.mount(MENU)
  await ui.press({ key: 'done' })
  expect(tools).toEqual(['get_session'])
  expect(toasts).toEqual(['No se pudo cambiar el estado: denegado'])
  await ui.unmount()
})
