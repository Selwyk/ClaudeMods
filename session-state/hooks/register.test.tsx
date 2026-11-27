import { expect, test } from 'claude-code/testing'

const MENU = { plugin: 'session-state', surface: 'desktop', component: 'ContextMenu', props: {} } as const

test('pone, sustituye y quita el icono sin tocar el resto del título', async ($, on) => {
  let title = 'Mi sesión'
  on('mcp.call', (_, e) => {
    if (e.tool === 'set_session_title') title = String(e.args?.title)
    const text = e.tool === 'get_session' ? JSON.stringify({ title }) : 'ok'
    return { value: { content: [{ type: 'text', text }], isError: false } }
  })
  on('ui.toast', () => ({ value: undefined }))

  const ui = await $.ui.mount(MENU)
  await ui.press({ key: 'waiting' })
  expect(title).toBe('🟡 Mi sesión')
  await ui.press({ key: 'uat' })
  expect(title).toBe('🟣 Mi sesión')
  await ui.press({ key: 'blocked' })
  expect(title).toBe('🔴 Mi sesión')
  await ui.press({ key: 'none' })
  expect(title).toBe('Mi sesión')
  await ui.unmount()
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

test('se marca en azul al terminar y se limpia al responder', async ($, on) => {
  let title = 'Mi sesión'
  on('mcp.call', (_, e) => {
    if (e.tool === 'set_session_title') title = String(e.args?.title)
    const text = e.tool === 'get_session' ? JSON.stringify({ title }) : 'ok'
    return { value: { content: [{ type: 'text', text }], isError: false } }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  let during = ''
  on('tool.call', () => {
    during = title
    return { result: {} }
  })
  const end = (reason: 'answer' | 'aborted' = 'answer', agentId?: string) =>
    $.turn.complete({
      turnId: 't',
      reason,
      answer: 'Hecho.',
      durationMs: 1,
      isAborted: reason === 'aborted',
      agentId,
    })
  const reply = (kind: 'composer' | 'task-notification') =>
    $.prompt.submit({ text: 'vale', origin: { kind }, wait: false } as never)

  await end('aborted')
  await end('answer', 'subagente')
  expect(title).toBe('Mi sesión')
  await end()
  expect(title).toBe('🔵 Mi sesión')
  await reply('task-notification')
  expect(title).toBe('🔵 Mi sesión')
  await reply('composer')
  expect(title).toBe('Mi sesión')

  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as never)
  expect(during).toBe('🔵 Mi sesión')
  expect(title).toBe('Mi sesión')

  // Un estado puesto a mano no se pisa ni se borra.
  title = '🟣 Mi sesión'
  await end()
  await reply('composer')
  expect(title).toBe('🟣 Mi sesión')
})
