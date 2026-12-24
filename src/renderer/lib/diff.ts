export interface DiffRow {
  type: 'context' | 'add' | 'del'
  oldLine: number | null
  newLine: number | null
  oldText: string
  newText: string
}

export interface SplitDiffRow {
  left: DiffRow | null
  right: DiffRow | null
}

const MAX_LCS_LINES = 1_200

export function diffLines(before: string | null, after: string | null): DiffRow[] {
  const oldLines = (before ?? '').split('\n')
  const newLines = (after ?? '').split('\n')
  if (before === null && after !== null) {
    return newLines.map((text, index) => ({ type: 'add', oldLine: null, newLine: index + 1, oldText: '', newText: text }))
  }
  if (after === null && before !== null) {
    return oldLines.map((text, index) => ({ type: 'del', oldLine: index + 1, newLine: null, oldText: text, newText: '' }))
  }
  if (oldLines.length * newLines.length > MAX_LCS_LINES * MAX_LCS_LINES) {
    return fallbackDiff(oldLines, newLines)
  }
  const rows: DiffRow[] = []
  const widths = newLines.length + 1
  const table = new Uint32Array((oldLines.length + 1) * widths)
  const at = (i: number, j: number): number => i * widths + j
  for (let i = oldLines.length - 1; i >= 0; i -= 1) {
    for (let j = newLines.length - 1; j >= 0; j -= 1) {
      table[at(i, j)] = oldLines[i] === newLines[j]
        ? (table[at(i + 1, j + 1)] ?? 0) + 1
        : Math.max(table[at(i + 1, j)] ?? 0, table[at(i, j + 1)] ?? 0)
    }
  }
  let i = 0
  let j = 0
  let oldLine = 1
  let newLine = 1
  while (i < oldLines.length && j < newLines.length) {
    if (oldLines[i] === newLines[j]) {
      rows.push({ type: 'context', oldLine, newLine, oldText: oldLines[i] ?? '', newText: newLines[j] ?? '' })
      i += 1
      j += 1
      oldLine += 1
      newLine += 1
    } else if ((table[at(i + 1, j)] ?? 0) >= (table[at(i, j + 1)] ?? 0)) {
      rows.push({ type: 'del', oldLine, newLine: null, oldText: oldLines[i] ?? '', newText: '' })
      i += 1
      oldLine += 1
    } else {
      rows.push({ type: 'add', oldLine: null, newLine, oldText: '', newText: newLines[j] ?? '' })
      j += 1
      newLine += 1
    }
  }
  while (i < oldLines.length) {
    rows.push({ type: 'del', oldLine, newLine: null, oldText: oldLines[i] ?? '', newText: '' })
    i += 1
    oldLine += 1
  }
  while (j < newLines.length) {
    rows.push({ type: 'add', oldLine: null, newLine, oldText: '', newText: newLines[j] ?? '' })
    j += 1
    newLine += 1
  }
  return rows
}

export function splitDiffRows(rows: DiffRow[]): SplitDiffRow[] {
  const output: SplitDiffRow[] = []
  let index = 0
  while (index < rows.length) {
    const row = rows[index]
    if (!row || row.type === 'context') {
      if (row) output.push({ left: row, right: row })
      index += 1
      continue
    }
    const removed: DiffRow[] = []
    const added: DiffRow[] = []
    while (index < rows.length && rows[index]?.type !== 'context') {
      const current = rows[index]
      if (current?.type === 'del') removed.push(current)
      if (current?.type === 'add') added.push(current)
      index += 1
    }
    const count = Math.max(removed.length, added.length)
    for (let offset = 0; offset < count; offset += 1) {
      output.push({ left: removed[offset] ?? null, right: added[offset] ?? null })
    }
  }
  return output
}

function fallbackDiff(oldLines: string[], newLines: string[]): DiffRow[] {
  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < oldLines.length - prefix
    && suffix < newLines.length - prefix
    && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) suffix += 1
  const rows: DiffRow[] = []
  for (let index = 0; index < prefix; index += 1) {
    rows.push({ type: 'context', oldLine: index + 1, newLine: index + 1, oldText: oldLines[index] ?? '', newText: newLines[index] ?? '' })
  }
  const oldEnd = oldLines.length - suffix
  const newEnd = newLines.length - suffix
  for (let index = prefix; index < oldEnd; index += 1) {
    rows.push({ type: 'del', oldLine: index + 1, newLine: null, oldText: oldLines[index] ?? '', newText: '' })
  }
  for (let index = prefix; index < newEnd; index += 1) {
    rows.push({ type: 'add', oldLine: null, newLine: index + 1, oldText: '', newText: newLines[index] ?? '' })
  }
  for (let index = 0; index < suffix; index += 1) {
    const oldIndex = oldLines.length - suffix + index
    const newIndex = newLines.length - suffix + index
    rows.push({ type: 'context', oldLine: oldIndex + 1, newLine: newIndex + 1, oldText: oldLines[oldIndex] ?? '', newText: newLines[newIndex] ?? '' })
  }
  return rows
}
