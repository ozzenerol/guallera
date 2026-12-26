import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileCode2,
  LoaderCircle,
  Search,
  Table2,
  Braces,
  X,
} from 'lucide-react'
import { useDataStore } from '../../store/data'
import { fileLanguageFromPath } from '../../lib/utils'
import {
  parseDelimitedTable,
  parseJsonDocument,
  parseYamlDocument,
} from '../../lib/structuredData'
import { CodeBlock } from '../CodeBlock'
import { CsvViewer, TreeDataViewer } from './StructuredViewers'

type StructuredKind = 'csv' | 'tsv' | 'json' | 'jsonc' | 'yaml' | null

function detectStructuredKind(relativePath: string): StructuredKind {
  const lower = relativePath.toLowerCase()
  if (lower.endsWith('.csv')) return 'csv'
  if (lower.endsWith('.tsv')) return 'tsv'
  if (lower.endsWith('.json')) return 'json'
  if (lower.endsWith('.jsonc')) return 'jsonc'
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml'
  return null
}

export function FilePreview() {
  const preview = useDataStore((state) => state.preview)
  const previewLoading = useDataStore((state) => state.previewLoading)
  const [viewMode, setViewMode] = useState<'preview' | 'raw'>('preview')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [matchCount, setMatchCount] = useState(0)
  const [activeMatch, setActiveMatch] = useState(0)
  const [copied, setCopied] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const structuredKind = useMemo(
    () => (preview && !preview.isBinary ? detectStructuredKind(preview.relativePath) : null),
    [preview],
  )

  useEffect(() => {
    setViewMode('preview')
    setSearchQuery('')
    setSearchOpen(false)
    setActiveMatch(0)
    setMatchCount(0)
  }, [preview?.relativePath])

  const parsedStructured = useMemo(() => {
    if (!preview || preview.isBinary || !structuredKind) return null
    if (structuredKind === 'csv' || structuredKind === 'tsv') {
      const table = parseDelimitedTable(preview.content, structuredKind === 'tsv' ? '\t' : undefined)
      return { type: 'table' as const, table, isTsv: structuredKind === 'tsv' }
    }
    if (structuredKind === 'json' || structuredKind === 'jsonc') {
      const res = parseJsonDocument(preview.content, structuredKind === 'jsonc')
      return { type: 'tree' as const, kind: 'json' as const, result: res }
    }
    const res = parseYamlDocument(preview.content)
    return { type: 'tree' as const, kind: 'yaml' as const, result: res }
  }, [preview, structuredKind])

  const handleMatchCount = useCallback((count: number) => {
    setMatchCount(count)
    setActiveMatch((prev) => (count === 0 ? 0 : Math.min(prev, count - 1)))
  }, [])

  const stepMatch = (delta: number) => {
    if (matchCount <= 0) return
    setActiveMatch((prev) => (prev + delta + matchCount) % matchCount)
  }

  const copyRaw = async () => {
    if (!preview) return
    try {
      await navigator.clipboard.writeText(preview.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setCopied(false)
    }
  }

  if (previewLoading) {
    return <div className="inspector-empty"><LoaderCircle className="spin" size={20} /><span>Loading file preview...</span></div>
  }
  if (!preview) {
    return (
      <div className="inspector-empty">
        <FileCode2 size={22} strokeWidth={1.5} />
        <h2>Select a file</h2>
        <p>Choose a file from Sidebar &gt; Files to inspect it here.</p>
        <span>Built-in viewers for CSV, JSON, YAML, Iris, and source code</span>
      </div>
    )
  }
  if (preview.isBinary) {
    return (
      <div className="inspector-empty">
        <FileCode2 size={22} strokeWidth={1.5} />
        <h2>Binary file</h2>
        <p>{preview.relativePath}</p>
        <span>No text preview is available</span>
      </div>
    )
  }

  const showStructured = Boolean(structuredKind && viewMode === 'preview')
  const parseError = parsedStructured?.type === 'tree' && !parsedStructured.result.ok
    ? parsedStructured.result.error
    : null
  const showingCode = !showStructured || Boolean(parseError)
  const language = preview.language || fileLanguageFromPath(preview.relativePath)

  return (
    <div
      className="file-preview"
      aria-readonly="true"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && showingCode) {
          e.preventDefault()
          setSearchOpen(true)
          window.requestAnimationFrame(() => searchInputRef.current?.focus())
        }
      }}
    >
      <div className="preview-toolbar">
        <div className="preview-toolbar-file" title={preview.relativePath}>
          {structuredKind === 'csv' || structuredKind === 'tsv'
            ? <Table2 size={13} strokeWidth={1.75} />
            : structuredKind === 'json' || structuredKind === 'jsonc' || structuredKind === 'yaml'
              ? <Braces size={13} strokeWidth={1.75} />
              : <FileCode2 size={13} strokeWidth={1.75} />}
          <span className="preview-toolbar-path">{preview.relativePath}</span>
          <span className="preview-toolbar-meta">
            {preview.lineCount} lines{preview.truncated ? ' · truncated' : ''}
          </span>
        </div>

        <div className="preview-toolbar-actions">
          {structuredKind && (
            <div className="preview-mode-toggle" role="tablist" aria-label="View mode">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'preview'}
                className={viewMode === 'preview' ? 'is-active' : ''}
                onClick={() => setViewMode('preview')}
              >
                Preview
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'raw'}
                className={viewMode === 'raw' ? 'is-active' : ''}
                onClick={() => setViewMode('raw')}
              >
                <Code2 size={11} strokeWidth={1.8} />
                <span>Raw</span>
              </button>
            </div>
          )}

          {showingCode && (
            <button
              type="button"
              className={`preview-tool-btn ${searchOpen ? 'is-active' : ''}`}
              title="Find in file (Ctrl+F)"
              aria-label="Find in file"
              onClick={() => {
                setSearchOpen((open) => {
                  const next = !open
                  if (next) window.requestAnimationFrame(() => searchInputRef.current?.focus())
                  else setSearchQuery('')
                  return next
                })
              }}
            >
              <Search size={12} strokeWidth={1.8} />
            </button>
          )}

          <button
            type="button"
            className="preview-tool-btn"
            title="Copy file content"
            aria-label="Copy file content"
            onClick={() => void copyRaw()}
          >
            {copied ? <Check size={12} strokeWidth={2} /> : <Copy size={12} strokeWidth={1.75} />}
          </button>
        </div>
      </div>

      {showingCode && searchOpen && (
        <div className="code-search-bar">
          <Search size={12} strokeWidth={1.75} />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setActiveMatch(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                stepMatch(e.shiftKey ? -1 : 1)
              } else if (e.key === 'Escape') {
                setSearchOpen(false)
                setSearchQuery('')
              }
            }}
            placeholder="Find in file..."
            aria-label="Find in file"
          />
          <span className="code-search-count">
            {searchQuery.trim()
              ? matchCount > 0
                ? `${activeMatch + 1} / ${matchCount}`
                : '0 / 0'
              : ''}
          </span>
          <button
            type="button"
            onClick={() => stepMatch(-1)}
            disabled={matchCount === 0}
            title="Previous match (Shift+Enter)"
            aria-label="Previous match"
          >
            <ChevronUp size={12} />
          </button>
          <button
            type="button"
            onClick={() => stepMatch(1)}
            disabled={matchCount === 0}
            title="Next match (Enter)"
            aria-label="Next match"
          >
            <ChevronDown size={12} />
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false)
              setSearchQuery('')
            }}
            title="Close search (Esc)"
            aria-label="Close search"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {parseError && (
        <div className="preview-parse-error" role="alert">
          <AlertCircle size={13} strokeWidth={2} />
          <span>Parse error: {parseError} — showing raw source</span>
        </div>
      )}

      {showStructured && parsedStructured?.type === 'table' ? (
        <CsvViewer table={parsedStructured.table} isTsv={parsedStructured.isTsv} />
      ) : showStructured && parsedStructured?.type === 'tree' && parsedStructured.result.ok ? (
        <TreeDataViewer data={parsedStructured.result.value} kind={parsedStructured.kind} />
      ) : (
        <CodeBlock
          code={preview.content}
          language={language}
          filename={preview.relativePath}
          showLineNumbers
          showHeader={false}
          searchQuery={searchOpen ? searchQuery : ''}
          activeMatchIndex={activeMatch}
          onMatchCountChange={handleMatchCount}
        />
      )}
    </div>
  )
}
