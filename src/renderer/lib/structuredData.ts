export interface DelimitedTable {
  headers: string[]
  rows: string[][]
  delimiter: string
  numericColumns: boolean[]
  totalRows: number
}

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string }

function countUnquoted(line: string, ch: string): number {
  let count = 0
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i]
    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (!inQuotes && c === ch) {
      count += 1
    }
  }
  return count
}

function detectDelimiter(text: string): string {
  const sample = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 6)
  if (sample.length === 0) return ','
  const candidates = [',', '\t', ';', '|']
  let best = ','
  let bestScore = -1
  for (const delim of candidates) {
    const counts = sample.map((line) => countUnquoted(line, delim))
    const first = counts[0] ?? 0
    if (first === 0) continue
    const consistent = counts.every((c) => c === first)
    const score = first * (consistent ? 10 : 1)
    if (score > bestScore) {
      bestScore = score
      best = delim
    }
  }
  return best
}

export function parseDelimitedTable(text: string, forcedDelimiter?: string): DelimitedTable {
  const normalized = text.replace(/^\uFEFF/, '')
  const delimiter = forcedDelimiter ?? detectDelimiter(normalized)
  const rawRows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < normalized.length; i += 1) {
    const c = normalized[i]!
    if (inQuotes) {
      if (c === '"') {
        if (normalized[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += c
      }
      continue
    }
    if (c === '"') {
      inQuotes = true
      continue
    }
    if (c === delimiter) {
      row.push(field)
      field = ''
      continue
    }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && normalized[i + 1] === '\n') i += 1
      row.push(field)
      field = ''
      if (row.length > 1 || row[0] !== '') {
        rawRows.push(row)
      }
      row = []
      continue
    }
    field += c
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    if (row.length > 1 || row[0] !== '') {
      rawRows.push(row)
    }
  }

  if (rawRows.length === 0) {
    return { headers: [], rows: [], delimiter, numericColumns: [], totalRows: 0 }
  }

  const colCount = rawRows.reduce((max, r) => Math.max(max, r.length), 0)
  const headers = Array.from({ length: colCount }, (_, idx) => {
    const val = rawRows[0]![idx]?.trim()
    return val ? val : `Column ${idx + 1}`
  })

  const rows = rawRows.slice(1).map((r) => {
    if (r.length === colCount) return r
    return Array.from({ length: colCount }, (_, idx) => r[idx] ?? '')
  })

  const sampleRows = rows.slice(0, 200)
  const numericColumns = headers.map((_, colIdx) => {
    let nonEmpty = 0
    let numeric = 0
    for (const r of sampleRows) {
      const val = (r[colIdx] ?? '').trim()
      if (!val) continue
      nonEmpty += 1
      const cleaned = val.replace(/,/g, '')
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cleaned) && Number.isFinite(Number(cleaned))) {
        numeric += 1
      }
    }
    return nonEmpty > 0 && numeric / nonEmpty >= 0.8
  })

  return {
    headers,
    rows,
    delimiter,
    numericColumns,
    totalRows: rows.length,
  }
}

function stripJsonCommentsAndTrailingCommas(input: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i]!
    const next = input[i + 1]
    if (inString) {
      out += c
      if (escaped) {
        escaped = false
      } else if (c === '\\') {
        escaped = true
      } else if (c === '"') {
        inString = false
      }
      continue
    }
    if (c === '"') {
      inString = true
      out += c
      continue
    }
    if (c === '/' && next === '/') {
      while (i < input.length && input[i] !== '\n') i += 1
      out += '\n'
      continue
    }
    if (c === '/' && next === '*') {
      i += 2
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1
      i += 1
      continue
    }
    out += c
  }
  return out.replace(/,\s*([}\]])/g, '$1')
}

export function parseJsonDocument(text: string, allowComments = false): ParseResult<unknown> {
  try {
    const cleaned = allowComments ? stripJsonCommentsAndTrailingCommas(text) : text
    return { ok: true, value: JSON.parse(cleaned) }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Invalid JSON',
    }
  }
}

interface YamlLine {
  indent: number
  text: string
  raw: string
  lineNo: number
}

function stripYamlComment(text: string): string {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!
    if (inSingle) {
      if (c === "'") {
        if (text[i + 1] === "'") i += 1
        else inSingle = false
      }
      continue
    }
    if (inDouble) {
      if (c === '\\') {
        i += 1
      } else if (c === '"') {
        inDouble = false
      }
      continue
    }
    if (c === "'") {
      inSingle = true
    } else if (c === '"') {
      inDouble = true
    } else if (c === '#' && (i === 0 || /\s/.test(text[i - 1]!))) {
      return text.slice(0, i).trimEnd()
    }
  }
  return text.trimEnd()
}

function findUnquotedColon(text: string): number {
  let inSingle = false
  let inDouble = false
  let depth = 0
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!
    if (inSingle) {
      if (c === "'") {
        if (text[i + 1] === "'") i += 1
        else inSingle = false
      }
      continue
    }
    if (inDouble) {
      if (c === '\\') i += 1
      else if (c === '"') inDouble = false
      continue
    }
    if (c === "'") inSingle = true
    else if (c === '"') inDouble = true
    else if (c === '[' || c === '{') depth += 1
    else if (c === ']' || c === '}') depth = Math.max(0, depth - 1)
    else if (c === ':' && depth === 0) {
      const next = text[i + 1]
      if (next === undefined || next === ' ' || next === '\t') {
        return i
      }
    }
  }
  return -1
}

function splitFlowItems(inner: string): string[] {
  const parts: string[] = []
  let current = ''
  let inSingle = false
  let inDouble = false
  let depth = 0
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i]!
    if (inSingle) {
      current += c
      if (c === "'") {
        if (inner[i + 1] === "'") {
          current += "'"
          i += 1
        } else {
          inSingle = false
        }
      }
      continue
    }
    if (inDouble) {
      current += c
      if (c === '\\' && i + 1 < inner.length) {
        current += inner[i + 1]!
        i += 1
      } else if (c === '"') {
        inDouble = false
      }
      continue
    }
    if (c === "'") {
      inSingle = true
      current += c
    } else if (c === '"') {
      inDouble = true
      current += c
    } else if (c === '[' || c === '{') {
      depth += 1
      current += c
    } else if (c === ']' || c === '}') {
      depth = Math.max(0, depth - 1)
      current += c
    } else if (c === ',' && depth === 0) {
      parts.push(current.trim())
      current = ''
    } else {
      current += c
    }
  }
  if (current.trim().length > 0) parts.push(current.trim())
  return parts
}

function unquoteYamlKey(rawKey: string): string {
  const trimmed = rawKey.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return String(parseYamlScalar(trimmed))
  }
  return trimmed
}

function parseYamlScalar(raw: string): unknown {
  const value = raw.trim()
  if (value === '' || value === 'null' || value === 'Null' || value === 'NULL' || value === '~') {
    return null
  }
  if (value === 'true' || value === 'True' || value === 'TRUE') return true
  if (value === 'false' || value === 'False' || value === 'FALSE') return false
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      return JSON.parse(value)
    } catch {
      return value.slice(1, -1)
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim()
    if (!inner) return []
    return splitFlowItems(inner).map((item) => parseYamlScalar(item))
  }
  if (value.startsWith('{') && value.endsWith('}')) {
    const inner = value.slice(1, -1).trim()
    const obj: Record<string, unknown> = {}
    if (!inner) return obj
    for (const pair of splitFlowItems(inner)) {
      const colonIdx = findUnquotedColon(pair)
      if (colonIdx === -1) {
        obj[unquoteYamlKey(pair)] = null
      } else {
        const k = unquoteYamlKey(pair.slice(0, colonIdx))
        const v = pair.slice(colonIdx + 1).trim()
        obj[k] = parseYamlScalar(v)
      }
    }
    return obj
  }
  if (/^[+-]?(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(value)) {
    const num = Number(value)
    if (Number.isFinite(num)) return num
  }
  return value
}

export function parseYamlDocument(text: string): ParseResult<unknown> {
  try {
    const rawLines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
    const lines: YamlLine[] = []
    for (let i = 0; i < rawLines.length; i += 1) {
      const raw = rawLines[i]!
      const trimmed = raw.trim()
      if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') continue
      const indent = raw.match(/^\s*/)?.[0].length ?? 0
      lines.push({ indent, text: stripYamlComment(raw.slice(indent)), raw, lineNo: i + 1 })
    }
    if (lines.length === 0) return { ok: true, value: null }

    const consumeBlockScalar = (startIdx: number, parentIndent: number, indicator: string): { value: string; nextIdx: number } => {
      const folded = indicator.startsWith('>')
      const chomp = indicator.endsWith('-') ? 'strip' : indicator.endsWith('+') ? 'keep' : 'clip'
      const startLineNo = lines[startIdx - 1]?.lineNo ?? 0
      const endLineNo = lines[startIdx]?.lineNo ?? rawLines.length + 1
      const collected: string[] = []
      let blockIndent = -1
      let rawIdx = startLineNo
      let nextLineIdx = startIdx

      while (rawIdx < rawLines.length) {
        const raw = rawLines[rawIdx]!
        if (raw.trim() === '') {
          collected.push('')
          rawIdx += 1
          continue
        }
        const ind = raw.match(/^\s*/)?.[0].length ?? 0
        if (ind <= parentIndent) break
        if (blockIndent === -1) blockIndent = ind
        collected.push(raw.slice(Math.min(blockIndent, ind)))
        rawIdx += 1
      }

      while (nextLineIdx < lines.length && lines[nextLineIdx]!.lineNo <= rawIdx) {
        nextLineIdx += 1
      }
      void endLineNo

      while (chomp !== 'keep' && collected.length > 0 && collected[collected.length - 1] === '') {
        collected.pop()
      }
      let out = folded
        ? collected.reduce((acc, line, i) => {
            if (i === 0) return line
            if (line === '') return `${acc}\n`
            if (collected[i - 1] === '') return `${acc}${line}`
            return `${acc} ${line}`
          }, '')
        : collected.join('\n')
      if (chomp === 'clip' && out.length > 0) out += '\n'
      return { value: out, nextIdx: nextLineIdx }
    }

    const parseBlock = (startIdx: number, minIndent: number): { value: unknown; nextIdx: number } => {
      if (startIdx >= lines.length) return { value: null, nextIdx: startIdx }
      const first = lines[startIdx]!
      if (first.indent < minIndent) return { value: null, nextIdx: startIdx }
      const baseIndent = first.indent

      if (first.text === '-' || first.text.startsWith('- ')) {
        const arr: unknown[] = []
        let idx = startIdx
        while (idx < lines.length) {
          const line = lines[idx]!
          if (line.indent < baseIndent) break
          if (line.indent > baseIndent) {
            throw new Error(`Unexpected indentation on line ${line.lineNo}`)
          }
          if (!(line.text === '-' || line.text.startsWith('- '))) break
          const rest = line.text === '-' ? '' : line.text.slice(2).trim()
          idx += 1
          if (!rest) {
            if (idx < lines.length && lines[idx]!.indent > baseIndent) {
              const nested = parseBlock(idx, lines[idx]!.indent)
              arr.push(nested.value)
              idx = nested.nextIdx
            } else {
              arr.push(null)
            }
            continue
          }
          if (/^[|>][+-]?$/.test(rest)) {
            const block = consumeBlockScalar(idx, baseIndent, rest)
            arr.push(block.value)
            idx = block.nextIdx
            continue
          }
          const inlineColon = findUnquotedColon(rest)
          if (inlineColon !== -1 && !rest.startsWith('{') && !rest.startsWith('[')) {
            const obj: Record<string, unknown> = {}
            const key = unquoteYamlKey(rest.slice(0, inlineColon))
            const valPart = rest.slice(inlineColon + 1).trim()
            const itemIndent = baseIndent + 2
            if (!valPart) {
              if (idx < lines.length && lines[idx]!.indent > itemIndent) {
                const nested = parseBlock(idx, lines[idx]!.indent)
                obj[key] = nested.value
                idx = nested.nextIdx
              } else {
                obj[key] = null
              }
            } else if (/^[|>][+-]?$/.test(valPart)) {
              const block = consumeBlockScalar(idx, itemIndent, valPart)
              obj[key] = block.value
              idx = block.nextIdx
            } else {
              obj[key] = parseYamlScalar(valPart)
            }
            if (idx < lines.length && lines[idx]!.indent >= itemIndent) {
              const extra = parseBlock(idx, lines[idx]!.indent)
              if (extra.value && typeof extra.value === 'object' && !Array.isArray(extra.value)) {
                Object.assign(obj, extra.value)
              }
              idx = extra.nextIdx
            }
            arr.push(obj)
            continue
          }
          arr.push(parseYamlScalar(rest))
        }
        return { value: arr, nextIdx: idx }
      }

      const firstColon = findUnquotedColon(first.text)
      if (firstColon === -1) {
        return { value: parseYamlScalar(first.text), nextIdx: startIdx + 1 }
      }

      const obj: Record<string, unknown> = {}
      let idx = startIdx
      while (idx < lines.length) {
        const line = lines[idx]!
        if (line.indent < baseIndent) break
        if (line.indent > baseIndent) break
        if (line.text === '-' || line.text.startsWith('- ')) break
        const colonIdx = findUnquotedColon(line.text)
        if (colonIdx === -1) {
          throw new Error(`Expected key: value mapping on line ${line.lineNo}`)
        }
        const key = unquoteYamlKey(line.text.slice(0, colonIdx))
        const valPart = line.text.slice(colonIdx + 1).trim()
        idx += 1
        if (!valPart) {
          if (idx < lines.length && lines[idx]!.indent > baseIndent) {
            const nested = parseBlock(idx, lines[idx]!.indent)
            obj[key] = nested.value
            idx = nested.nextIdx
          } else if (
            idx < lines.length
            && lines[idx]!.indent === baseIndent
            && (lines[idx]!.text === '-' || lines[idx]!.text.startsWith('- '))
          ) {
            const nested = parseBlock(idx, baseIndent)
            obj[key] = nested.value
            idx = nested.nextIdx
          } else {
            obj[key] = null
          }
        } else if (/^[|>][+-]?$/.test(valPart)) {
          const block = consumeBlockScalar(idx, baseIndent, valPart)
          obj[key] = block.value
          idx = block.nextIdx
        } else {
          obj[key] = parseYamlScalar(valPart)
        }
      }
      return { value: obj, nextIdx: idx }
    }

    const parsed = parseBlock(0, 0)
    return { ok: true, value: parsed.value }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Invalid YAML',
    }
  }
}
