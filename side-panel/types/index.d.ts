export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

/** La última petición que usó la caché; ttlMs es 0 si no se conoce su duración. */
export type Cache = {
  at: number
  ttlMs: number
  /** Lo que reenvía el siguiente mensaje: entrada y respuesta de la última petición. */
  tokens: number
}

export type Stage = {
  id: string
  title: string
  value: string
  status: string
  notes: string
  evidence: string[]
  dependsOn: string[]
  criteria: { id: string; result: string }[]
}

export type Task = {
  folder: string
  id: string
  summary: string
  status: string
  updatedAt: string
  stages: Stage[]
  blockers: string[]
  pendingApproval: string
  nextAction: string
  /** Why the shown data is not current; '' when it is. */
  problem: string
}

export type Board = { root: string; tasks: Task[] }

export type Folds = { usage: boolean; sessions: boolean; stages: boolean; summary: boolean }

export type SessionRow = { id: string; title: string; isRunning: boolean }

/** `finished`: las que han dejado de trabajar y aún no se han marcado como vistas. */
export type Sessions = { list: SessionRow[]; finished: string[]; problem: string }

declare module 'claude-code' {
  interface PluginState {
    'side-panel': {
      limits: Shaped<Limit[]>
      cache: Shaped<Cache>
      now: Shaped<number>
      warnedCache: Shaped<number>
      board: Shaped<Board>
      pinned: Shaped<string>
      open: Shaped<string>
      folds: Shaped<Folds>
      closed: Shaped<boolean>
      sessions: Shaped<Sessions>
    }
  }
}
