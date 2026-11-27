import type { Cache, Limit } from '../types'

export const FIVE_MINUTES = 300_000
export const ONE_HOUR = 3_600_000
const WEEK = 7 * 24 * ONE_HOUR

/** A partir de este porcentaje semanal se avisa. */
export const WEEK_ALERT = 80

export const LABELS: Record<string, string> = {
  seven_day: 'Semana',
  five_hour: 'Ventana de 5 horas',
  spend_limit: 'Límite de gasto',
}
const ORDER = ['seven_day', 'five_hour', 'spend_limit']

export const sorted = (list: Limit[]) =>
  [...list].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))

export const bar = (percent: number) => {
  const filled = Math.max(0, Math.min(20, Math.round(percent / 5)))
  return '█'.repeat(filled) + '░'.repeat(20 - filled)
}

/** Tonos de azul, más intenso cuanto más gastado. */
export const color = (percent: number) =>
  percent >= 90 ? '#1d4ed8' : percent >= 70 ? '#2563eb' : '#60a5fa'

export const resets = (iso: string | undefined, now: number) => {
  const left = Date.parse(iso ?? '') - now
  if (!(left > 0)) return ''
  const minutes = Math.ceil(left / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `Se reinicia en ${days} d ${hours} h`
  if (hours > 0) return `Se reinicia en ${hours} h ${minutes % 60} min`
  return `Se reinicia en ${minutes} min`
}

/** Compara lo gastado con un reparto uniforme de la semana. */
export const pace = (week: Limit, now: number) => {
  const left = Date.parse(week.resetsAt ?? '') - now
  if (!(left > 0 && left <= WEEK)) return null
  const expected = Math.round((1 - left / WEEK) * 100)
  const difference = Math.round(week.percentUsed - expected)
  const text =
    difference === 0
      ? `Al ritmo previsto (toca ${expected} %)`
      : `${Math.abs(difference)} puntos por ${difference > 0 ? 'encima' : 'debajo'} (toca ${expected} %)`
  return { text, isAhead: difference > 0 }
}

/** Milisegundos que quedan de caché, o null si no se sabe. */
export const cacheLeft = (cache: Cache, now: number) =>
  cache.ttlMs === 0 ? null : cache.at + cache.ttlMs - now

export const cacheText = (left: number) => {
  if (left <= 0) return 'caducada'
  return left < 60_000 ? 'menos de 1 min' : `${Math.floor(left / 60_000)} min`
}

/** Resumen de una línea, para el bloque plegado y la barra sobre el cuadro de texto. */
export const summary = (list: Limit[], cache: Cache, now: number) => {
  const week = list.find(limit => limit.kind === 'seven_day')
  const left = cacheLeft(cache, now)
  return [
    week ? `Semana ${week.percentUsed} %` : 'Semana —',
    `caché ${left === null ? '—' : cacheText(left)}`,
  ].join(' · ')
}

/** Versión corta para el pie, donde la app recorta a unos 23 caracteres. */
export const shortSummary = (list: Limit[], cache: Cache, now: number) => {
  const week = list.find(limit => limit.kind === 'seven_day')
  const left = cacheLeft(cache, now)
  const time = left === null ? '—' : left > 0 && left < 60_000 ? '<1 min' : cacheText(left)
  return `Sem ${week ? `${week.percentUsed} %` : '—'} · ⏱ ${time}`
}

/** Miles separados con puntos. */
export const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')

/** Margen de aviso: 5 min en la caché de una hora, 1 min en la de cinco. */
export const cacheMargin = (cache: Cache) => (cache.ttlMs > FIVE_MINUTES ? FIVE_MINUTES : 60_000)
