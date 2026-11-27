import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Board, Stage, Task } from '../types'
import { parseYaml } from './yaml'

const PANE = 'work-stages'
const TITLE = 'Etapas'
const POLL_MS = 3000

const EMPTY: Board = { root: '', tasks: [] }
const board = atom({ plugin: 'work-stages', key: 'board' } as const, EMPTY, { shape: 'board-1' })
const pinned = atom({ plugin: 'work-stages', key: 'pinned' } as const, '', { shape: 'id-1' })
const opened = atom({ plugin: 'work-stages', key: 'open' } as const, '', { shape: 'id-1' })
const collapsed = atom({ plugin: 'work-stages', key: 'collapsed' } as const, false, { shape: 'flag-1' })

const LOOK: Record<string, { dot: string; color?: 'yellow' | 'blue' | 'green' | 'red'; label: string }> = {
  pending: { dot: '○', label: 'Pendiente' },
  in_progress: { dot: '●', color: 'yellow', label: 'En progreso' },
  awaiting_review: { dot: '◐', color: 'blue', label: 'Espera revisión' },
  completed: { dot: '●', color: 'green', label: 'Terminada' },
  blocked: { dot: '■', color: 'red', label: 'Bloqueada' },
  cancelled: { dot: '✕', label: 'Cancelada' },
  unknown: { dot: '?', label: 'Sin estado' },
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Combina plan y estado; lanza si no corresponden, para no inventar progreso. */
const toTask = (folder: string, planText: string | null, stateText: string): Task => {
  const state = obj(JSON.parse(stateText))
  const id = str(state.task_id)
  if (!id) throw new Error('state.json sin task_id')
  const delivery = state.delivery_plan ? obj(state.delivery_plan) : null
  const plan = planText === null ? null : obj(parseYaml(planText))
  if (delivery && !plan) throw new Error('falta plan.yaml')
  if (plan && plan.task_id !== id) throw new Error('task_id distinto entre plan y estado')
  if (plan && delivery && plan.plan_revision !== delivery.plan_revision) {
    throw new Error('revisión del plan distinta en el estado')
  }

  const progress = new Map(arr(delivery?.stages).map(s => [str(obj(s).id), obj(s)]))
  const results = new Map(
    arr(state.criterion_results).map(c => [str(obj(c).id), str(obj(c).result)]),
  )
  const planned = arr(plan?.stages).map(obj)
  const ids = new Set(planned.map(s => str(s.id)))
  if (delivery && (progress.size !== ids.size || [...progress.keys()].some(k => !ids.has(k)))) {
    throw new Error('las etapas del plan y del estado no coinciden')
  }

  const stages: Stage[] = planned.map(s => {
    const now = progress.get(str(s.id))
    return {
      id: str(s.id),
      title: str(s.title),
      value: str(s.value),
      status: str(now?.status) || 'unknown',
      notes: str(now?.notes),
      evidence: arr(now?.evidence).map(str),
      dependsOn: arr(s.depends_on).map(str),
      criteria: arr(s.acceptance_criteria).map(c => ({
        id: str(c),
        result: results.get(str(c)) ?? 'not_run',
      })),
    }
  })
  const approval = obj(state.pending_approval)

  return {
    folder,
    id,
    summary: str(plan?.summary),
    status: str(state.status),
    updatedAt: str(state.updated_at),
    stages,
    blockers: arr(state.blockers).map(str),
    pendingApproval: [str(approval.action), str(approval.target), str(approval.environment)]
      .filter(Boolean)
      .join(' · '),
    nextAction: str(state.next_action),
    problem: '',
  }
}

const trim = (path: string) => path.replace(/[\\/]+$/, '')

/** Admite un proyecto, su carpeta work/ o la carpeta de una tarea. */
const taskFolders = async ($: EngineInterface, root: string): Promise<string[]> => {
  if (await $.fs.exists(`${root}/state.json`)) return [root]
  const work = (await $.fs.exists(`${root}/work`)) ? `${root}/work` : root
  if (!(await $.fs.exists(work))) return []
  const folders: string[] = []
  for (const entry of await $.fs.list(work)) {
    if (entry.kind !== 'dir') continue
    const folder = `${work}/${entry.name}`
    if (await $.fs.exists(`${folder}/state.json`)) folders.push(folder)
  }
  return folders
}

const load = async ($: EngineInterface, folder: string, last?: Task): Promise<Task> => {
  try {
    // Windows PowerShell antiguo puede dejar una marca BOM al principio.
    const text = async (name: string) =>
      (await $.fs.read(`${folder}/${name}`)).replace(/^﻿/, '')
    const stateText = await text('state.json')
    const planText = (await $.fs.exists(`${folder}/plan.yaml`)) ? await text('plan.yaml') : null
    return toTask(folder, planText, stateText)
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error)
    // Se conserva la última lectura válida, marcada como no actualizada.
    if (last) return { ...last, problem }
    return {
      folder,
      id: folder.split(/[\\/]/).pop() ?? folder,
      summary: '',
      status: '',
      updatedAt: '',
      stages: [],
      blockers: [],
      pendingApproval: '',
      nextAction: '',
      problem,
    }
  }
}

const refresh = async ($: EngineInterface, newRoot?: string): Promise<Board> => {
  const before = await read($, board)
  const root = newRoot ?? (before.root || trim(await $.session.cwd()))
  const known = new Map(before.tasks.map(t => [t.folder, t]))
  const tasks: Task[] = []
  for (const folder of await taskFolders($, root)) {
    tasks.push(await load($, folder, known.get(folder)))
  }
  tasks.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
  const next: Board = { root, tasks }
  // Un sondeo en curso no debe pisar la ruta que /etapas acaba de cambiar.
  if (newRoot === undefined && (await read($, board)).root !== before.root) return next
  // Escribir solo con cambios evita redibujar cada pocos segundos.
  if (JSON.stringify(next) !== JSON.stringify(before)) await update($, board, () => next)
  return next
}

const when = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(date.getDate())}/${two(date.getMonth() + 1)} ${two(date.getHours())}:${two(date.getMinutes())}`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'etapas',
      description: 'Panel de etapas de work/<id>; admite la ruta de otro proyecto o tarea',
    })
    // El plegado se recuerda entre sesiones.
    const wasCollapsed = (await $.store.get('collapsed')) === true
    await update($, collapsed, () => wasCollapsed)
    await refresh($)
    void $.ui.open({ id: PANE, title: TITLE })
    $.clock.every(POLL_MS, () => void refresh($))

    return next(e)
  })

  on('command.run', { command: 'etapas' }, async ($, e) => {
    const path = trim(e.args.trim().replace(/^["']|["']$/g, ''))
    const root = path || trim(await $.session.cwd())
    await update($, pinned, () => '')
    await update($, opened, () => '')
    const found = await refresh($, root)
    await $.ui.open({ id: PANE, title: TITLE })

    return {
      text:
        found.tasks.length > 0
          ? `Etapas: ${found.tasks.length} tarea(s) en ${root}`
          : `No hay tareas con state.json en ${root}`,
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { root, tasks } = await read($, board)
    const pin = await read($, pinned)
    const expanded = await read($, opened)
    const task = tasks.find(t => t.folder === pin) ?? tasks[0]
    const isCollapsed = await read($, collapsed)
    const header = (
      <Button
        key="collapse"
        plain
        label={`${isCollapsed ? '▸' : '▾'} ${task?.id ?? TITLE}`}
        onPress={async () => {
          await update($, collapsed, () => !isCollapsed)
          await $.store.set('collapsed', !isCollapsed)
        }}
      />
    )

    if (isCollapsed) return <Box flexDirection="column">{header}</Box>

    if (!task) {
      return (
        <Box flexDirection="column">
          {header}
          <Text dimColor>No hay tareas en {root || 'este proyecto'}.</Text>
          <Text dimColor>Usa /etapas con la ruta de un proyecto.</Text>
        </Box>
      )
    }

    const live = task.stages.filter(s => s.status !== 'cancelled')
    const done = live.filter(s => s.status === 'completed').length

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          {header}
          {task.summary !== '' && <Text dimColor>{task.summary}</Text>}
          <Text dimColor>
            {[task.status, when(task.updatedAt) && `actualizado ${when(task.updatedAt)}`]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {task.problem !== '' && <Text color="red">Estado no actualizado: {task.problem}</Text>}
        </Box>

        <Box flexDirection="column">
          {task.stages.map(stage => {
            const look = LOOK[stage.status] ?? LOOK.unknown!
            const isOpen = expanded === `${task.folder}|${stage.id}`
            const isCancelled = stage.status === 'cancelled'
            return (
              <Box key={stage.id} flexDirection="column">
                <Box flexDirection="row" gap={1}>
                  <Text color={look.color} dimColor={look.color === undefined}>{look.dot}</Text>
                  <Button
                    key={`stage-${stage.id}`}
                    plain
                    dimColor={isCancelled}
                    label={`${stage.id} ${stage.title}`}
                    onPress={() => update($, opened, () => (isOpen ? '' : `${task.folder}|${stage.id}`))}
                  />
                </Box>
                <Box marginLeft={2} flexDirection="column">
                  <Text dimColor strikethrough={isCancelled}>{look.label}</Text>
                  {isOpen && (
                    <Box flexDirection="column">
                      <Text>{stage.value}</Text>
                      {stage.criteria.length > 0 && (
                        <Text dimColor>
                          {stage.criteria.map(c => `${c.id}: ${c.result}`).join(' · ')}
                        </Text>
                      )}
                      {stage.dependsOn.length > 0 && (
                        <Text dimColor>Depende de {stage.dependsOn.join(', ')}</Text>
                      )}
                      {stage.notes !== '' && <Text dimColor>{stage.notes}</Text>}
                      {stage.evidence.map(item => (
                        <Text dimColor>↳ {item}</Text>
                      ))}
                    </Box>
                  )}
                </Box>
              </Box>
            )
          })}
          {task.stages.length === 0 && <Text dimColor>Sin plan de etapas todavía.</Text>}
        </Box>

        <Box flexDirection="column">
          {task.stages.length > 0 && (
            <Text>{done} de {live.length} etapas completadas</Text>
          )}
          {task.blockers.map(blocker => (
            <Text color="red">Bloqueo: {blocker}</Text>
          ))}
          {task.pendingApproval !== '' && (
            <Text color="yellow">Aprobación pendiente: {task.pendingApproval}</Text>
          )}
          {task.nextAction !== '' && <Text dimColor>Siguiente: {task.nextAction}</Text>}
          <Text dimColor>Informe: {task.folder}/report.md</Text>
        </Box>

        {tasks.length > 1 && (
          <Box flexDirection="column">
            <Text bold>Tareas</Text>
            {pin !== '' && (
              <Button key="auto" plain label="Seguir la más reciente" onPress={() => update($, pinned, () => '')} />
            )}
            {tasks.map(other => (
              <Button
                key={`task-${other.folder}`}
                plain
                dimColor={other.folder !== task.folder}
                label={`${other.folder === task.folder ? '▸ ' : ''}${other.id}`}
                onPress={() => update($, pinned, () => other.folder)}
              />
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
