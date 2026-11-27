import type { SessionRow, Sessions } from '../types'

/** Estados de session-state que piden atención: para revisar y bloqueada. */
const MARKED = /^(?:🔵|🔴)/u

/** Lee la respuesta de `list_sessions` de la app de escritorio. */
export const parseSessions = (text: string): SessionRow[] => {
  const data: unknown = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1))
  if (!Array.isArray(data)) throw new Error('respuesta no reconocida')
  return data.map(item => {
    const row = item as { sessionId?: unknown; title?: unknown; isRunning?: unknown }
    return {
      id: String(row.sessionId),
      title: String(row.title ?? 'Sin título'),
      isRunning: row.isRunning === true,
    }
  })
}

/** La app no dice si una sesión espera respuesta: se anota cuáles dejan de trabajar. */
export const nextSessions = (before: Sessions, list: SessionRow[]): Sessions => {
  const wasRunning = new Set(before.list.filter(s => s.isRunning).map(s => s.id))
  const finished = list
    .filter(s => !s.isRunning && (wasRunning.has(s.id) || before.finished.includes(s.id)))
    .map(s => s.id)
  return { list, finished, problem: '' }
}

export const groups = (sessions: Sessions) => ({
  running: sessions.list.filter(s => s.isRunning),
  attention: sessions.list.filter(
    s => !s.isRunning && (sessions.finished.includes(s.id) || MARKED.test(s.title)),
  ),
})
