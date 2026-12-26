import { useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ChevronsDownUp,
  ChevronsUpDown,
  Search,
  X,
} from 'lucide-react'
import type { DelimitedTable } from '../../lib/structuredData'
import { cn } from '../../lib/utils'

const INITIAL_CSV_ROW_LIMIT = 500

interface CsvViewerProps {
  table: DelimitedTable
  isTsv?: boolean
}

export function CsvViewer({ table, isTsv = false }: CsvViewerProps) {
  const [query, setQuery] = useState('')
  const [sortCol, setSortCol] = useState<number | null>(null)
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [showAll, setShowAll] = useState(false)

  const filteredAndSorted = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = q
      ? table.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
      : table.rows
    if (sortCol == null) return base
    const isNumeric = Boolean(table.numericColumns[sortCol])
    const dir = sortDir === 'asc' ? 1 : -1
    return [...base].sort((a, b) => {
      const av = (a[sortCol] ?? '').trim()
      const bv = (b[sortCol] ?? '').trim()
      if (av === bv) return 0
      if (!av) return 1
      if (!bv) return -1
      if (isNumeric) {
        const an = Number(av.replace(/,/g, ''))
        const bn = Number(bv.replace(/,/g, ''))
        if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * dir
      }
      return av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' }) * dir
    })
  }, [table, query, sortCol, sortDir])

  const visibleRows = showAll
    ? filteredAndSorted
    : filteredAndSorted.slice(0, INITIAL_CSV_ROW_LIMIT)

  const toggleSort = (colIdx: number) => {
    if (sortCol !== colIdx) {
      setSortCol(colIdx)
      setSortDir('asc')
    } else if (sortDir === 'asc') {
      setSortDir('desc')
    } else {
      setSortCol(null)
    }
  }

  return (
    <div className="csv-viewer">
      <div className="structured-controls">
        <div className="structured-search">
          <Search size={12} strokeWidth={1.75} />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setShowAll(false)
            }}
            placeholder="Filter rows..."
            aria-label="Filter table rows"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear filter">
              <X size={11} />
            </button>
          )}
        </div>
        <div className="structured-stats">
          <span className="structured-pill">{isTsv ? 'TSV' : 'CSV'}</span>
          <span>
            {query
              ? `${filteredAndSorted.length} / ${table.totalRows} rows`
              : `${table.totalRows} rows`}
            {' · '}
            {table.headers.length} cols
          </span>
        </div>
      </div>

      <div className="csv-table-wrap">
        <table className="csv-table">
          <thead>
            <tr>
              <th className="csv-row-num">#</th>
              {table.headers.map((header, idx) => {
                const isSorted = sortCol === idx
                const isNumeric = Boolean(table.numericColumns[idx])
                return (
                  <th key={`${header}-${idx}`} className={cn(isNumeric && 'is-numeric')}>
                    <button
                      type="button"
                      className={cn('csv-sort-btn', isSorted && 'is-sorted')}
                      onClick={() => toggleSort(idx)}
                      title={`Sort by ${header}`}
                    >
                      <span>{header}</span>
                      {isSorted
                        ? sortDir === 'asc'
                          ? <ArrowUp size={11} strokeWidth={2} />
                          : <ArrowDown size={11} strokeWidth={2} />
                        : <ArrowUpDown size={10} strokeWidth={1.6} className="csv-sort-idle" />}
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, rIdx) => (
              <tr key={rIdx}>
                <td className="csv-row-num">{rIdx + 1}</td>
                {row.map((cell, cIdx) => (
                  <td
                    key={cIdx}
                    className={cn(table.numericColumns[cIdx] && 'is-numeric')}
                    title={cell.length > 40 ? cell : undefined}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
            {visibleRows.length === 0 && (
              <tr>
                <td colSpan={table.headers.length + 1} className="csv-empty-row">
                  No matching rows
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!showAll && filteredAndSorted.length > INITIAL_CSV_ROW_LIMIT && (
        <div className="csv-more-bar">
          <span>Showing {INITIAL_CSV_ROW_LIMIT} of {filteredAndSorted.length} rows</span>
          <button type="button" onClick={() => setShowAll(true)}>
            Show all {filteredAndSorted.length}
          </button>
        </div>
      )}
    </div>
  )
}

interface TreeDataViewerProps {
  data: unknown
  kind: 'json' | 'yaml'
}

function isContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  return value !== null && typeof value === 'object'
}

function matchesFilter(key: string | null, value: unknown, query: string): boolean {
  if (!query) return true
  if (key && key.toLowerCase().includes(query)) return true
  if (!isContainer(value)) {
    return String(value).toLowerCase().includes(query)
  }
  if (Array.isArray(value)) {
    return value.some((item, idx) => matchesFilter(String(idx), item, query))
  }
  return Object.entries(value).some(([k, v]) => matchesFilter(k, v, query))
}

function formatJsonPath(parent: string, key: string, isArrayItem: boolean): string {
  if (isArrayItem) return `${parent}[${key}]`
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`
}

function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text)
  }
  const el = document.createElement('textarea')
  el.value = text
  el.style.position = 'fixed'
  el.style.opacity = '0'
  document.body.appendChild(el)
  el.select()
  document.execCommand('copy')
  el.remove()
  return Promise.resolve()
}

function renderScalarValue(value: unknown) {
  if (value === null) return <span className="tree-val is-null">null</span>
  if (typeof value === 'boolean') return <span className="tree-val is-bool">{String(value)}</span>
  if (typeof value === 'number') return <span className="tree-val is-num">{String(value)}</span>
  if (typeof value === 'string') {
    const truncated = value.length > 260 ? `${value.slice(0, 260)}…` : value
    return <span className="tree-val is-str" title={value.length > 260 ? value : undefined}>"{truncated}"</span>
  }
  return <span className="tree-val">{String(value)}</span>
}

interface TreeNodeProps {
  label: string | null
  value: unknown
  path: string
  depth: number
  isArrayItem?: boolean
  filter: string
  expandSignal: { mode: 'default' | 'expand' | 'collapse'; version: number }
  copiedPath: string | null
  onCopyPath: (path: string) => void
}

function TreeNode({
  label,
  value,
  path,
  depth,
  isArrayItem = false,
  filter,
  expandSignal,
  copiedPath,
  onCopyPath,
}: TreeNodeProps) {
  const [localOpen, setLocalOpen] = useState<boolean | null>(null)
  const [lastVersion, setLastVersion] = useState(expandSignal.version)

  if (lastVersion !== expandSignal.version) {
    setLastVersion(expandSignal.version)
    setLocalOpen(null)
  }

  if (!matchesFilter(label, value, filter)) return null

  const container = isContainer(value)
  const isArray = Array.isArray(value)
  const entries: Array<[string, unknown]> = container
    ? isArray
      ? value.map((item, idx) => [String(idx), item])
      : Object.entries(value)
    : []

  const defaultOpen = filter
    ? true
    : expandSignal.mode === 'expand'
      ? true
      : expandSignal.mode === 'collapse'
        ? depth === 0
        : depth < 2

  const isOpen = localOpen ?? defaultOpen
  const isCopied = copiedPath === path

  if (!container) {
    return (
      <div className="tree-row is-leaf" style={{ paddingLeft: `${depth * 16 + 8}px` }}>
        <span className="tree-chevron-spacer" />
        {label !== null && (
          <span className={cn('tree-key', isArrayItem && 'is-index')}>
            {isArrayItem ? `[${label}]` : label}
            <span className="tree-colon">:</span>
          </span>
        )}
        {renderScalarValue(value)}
        <button
          type="button"
          className={cn('tree-copy-path', isCopied && 'is-copied')}
          onClick={() => onCopyPath(path)}
          title={`Copy path: ${path}`}
          aria-label={`Copy path ${path}`}
        >
          {isCopied ? <Check size={10} strokeWidth={2.2} /> : <Copy size={10} strokeWidth={1.75} />}
        </button>
      </div>
    )
  }

  const summary = isArray ? `[${entries.length}]` : `{${entries.length}}`

  return (
    <div className="tree-branch">
      <div className="tree-row is-container" style={{ paddingLeft: `${depth * 16 + 8}px` }}>
        <button
          type="button"
          className="tree-toggle"
          onClick={() => setLocalOpen(!isOpen)}
          aria-expanded={isOpen}
        >
          {isOpen ? <ChevronDown size={12} strokeWidth={1.85} /> : <ChevronRight size={12} strokeWidth={1.85} />}
          {label !== null && (
            <span className={cn('tree-key', isArrayItem && 'is-index')}>
              {isArrayItem ? `[${label}]` : label}
              <span className="tree-colon">:</span>
            </span>
          )}
          <span className="tree-summary">{summary}</span>
        </button>
        <button
          type="button"
          className={cn('tree-copy-path', isCopied && 'is-copied')}
          onClick={() => onCopyPath(path)}
          title={`Copy path: ${path}`}
          aria-label={`Copy path ${path}`}
        >
          {isCopied ? <Check size={10} strokeWidth={2.2} /> : <Copy size={10} strokeWidth={1.75} />}
        </button>
      </div>
      {isOpen && entries.map(([childKey, childVal]) => (
        <TreeNode
          key={childKey}
          label={childKey}
          value={childVal}
          path={formatJsonPath(path, childKey, isArray)}
          depth={depth + 1}
          isArrayItem={isArray}
          filter={filter}
          expandSignal={expandSignal}
          copiedPath={copiedPath}
          onCopyPath={onCopyPath}
        />
      ))}
    </div>
  )
}

export function TreeDataViewer({ data, kind }: TreeDataViewerProps) {
  const [query, setQuery] = useState('')
  const [expandSignal, setExpandSignal] = useState<{ mode: 'default' | 'expand' | 'collapse'; version: number }>({
    mode: 'default',
    version: 0,
  })
  const [copiedPath, setCopiedPath] = useState<string | null>(null)

  const filter = query.trim().toLowerCase()

  const rootSummary = useMemo(() => {
    if (Array.isArray(data)) return `${data.length} items`
    if (data && typeof data === 'object') return `${Object.keys(data).length} keys`
    return typeof data
  }, [data])

  const handleCopyPath = (path: string) => {
    void copyText(path).then(() => {
      setCopiedPath(path)
      window.setTimeout(() => {
        setCopiedPath((prev) => (prev === path ? null : prev))
      }, 1200)
    })
  }

  return (
    <div className="tree-viewer">
      <div className="structured-controls">
        <div className="structured-search">
          <Search size={12} strokeWidth={1.75} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter keys or values..."
            aria-label="Filter tree nodes"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear filter">
              <X size={11} />
            </button>
          )}
        </div>
        <div className="structured-stats">
          <span className="structured-pill">{kind.toUpperCase()}</span>
          <span>{rootSummary}</span>
          <button
            type="button"
            className="structured-icon-btn"
            title="Expand all"
            onClick={() => setExpandSignal((s) => ({ mode: 'expand', version: s.version + 1 }))}
          >
            <ChevronsUpDown size={12} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="structured-icon-btn"
            title="Collapse all"
            onClick={() => setExpandSignal((s) => ({ mode: 'collapse', version: s.version + 1 }))}
          >
            <ChevronsDownUp size={12} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="tree-body" role="tree">
        <TreeNode
          label={null}
          value={data}
          path="$"
          depth={0}
          filter={filter}
          expandSignal={expandSignal}
          copiedPath={copiedPath}
          onCopyPath={handleCopyPath}
        />
      </div>
    </div>
  )
}
