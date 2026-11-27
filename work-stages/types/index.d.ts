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

export type Board = {
  root: string
  tasks: Task[]
}

declare module 'claude-code' {
  interface PluginState {
    'work-stages': {
      board: Shaped<Board>
      pinned: Shaped<string>
      open: Shaped<string>
      collapsed: Shaped<boolean>
    }
  }
}
