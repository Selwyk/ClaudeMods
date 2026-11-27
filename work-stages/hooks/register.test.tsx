import { expect, mock, test } from 'claude-code/testing'

import { parseYaml } from './yaml'

test('lee listas con comas entre comillas y textos en varias líneas', async () => {
  const parsed = parseYaml(`a: ["x, y", 'z, w', plano, "q \\"r\\""]
b:
- primera línea
  segunda
- "otra"
`)
  expect(parsed).toEqual({
    a: ['x, y', 'z, w', 'plano', 'q "r"'],
    b: ['primera línea segunda', 'otra'],
  })
})

const PANE = {
  plugin: 'work-stages',
  component: 'Pane',
  requestId: 'work-stages',
  props: {
    title: 'Etapas',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const PLAN = `schema_version: "1.1"
task_id: "DEMO-001"
plan_revision: 1
summary: "Plan de prueba"
stages:
  - id: "ST-01"
    title: "Primera entrega"
    value: >
      Valor en dos
      líneas.
    deliverables:
    - "Algo"
    acceptance_criteria: ["AC-01"]
    depends_on: []
  - id: ST-02
    title: Segunda entrega # comentario
    value: "Otro valor"
    deliverables:
      - "Algo más"
    acceptance_criteria:
      - "AC-02"
    depends_on:
      - "ST-01"
`

const state = (first: string, revision = 1) =>
  JSON.stringify({
    task_id: 'DEMO-001',
    status: 'in_progress',
    updated_at: '2026-11-27T10:00:00Z',
    delivery_plan: {
      plan_revision: revision,
      stages: [
        { id: 'ST-01', status: first, notes: '', evidence: [] },
        { id: 'ST-02', status: 'pending', notes: '', evidence: [] },
      ],
    },
    criterion_results: [{ id: 'AC-01', result: 'passed' }],
    blockers: [],
    pending_approval: null,
    next_action: 'Seguir',
  })

test('muestra las etapas, sigue los cambios y no inventa progreso', async ($, on) => {
  const files: Record<string, string> = {
    '/p/work/DEMO-001/plan.yaml': PLAN,
    '/p/work/DEMO-001/state.json': state('in_progress'),
  }
  const clock = mock.clock(on)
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
  on('command.register', () => ({ value: { command: 'etapas' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/p', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /0 de 2/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /En progreso/ })).toBeDefined()
    await ui.press({ key: 'stage-ST-01' })
    expect(await ui.find({ type: 'Text', text: /Valor en dos líneas/ })).toBeDefined()
    await ui.press({ key: 'stage-ST-01' })
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'collapse' })
  expect(await ui.find({ type: 'Text', text: /de 2/ })).toBeUndefined()
  expect(await ui.find({ key: 'stage-ST-01' })).toBeUndefined()
  expect(await ui.find({ key: 'collapse' })).toBeDefined()
  await ui.press({ key: 'collapse' })
  files['/p/work/DEMO-001/state.json'] = state('completed')
  await clock.advance(3000)
  expect(await ui.find({ type: 'Text', text: /1 de 2/ })).toBeDefined()

  files['/p/work/DEMO-001/state.json'] = state('pending', 2)
  await clock.advance(3000)
  expect(await ui.find({ type: 'Text', text: /Estado no actualizado/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /1 de 2/ })).toBeDefined()
  await ui.unmount()
})
