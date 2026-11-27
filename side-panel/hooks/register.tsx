import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Board, Cache, Folds, Limit, Sessions, Task } from '../types'
import { groups, nextSessions, parseSessions } from './sessions'
import { LOOK, progressOf, toTask, unreadable, when } from './stages'
import {
  FIVE_MINUTES,
  LABELS,
  ONE_HOUR,
  WEEK_ALERT,
  bar,
  cacheLeft,
  cacheMargin,
  cacheText,
  color,
  pace,
  resets,
  shortSummary,
  sorted,
  summary,
  thousands,
} from './usage'

const PANE = 'side-panel'
const TITLE = 'Panel'
const TICK_MS = 3000
const SESSIONS_MS = 6000

const NO_LIMITS: Limit[] = []
const NO_CACHE: Cache = { at: 0, ttlMs: 0, tokens: 0 }
const NO_BOARD: Board = { root: '', tasks: [] }
const UNFOLDED: Folds = { usage: false, sessions: false, stages: false, summary: false }
const NO_SESSIONS: Sessions = { list: [], finished: [], problem: '' }

const limits = atom({ plugin: 'side-panel', key: 'limits' } as const, NO_LIMITS, { shape: 'limits-1' })
const cache = atom({ plugin: 'side-panel', key: 'cache' } as const, NO_CACHE, { shape: 'cache-2' })
const now = atom({ plugin: 'side-panel', key: 'now' } as const, 0, { shape: 'now-1' })
const warnedCache = atom({ plugin: 'side-panel', key: 'warnedCache' } as const, 0, { shape: 'at-1' })
const board = atom({ plugin: 'side-panel', key: 'board' } as const, NO_BOARD, { shape: 'board-1' })
const pinned = atom({ plugin: 'side-panel', key: 'pinned' } as const, '', { shape: 'id-1' })
const opened = atom({ plugin: 'side-panel', key: 'open' } as const, '', { shape: 'id-1' })
const folds = atom({ plugin: 'side-panel', key: 'folds' } as const, UNFOLDED, { shape: 'folds-1' })
const closed = atom({ plugin: 'side-panel', key: 'closed' } as const, false, { shape: 'flag-1' })
const sessions = atom({ plugin: 'side-panel', key: 'sessions' } as const, NO_SESSIONS, { shape: 'sessions-1' })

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

const loadTask = async ($: EngineInterface, folder: string, last?: Task): Promise<Task> => {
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
    return last ? { ...last, problem } : unreadable(folder, problem)
  }
}

const refreshStages = async ($: EngineInterface, newRoot?: string): Promise<Board> => {
  const before = await read($, board)
  const root = newRoot ?? (before.root || trim(await $.session.cwd()))
  const known = new Map(before.tasks.map(t => [t.folder, t]))
  const tasks: Task[] = []
  for (const folder of await taskFolders($, root)) {
    tasks.push(await loadTask($, folder, known.get(folder)))
  }
  tasks.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
  const next: Board = { root, tasks }
  // Un sondeo en curso no debe pisar la ruta que /panel acaba de cambiar.
  if (newRoot === undefined && (await read($, board)).root !== before.root) return next
  if (JSON.stringify(next) !== JSON.stringify(before)) await update($, board, () => next)
  return next
}

/** Pregunta a la app de escritorio por las demás sesiones (la actual no viene). */
const refreshSessions = async ($: EngineInterface) => {
  const before = await read($, sessions)
  let next: Sessions
  try {
    const result = await $.mcp.call('ccd_session_mgmt', 'list_sessions', { limit: 40 })
    const text = result.content.map(block => ('text' in block ? String(block.text) : '')).join('')
    if (result.isError) throw new Error(text.slice(0, 200))
    next = nextSessions(before, parseSessions(text))
  } catch (error) {
    next = { ...before, problem: error instanceof Error ? error.message : String(error) }
  }
  if (JSON.stringify(next) !== JSON.stringify(before)) await update($, sessions, () => next)
}

const warnWeek = async ($: EngineInterface, list: readonly Limit[]) => {
  const week = list.find(limit => limit.kind === 'seven_day')
  if (!week || week.percentUsed < WEEK_ALERT) return
  // Un aviso por periodo semanal, compartido entre sesiones.
  const period = (week.resetsAt ?? '').slice(0, 13)
  if ((await $.store.get('weekWarned')) === period) return
  await $.store.set('weekWarned', period)
  $.ui.toast(`Llevas el ${week.percentUsed} % del uso semanal`)
}

const warnCache = async ($: EngineInterface, time: number) => {
  const last = await read($, cache)
  const left = cacheLeft(last, time)
  if (left === null || left <= 0 || left > cacheMargin(last)) return
  if ((await read($, warnedCache)) === last.at) return
  await update($, warnedCache, () => last.at)
  $.ui.toast(`La caché del prompt caduca en ${cacheText(left)}`)
}

const setLimits = async ($: EngineInterface, list: readonly Limit[]) => {
  // Sin lectura nueva se conserva la anterior.
  if (list.length === 0) return
  await update($, limits, () => [...list])
  await warnWeek($, list)
}

const tick = async ($: EngineInterface) => {
  const time = await $.clock.now()
  await update($, now, () => time)
  await setLimits($, (await $.session.usage()).rateLimits)
  await warnCache($, time)
  await refreshStages($)
}

const openPane = async ($: EngineInterface) => {
  await update($, closed, () => false)
  await $.ui.open({ id: PANE, title: TITLE })
}

/** El botón del pie abre el panel si está cerrado y lo cierra si está abierto. */
const switchPane = async ($: EngineInterface) => {
  if (await read($, closed)) return openPane($)
  await $.ui.close({ id: PANE })
  // El cierre propio no pasa por el hook `ui.close` de este mod.
  await update($, closed, () => true)
}

const toggle = async ($: EngineInterface, section: keyof Folds) => {
  await update($, folds, value => ({ ...value, [section]: !value[section] }))
  await $.store.set('folds', await read($, folds))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'panel',
      description: 'Panel de consumo y etapas; admite la ruta de otro proyecto o tarea',
    })
    // El plegado se recuerda entre sesiones.
    const saved = (await $.store.get('folds')) as Partial<Folds> | undefined
    await update($, folds, () => ({
      usage: saved?.usage === true,
      sessions: saved?.sessions === true,
      stages: saved?.stages === true,
      summary: saved?.summary === true,
    }))
    await tick($)
    void openPane($)
    $.clock.every(TICK_MS, () => void tick($))
    void refreshSessions($)
    $.clock.every(SESSIONS_MS, () => void refreshSessions($))

    return next(e)
  })

  on('command.run', { command: 'panel' }, async ($, e) => {
    const path = trim(e.args.trim().replace(/^["']|["']$/g, ''))
    const root = path || trim(await $.session.cwd())
    await update($, pinned, () => '')
    await update($, opened, () => '')
    const found = await refreshStages($, root)
    await openPane($)

    return { text: `Panel abierto: ${found.tasks.length} tarea(s) en ${root}` }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    const result = await next(e)
    await update($, closed, () => true)

    return result
  })

  // Botón fijo al pie del cuadro de texto: resume el consumo y abre o cierra el panel.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const { Box, Button } = $.ui.resolve(e)
    const line = shortSummary(await read($, limits), await read($, cache), await read($, now))

    // Se conserva lo que dibuja la app y el botón va a continuación.
    return (
      <Box flexDirection="row" gap={2}>
        {await next(e)}
        <Button key="panel" label={line} onPress={() => switchPane($)} />
      </Box>
    )
  })

  on('session.measure', async ($, e, next) => {
    await setLimits($, e.rateLimits)

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    // La caducidad cuenta desde que se envía la petición, no desde la respuesta.
    const at = await $.clock.now()
    const result = yield* next(e)
    const used = result.usage
    // Los subagentes tienen su propia caché: solo cuenta la conversación principal.
    if (
      e.agentId === undefined &&
      used &&
      used.cache_read_input_tokens + used.cache_creation_input_tokens > 0
    ) {
      const written5m = used.ephemeral_5m_input_tokens ?? 0
      const written1h = used.ephemeral_1h_input_tokens ?? 0
      // Si solo ha leído, vale la duración de la última escritura.
      await update($, cache, last => ({
        at,
        tokens:
          used.input_tokens +
          used.cache_read_input_tokens +
          used.cache_creation_input_tokens +
          used.output_tokens,
        ttlMs: written5m > 0 ? FIVE_MINUTES : written1h > 0 ? ONE_HOUR : last.ttlMs,
      }))
      await update($, now, () => at)
    }

    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const list = sorted(await read($, limits))
    const last = await read($, cache)
    const time = await read($, now)
    const fold = await read($, folds)
    const { root, tasks } = await read($, board)
    const pin = await read($, pinned)
    const expanded = await read($, opened)
    const task = tasks.find(t => t.folder === pin) ?? tasks[0]

    const left = cacheLeft(last, time)

    const usage = (
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
        <Button
          key="fold-usage"
          plain
          label={fold.usage ? `▸ ${summary(list, last, time)}` : '▾ Consumo'}
          onPress={() => toggle($, 'usage')}
        />
        {!fold.usage && (
          <Box flexDirection="column" gap={1}>
            {list.length === 0 && (
              <Text dimColor>El uso aparece tras la primera respuesta (solo con suscripción).</Text>
            )}
            {list.map(limit => {
              const speed = limit.kind === 'seven_day' ? pace(limit, time) : null
              return (
                <Box key={limit.kind} flexDirection="column">
                  <Text>{`${LABELS[limit.kind] ?? limit.kind}: ${limit.percentUsed} % usado`}</Text>
                  <Text color={color(limit.percentUsed)}>{bar(limit.percentUsed)}</Text>
                  {speed && (
                    <Text color={speed.isAhead ? 'yellow' : 'green'}>{speed.text}</Text>
                  )}
                  <Text dimColor>{resets(limit.resetsAt, time)}</Text>
                </Box>
              )
            })}
            <Box flexDirection="column">
              <Text color="#fb923c">
                {`Caché del prompt: ${left === null ? 'sin dato todavía' : cacheText(left)}`}
              </Text>
              {left !== null && left <= 0 && (
                <Text dimColor>
                  {`Tu próximo mensaje releerá unos ${thousands(last.tokens)} tokens de la conversación`}
                </Text>
              )}
            </Box>
          </Box>
        )}
      </Box>
    )

    const others = await read($, sessions)
    const { running, attention } = groups(others)
    // La lista de sesiones solo existe en la app de escritorio.
    const chats = e.surface === 'desktop' && (
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
        <Button
          key="fold-sessions"
          plain
          label={
            fold.sessions
              ? `▸ Sesiones · ${running.length} en marcha · ${attention.length} por atender`
              : '▾ Sesiones'
          }
          onPress={() => toggle($, 'sessions')}
        />
        {!fold.sessions && (
          <Box flexDirection="column">
            {others.problem !== '' && (
              <Text color="red">No se puede leer la lista: {others.problem}</Text>
            )}
            {running.length === 0 && attention.length === 0 && (
              <Text dimColor>Ninguna en marcha ni por atender.</Text>
            )}
            {running.length > 0 && <Text bold>En marcha</Text>}
            {running.map(row => (
              <Text>{row.title}</Text>
            ))}
            {attention.length > 0 && <Text bold>Requieren atención</Text>}
            {attention.map(row =>
              others.finished.includes(row.id) ? (
                <Button
                  key={`seen-${row.id}`}
                  plain
                  label={`${row.title} · terminada ✓`}
                  onPress={() =>
                    update($, sessions, value => ({
                      ...value,
                      finished: value.finished.filter(id => id !== row.id),
                    }))
                  }
                />
              ) : (
                <Text>{row.title}</Text>
              ),
            )}
          </Box>
        )}
      </Box>
    )

    // Sin tareas no se ocupa sitio con las etapas.
    if (!task) {
      return (
        <Box flexDirection="column">
          {usage}
          {chats}
          <Text dimColor>Sin tareas en {root || 'este proyecto'}. Usa /panel con otra ruta.</Text>
        </Box>
      )
    }

    const { done, total } = progressOf(task)
    // Plegado, el título del resumen sigue avisando de lo que requiere atención.
    const summaryLine = [
      task.stages.length > 0 ? `${done} de ${total} etapas completadas` : 'Resumen',
      task.blockers.length > 0 ? `${task.blockers.length} bloqueo(s)` : '',
      task.pendingApproval !== '' ? 'aprobación pendiente' : '',
    ]
      .filter(Boolean)
      .join(' · ')
    const stages = (
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
        <Button
          key="fold-stages"
          plain
          label={fold.stages ? `▸ ${task.id} · ${done}/${total}` : '▾ Etapas'}
          onPress={() => toggle($, 'stages')}
        />
        {!fold.stages && (
          <Box flexDirection="column" gap={1}>
            <Box flexDirection="column">
              <Text bold>{task.id}</Text>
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
                        onPress={() =>
                          update($, opened, () => (isOpen ? '' : `${task.folder}|${stage.id}`))
                        }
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
              <Button
                key="fold-summary"
                plain
                label={`${fold.summary ? '▸' : '▾'} ${summaryLine}`}
                onPress={() => toggle($, 'summary')}
              />
              {!fold.summary && (
                <Box flexDirection="column">
                  {task.blockers.map(blocker => (
                    <Text color="red">Bloqueo: {blocker}</Text>
                  ))}
                  {task.pendingApproval !== '' && (
                    <Text color="yellow">Aprobación pendiente: {task.pendingApproval}</Text>
                  )}
                  {task.nextAction !== '' && <Text dimColor>Siguiente: {task.nextAction}</Text>}
                  <Text dimColor>Informe: {task.folder}/report.md</Text>
                </Box>
              )}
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
        )}
      </Box>
    )

    return (
      <Box flexDirection="column">
        {usage}
        {chats}
        {stages}
      </Box>
    )
  })
}
