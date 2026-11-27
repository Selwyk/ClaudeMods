// Subconjunto de YAML que usan los plan.yaml: mapas, listas, escalares,
// listas en línea y bloques `|` / `>`. Un plan escrito como JSON también vale.
type Line = { indent: number; text: string }

const scalar = (raw: string): unknown => {
  const text = raw.trim()
  if (text.startsWith('"')) {
    const quoted = /^"(?:[^"\\]|\\.)*"/.exec(text)
    if (!quoted) throw new Error('cadena sin cerrar')
    return JSON.parse(quoted[0])
  }
  if (text.startsWith("'")) {
    const quoted = /^'((?:[^']|'')*)'/.exec(text)
    if (!quoted) throw new Error('cadena sin cerrar')
    return quoted[1]!.replace(/''/g, "'")
  }
  const plain = text.replace(/\s+#.*$/, '')
  if (plain.startsWith('[') || plain.startsWith('{')) {
    try {
      // Algunos planes incrustan JSON en una sola clave.
      return JSON.parse(text)
    } catch {
      // No es JSON: lista en línea de YAML.
    }
    if (plain.startsWith('{')) throw new Error('mapa en línea no admitido')
    if (!plain.endsWith(']')) throw new Error('lista sin cerrar')
    const inner = plain.slice(1, -1).trim()
    // Las comas entre comillas no separan elementos.
    const items = inner.match(/\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,\s"'][^,]*)/g)
    return (items ?? []).map(scalar)
  }
  if (plain === '' || plain === 'null' || plain === '~') return null
  if (/^-?\d+$/.test(plain)) return Number(plain)
  return plain
}

const KEY = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/

export const parseYaml = (source: string): unknown => {
  try {
    return JSON.parse(source)
  } catch {
    // No es JSON: se lee como YAML.
  }
  const lines: Line[] = source
    .split(/\r?\n/)
    .filter(line => !/^\s*(#.*)?$/.test(line) && line !== '---')
    .map(line => ({ indent: line.length - line.trimStart().length, text: line.trim() }))
  let at = 0

  /** Un escalar puede continuar en líneas más sangradas. */
  const continued = (first: string, indent: number): string => {
    const parts = [first]
    while (at < lines.length && lines[at]!.indent > indent) parts.push(lines[at++]!.text)
    return parts.join(' ')
  }

  const block = (indent: number): unknown => {
    const isList = /^-(\s|$)/.test(lines[at]!.text)
    const list: unknown[] = []
    const map: Record<string, unknown> = {}

    while (at < lines.length && lines[at]!.indent === indent) {
      const { text } = lines[at]!
      if (isList) {
        if (!/^-(\s|$)/.test(text)) break
        const rest = text.slice(1).trim()
        if (KEY.test(rest)) {
          // El mapa empieza en la propia línea del guion.
          lines[at] = { indent: indent + 2, text: rest }
          list.push(block(indent + 2))
        } else {
          at++
          list.push(rest === '' ? nested(indent) : scalar(continued(rest, indent)))
        }
        continue
      }
      const pair = KEY.exec(text)
      if (!pair) throw new Error(`línea no reconocida: ${text.slice(0, 40)}`)
      at++
      const key = pair[1]!
      const value = pair[2] ?? ''
      if (/^[|>][+-]?$/.test(value)) {
        const parts: string[] = []
        while (at < lines.length && lines[at]!.indent > indent) parts.push(lines[at++]!.text)
        map[key] = parts.join(value.startsWith('|') ? '\n' : ' ')
      } else if (value === '') {
        map[key] = nested(indent)
      } else {
        map[key] = scalar(continued(value, indent))
      }
    }

    return isList ? list : map
  }

  const nested = (parent: number): unknown => {
    const next = lines[at]
    if (!next) return null
    // YAML admite una lista a la misma altura que su clave.
    const isSameLevelList = next.indent === parent && /^-(\s|$)/.test(next.text)
    return next.indent > parent || isSameLevelList ? block(next.indent) : null
  }

  if (lines.length === 0) throw new Error('archivo vacío')
  const parsed = block(lines[0]!.indent)
  if (at < lines.length) throw new Error('sangrado no reconocido')
  return parsed
}
