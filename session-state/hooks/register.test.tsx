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
