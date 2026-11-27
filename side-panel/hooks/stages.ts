import type { Stage, Task } from '../types'
import { parseYaml } from './yaml'

export const LOOK: Record<
  string,
  { dot: string; color?: 'yellow' | 'blue' | 'green' | 'red'; label: string }
> = {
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
export const toTask = (folder: string, planText: string | null, stateText: string): Task => {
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

/** Una tarea ilegible: solo su carpeta y el motivo. */
export const unreadable = (folder: string, problem: string): Task => ({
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
})

export const progressOf = (task: Task) => {
  const live = task.stages.filter(s => s.status !== 'cancelled')
  return { done: live.filter(s => s.status === 'completed').length, total: live.length }
}

export const when = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(date.getDate())}/${two(date.getMonth() + 1)} ${two(date.getHours())}:${two(date.getMinutes())}`
}
