import type { On, Register } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { parseYaml } from './yaml'

const PANE = {
  plugin: 'side-panel',
  component: 'Pane',
  requestId: 'side-panel',
  props: {
    title: 'Panel',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const START = Date.parse('2026-01-01T10:00:00Z')

const PLAN = `task_id: DEMO-001
plan_revision: 1
summary: Plan de prueba
stages:
  - id: ST-01
    title: Primera entrega
    value: >
      Valor en dos
      líneas.
    acceptance_criteria: [AC-01]
    depends_on: []
`

const state = (status: string, revision = 1) =>
  JSON.stringify({
    task_id: 'DEMO-001',
    status: 'in_progress',
    updated_at: '2026-01-01T09:00:00Z',
    delivery_plan: {
      plan_revision: revision,
      stages: [{ id: 'ST-01', status, notes: '', evidence: [] }],
    },
    criterion_results: [],
    blockers: [],
    pending_approval: null,
    next_action: 'Seguir',
  })

/** Lo que hay debajo del mod: archivos, uso, modelo y avisos. */
const world = (on: On, files: Record<string, string>) => {
  const toasts: string[] = []
  const chats: { sessionId: string; title: string; isRunning: boolean }[] = []
  on('mcp.call', () => ({
    value: { content: [{ type: 'text', text: JSON.stringify(chats) }], isError: false },
  }))
  const usage = { week: 43.5, written1h: 500 }
  const clock = mock.clock(on, { now: START })
  mock.store(on)
  const path = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  on('fs.exists', (_, e) => ({
    value: Object.keys(files).some(f => f === path(e.path) || f.startsWith(`${path(e.path)}/`)),
  }))
  on('fs.read', (_, e) => ({ value: files[path(e.path)]! }))
  on('fs.list', () => ({
    value: [{ name: 'DEMO-001', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }],
  }))
  on('session.cwd', () => ({ value: '/p' }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 12, resetsAt: '2026-01-01T12:30:00Z' },
        { kind: 'seven_day', percentUsed: usage.week, resetsAt: '2026-01-04T22:00:00Z' },
      ],
    },
  }))
  on('command.register', () => ({ value: { command: 'panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.step', async function* (_, e) {
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn' as const,
      usage: {
        input_tokens: 150_000,
        output_tokens: 1,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: usage.written1h,
        ephemeral_5m_input_tokens: 0,
        ephemeral_1h_input_tokens: usage.written1h,
        model: 'm',
      },
    }
  })

  return { toasts, usage, clock, chats }
}

test('lee listas con comas entre comillas y textos en varias líneas', async () => {
  expect(parseYaml(`a: ["x, y", 'z, w', plano]\nb:\n- primera línea\n  segunda\n`)).toEqual({
    a: ['x, y', 'z, w', 'plano'],
    b: ['primera línea segunda'],
  })
})

// Simular horas de sondeo cada 3 s supera el margen por defecto.
test('consumo: ritmo, caché, plegado y avisos', { timeoutMs: 60_000 }, async ($, on) => {
  const { toasts, usage, clock } = world(on, {})
  const step = async (agentId?: string) => {
    const stream = $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1, agentId })
    for await (const chunk of stream) void chunk
  }

  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const has = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  expect(await has(/Semana: 43.5 % usado/)).toBe(true)
  // Quedan 3 días y medio de 7: toca el 50 %.
  expect(await has(/puntos por debajo \(toca 50 %\)/)).toBe(true)
  expect(await has(/Caché del prompt: sin dato/)).toBe(true)
  expect(await has(/Sin tareas/)).toBe(true)

  await step()
  expect(await has(/Caché del prompt: 60 min/)).toBe(true)
  await clock.advance(10 * 60_000)
  await step('sub')
  expect(await has(/Caché del prompt: 50 min/)).toBe(true)

  // Plegado: queda una sola línea con lo esencial.
  await ui.press({ key: 'fold-usage' })
  expect(await has(/usado/)).toBe(false)
  expect((await ui.find({ key: 'fold-usage' }))?.text).toContain('Semana 43.5 % · caché 50 min')
  await ui.press({ key: 'fold-usage' })

  expect(toasts).toEqual([])
  await clock.advance(46 * 60_000)
  expect(toasts).toEqual(['La caché del prompt caduca en 5 min'])

  // Una petición que solo lee renueva con la duración anterior.
  usage.written1h = 0
  await step()
  expect(await has(/Caché del prompt: 60 min/)).toBe(true)

  usage.week = 81
  await clock.advance(9000)
  expect(toasts.filter(t => t.includes('81 %'))).toHaveLength(1)

  expect(await has(/releerá/)).toBe(false)
  await clock.advance(61 * 60_000)
  expect(await has(/Caché del prompt: caducada/)).toBe(true)
  // Entrada, caché leída y respuesta de la última petición.
  expect(await has(/releerá unos 150\.101 tokens/)).toBe(true)
  await ui.unmount()
})

test('etapas bajo el consumo, sin inventar progreso', async ($, on) => {
  const files: Record<string, string> = {
    '/p/work/DEMO-001/plan.yaml': PLAN,
    '/p/work/DEMO-001/state.json': state('in_progress'),
  }
  const { clock } = world(on, files)
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ key: 'fold-usage' })).toBeDefined()
    expect((await ui.find({ key: 'fold-summary' }))?.text).toContain('0 de 1')
    await ui.press({ key: 'stage-ST-01' })
    expect(await ui.find({ type: 'Text', text: /Valor en dos líneas/ })).toBeDefined()
    await ui.press({ key: 'stage-ST-01' })
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'fold-stages' })
  expect(await ui.find({ key: 'stage-ST-01' })).toBeUndefined()
  expect((await ui.find({ key: 'fold-stages' }))?.text).toContain('DEMO-001 · 0/1')
  await ui.press({ key: 'fold-stages' })

  expect(await ui.find({ type: 'Text', text: /Siguiente: Seguir/ })).toBeDefined()
  await ui.press({ key: 'fold-summary' })
  expect(await ui.find({ type: 'Text', text: /Siguiente/ })).toBeUndefined()
  expect((await ui.find({ key: 'fold-summary' }))?.text).toContain('▸ 0 de 1')
  await ui.press({ key: 'fold-summary' })

  files['/p/work/DEMO-001/state.json'] = state('completed')
  await clock.advance(3000)
  expect((await ui.find({ key: 'fold-summary' }))?.text).toContain('1 de 1')

  files['/p/work/DEMO-001/state.json'] = state('pending', 2)
  await clock.advance(3000)
  expect(await ui.find({ type: 'Text', text: /Estado no actualizado/ })).toBeDefined()
  expect((await ui.find({ key: 'fold-summary' }))?.text).toContain('1 de 1')
  await ui.unmount()
})

// El kit no cierra paneles: lo hace un mod auxiliar con un comando.
const closer = {
  name: 'closer',
  register: ((on) => {
    on('command.run', { command: 'cerrar' }, async $ => {
      await $.ui.close({ id: 'side-panel' })
      return { text: '' }
    })
  }) as Register,
}

test('el botón del pie siempre está y abre o cierra el panel', { plugins: [closer] }, async ($, on) => {
  world(on, {})
  const calls: string[] = []
  on('ui.close', () => {
    calls.push('cerrar')
    return { value: undefined }
  })
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>ayuda de la app</Text>
  })
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({
    plugin: 'side-panel',
    surface: 'desktop',
    component: 'SessionMode',
    props: { modes: [] },
  })
  // Visible con el panel abierto.
  expect((await band.find({ key: 'panel' }))?.text).toContain('Sem 43.5 % · ⏱ —')
  expect(await band.find({ type: 'Text', text: /ayuda de la app/ })).toBeDefined()

  await band.press({ key: 'panel' })
  expect(calls).toEqual(['cerrar'])
  expect(await band.find({ key: 'panel' })).toBeDefined()

  // Con el panel cerrado, vuelve a abrirlo sin cerrar nada.
  await band.press({ key: 'panel' })
  expect(calls).toEqual(['cerrar'])

  // Cerrado con su aspa o por otro, la siguiente pulsación lo abre.
  await $.command.run({ command: 'cerrar' } as never)
  await band.press({ key: 'panel' })
  expect(calls).toEqual(['cerrar', 'cerrar'])
  await band.unmount()
})

test('sesiones: en marcha, terminadas y marcadas', async ($, on) => {
  const { chats, clock } = world(on, {})
  chats.push(
    { sessionId: 'a', title: 'Trabajando', isRunning: true },
    { sessionId: 'b', title: '🔴 Bloqueada ayer', isRunning: false },
    { sessionId: 'c', title: 'Parada sin más', isRunning: false },
  )
  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })
  // La primera lectura no bloquea el arranque.
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const has = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  expect(await has(/Trabajando/)).toBe(true)
  expect(await has(/Bloqueada ayer/)).toBe(true)
  expect(await has(/Parada sin más/)).toBe(false)

  chats[0]!.isRunning = false
  await clock.advance(6000)
  expect((await ui.find({ key: 'seen-a' }))?.text).toContain('terminada')

  await ui.press({ key: 'fold-sessions' })
  expect((await ui.find({ key: 'fold-sessions' }))?.text).toContain('0 en marcha · 2 por atender')
  await ui.press({ key: 'fold-sessions' })

  await ui.press({ key: 'seen-a' })
  expect(await ui.find({ key: 'seen-a' })).toBeUndefined()
  await clock.advance(6000)
  expect(await ui.find({ key: 'seen-a' })).toBeUndefined()
  await ui.unmount()
})
