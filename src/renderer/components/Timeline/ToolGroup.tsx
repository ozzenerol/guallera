import { useState } from 'react'
import type { MouseEvent } from 'react'
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileDiff,
  FileSearch,
  FolderPlus,
  GitBranch,
  Globe,
  ListChecks,
  LoaderCircle,
  Plug,
  Search,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react'
import type { ToolCall } from '../../../shared/types'
import { useDataStore } from '../../store/data'
import { useAgentStore } from '../../store/agent'
import { useUIStore } from '../../store/ui'
import { cn } from '../../lib/utils'
import { ApprovalCard } from './ApprovalCard'

function splitSummary(call: ToolCall): { verb: string; target: string; filePath?: string } {
  const args = call.args && typeof call.args === 'object' ? call.args as Record<string, unknown> : {}
  const path = typeof args.path === 'string'
    ? args.path
    : typeof args.file_path === 'string'
      ? args.file_path
      : ''

  if (call.name === 'read_file') return { verb: 'Read', target: path || 'file', filePath: path || undefined }
  if (call.name === 'write_file') return { verb: 'Wrote', target: path || 'file', filePath: path || undefined }
  if (call.name === 'edit_file') return { verb: 'Edited', target: path || 'file', filePath: path || undefined }
  if (call.name === 'glob') return { verb: 'Found', target: typeof args.pattern === 'string' ? args.pattern : 'files' }
  if (call.name === 'grep') return { verb: 'Searched', target: typeof args.pattern === 'string' ? `"${args.pattern}"` : 'code' }
  if (call.name === 'run_command') {
    const cmd = typeof args.command === 'string' ? args.command.trim() : ''
    return { verb: 'Ran', target: cmd.length > 76 ? `${cmd.slice(0, 76)}…` : (cmd || 'command') }
  }
  if (call.name === 'git_status') return { verb: 'Git status', target: '' }
  if (call.name === 'git_diff') return { verb: 'Git diff', target: path, filePath: path || undefined }
  if (call.name === 'update_plan') return { verb: 'Updated plan', target: '' }
  if (call.name === 'spawn_subagent') return { verb: 'Delegated', target: typeof args.role === 'string' ? args.role : 'subagent' }
  if (call.name === 'create_workspace') return { verb: 'Created workspace', target: typeof args.name === 'string' ? args.name : '' }
  if (call.name === 'web_search') return { verb: 'Web search', target: typeof args.query === 'string' ? `"${args.query}"` : '' }
  if (call.name.startsWith('mcp__')) {
    const [, server, ...rest] = call.name.split('__')
    const tool = rest.join('__') || call.name
    const q = typeof args.query === 'string' ? ` "${args.query}"` : ''
    return { verb: `MCP ${server}`, target: `${tool}${q}` }
  }
  return { verb: call.name.replaceAll('_', ' '), target: '' }
}

function splitPathParts(filePath: string): { base: string; dir: string } {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\.\//, '')
  const idx = normalized.lastIndexOf('/')
  if (idx === -1) return { base: normalized, dir: '' }
  return { base: normalized.slice(idx + 1), dir: normalized.slice(0, idx) }
}

function ToolIcon({ name }: { name: string }) {
  if (name === 'read_file') return <FileSearch size={12} strokeWidth={1.75} />
  if (name === 'write_file' || name === 'edit_file') return <FileDiff size={12} strokeWidth={1.75} />
  if (name === 'glob' || name === 'grep') return <Search size={12} strokeWidth={1.75} />
  if (name === 'run_command') return <Terminal size={12} strokeWidth={1.75} />
  if (name === 'git_status' || name === 'git_diff') return <GitBranch size={12} strokeWidth={1.75} />
  if (name === 'update_plan') return <ListChecks size={12} strokeWidth={1.75} />
  if (name === 'spawn_subagent') return <Bot size={12} strokeWidth={1.75} />
  if (name === 'create_workspace') return <FolderPlus size={12} strokeWidth={1.75} />
  if (name === 'web_search') return <Globe size={12} strokeWidth={1.75} />
  if (name.startsWith('mcp__')) return <Plug size={12} strokeWidth={1.75} />
  return <Wrench size={12} strokeWidth={1.75} />
}

function StatusBadge({ status }: { status: ToolCall['status'] }) {
  if (status === 'running' || status === 'streaming') {
    return <LoaderCircle size={12} className="spin tool-status-icon is-running" />
  }
  if (status === 'done') {
    return <CheckCircle2 size={12} className="tool-status-icon is-done" />
  }
  if (status === 'error' || status === 'rejected') {
    return <XCircle size={12} className="tool-status-icon is-error" />
  }
  return <span className={cn('tool-status', status)}>{status}</span>
}

function json(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) || String(value)
  } catch {
    return String(value)
  }
}

function resultText(result: unknown): string {
  if (result == null) return ''
  if (typeof result === 'string') return result
  if (typeof result === 'object' && 'content' in result && typeof (result as { content?: unknown }).content === 'string') {
    return (result as { content: string }).content
  }
  return json(result)
}

function buildCategorySummary(calls: ToolCall[]): string[] {
  let reads = 0
  let edits = 0
  let searches = 0
  let cmds = 0
  let mcp = 0
  for (const call of calls) {
    if (call.name === 'read_file') reads += 1
    else if (call.name === 'write_file' || call.name === 'edit_file') edits += 1
    else if (call.name === 'glob' || call.name === 'grep' || call.name === 'web_search') searches += 1
    else if (call.name === 'run_command') cmds += 1
    else if (call.name.startsWith('mcp__')) mcp += 1
  }
  const tags: string[] = []
  if (reads > 0) tags.push(`Read ${reads}`)
  if (searches > 0) tags.push(`Search ${searches}`)
  if (edits > 0) tags.push(`Edited ${edits}`)
  if (cmds > 0) tags.push(`Ran ${cmds}`)
  if (mcp > 0) tags.push(`MCP ${mcp}`)
  return tags
}

function ToolRow({ call }: { call: ToolCall }) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'output' | 'args' | 'raw'>('output')
  const [copied, setCopied] = useState(false)
  const activeWorkspaceId = useDataStore((state) => state.activeWorkspaceId)
  const openPreview = useDataStore((state) => state.openPreview)
  const changes = useAgentStore((state) => state.changes)
  const openInspector = useUIStore((state) => state.openInspector)
  const setSelectedFilePath = useUIStore((state) => state.setSelectedFilePath)
  const setSelectedChangeId = useUIStore((state) => state.setSelectedChangeId)
  const { verb, target, filePath } = splitSummary(call)
  const output = resultText(call.result)

  const copyOutput = async () => {
    try {
      await navigator.clipboard.writeText(view === 'args' ? json(call.args) : output)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setCopied(false)
    }
  }

  const openFileTarget = (event: MouseEvent) => {
    event.stopPropagation()
    if (!filePath) return
    const normalized = filePath.replace(/^\.\//, '')
    if (call.name === 'write_file' || call.name === 'edit_file') {
      const match = [...changes].reverse().find((c) => c.filePath === normalized || c.filePath.endsWith(`/${normalized}`))
      if (match) {
        setSelectedChangeId(match.id)
        openInspector('changes')
        return
      }
    }
    if (!activeWorkspaceId) return
    setSelectedFilePath(normalized)
    void openPreview(activeWorkspaceId, normalized)
    openInspector('preview')
  }

  const parts = filePath ? splitPathParts(filePath) : null

  return (
    <div className={cn('timeline-step', open && 'is-open', `is-${call.status}`)}>
      <div className="timeline-step-row" onClick={() => setOpen((v) => !v)} role="button" tabIndex={0} onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          setOpen((v) => !v)
        }
      }} aria-expanded={open}>
        <span className={cn('timeline-step-node', `is-${call.status}`)} />
        <span className="tool-icon"><ToolIcon name={call.name} /></span>
        <span className="tool-summary">
          <span className="tool-verb">{verb}</span>
          {parts ? (
            <button
              type="button"
              className="tool-file-chip"
              onClick={openFileTarget}
              title={`Open ${filePath}`}
            >
              <FileCode2 size={11} strokeWidth={1.75} />
              <span className="tool-file-base">{parts.base}</span>
              {parts.dir && <span className="tool-file-dir">{parts.dir}</span>}
            </button>
          ) : target ? (
            <span className="tool-target">{target}</span>
          ) : null}
        </span>
        {call.durationMs != null && call.durationMs >= 50 && (
          <span className="tool-duration">{(call.durationMs / 1000).toFixed(1)}s</span>
        )}
        <StatusBadge status={call.status} />
        <span className="tool-chevron">{open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>
      </div>
      {call.approval && <ApprovalCard approval={call.approval} />}
      {open && (
        <div className="tool-details">
          <div className="tool-detail-actions">
            <div className="tool-detail-tabs">
              <button type="button" className={cn(view === 'output' && 'is-active')} onClick={() => setView('output')}>Output</button>
              <button type="button" className={cn(view === 'args' && 'is-active')} onClick={() => setView('args')}>Args</button>
              <button type="button" className={cn(view === 'raw' && 'is-active')} onClick={() => setView('raw')}>JSON</button>
            </div>
            <div className="tool-detail-right">
              {(call.name === 'write_file' || call.name === 'edit_file' || call.name === 'run_command') && (
                <button type="button" onClick={() => openInspector('changes')}>
                  <FileDiff size={11} />
                  <span>Diff</span>
                </button>
              )}
              <button type="button" onClick={() => void copyOutput()}>
                {copied ? <Check size={11} /> : <Copy size={11} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
          <pre className="tool-detail-pre">
            {view === 'output'
              ? (output || '(no output)')
              : view === 'args'
                ? json(call.args)
                : json({ args: call.args, result: call.result, status: call.status })}
          </pre>
        </div>
      )}
    </div>
  )
}

export function ToolGroup({ calls }: { calls: ToolCall[] }) {
  const hasActiveOrApproval = calls.some((c) => c.status === 'running' || c.status === 'streaming' || Boolean(c.approval))
  const canCollapse = calls.length >= 2 && !hasActiveOrApproval && calls.every((c) => c.status === 'done')
  const [expanded, setExpanded] = useState(!canCollapse)

  if (calls.length === 0) return null

  const totalMs = calls.reduce((sum, c) => sum + (c.durationMs ?? 0), 0)
  const tags = buildCategorySummary(calls)

  if (canCollapse && !expanded) {
    return (
      <div className="activity-timeline is-collapsed">
        <button
          type="button"
          className="activity-summary-btn"
          onClick={() => setExpanded(true)}
          aria-expanded={false}
        >
          <ChevronRight size={13} />
          <CheckCircle2 size={13} className="tool-status-icon is-done" />
          <span className="activity-summary-title">
            {totalMs >= 100
              ? `Worked for ${(totalMs / 1000).toFixed(1)}s`
              : 'Completed'}
            {' · '}
            {calls.length} {calls.length === 1 ? 'step' : 'steps'}
          </span>
          {tags.length > 0 && (
            <span className="activity-summary-tags">
              {tags.map((tag) => <span key={tag} className="activity-tag">{tag}</span>)}
            </span>
          )}
        </button>
      </div>
    )
  }

  return (
    <div className="activity-timeline">
      {canCollapse && (
        <button
          type="button"
          className="activity-summary-btn is-open"
          onClick={() => setExpanded(false)}
          aria-expanded={true}
        >
          <ChevronDown size={13} />
          <CheckCircle2 size={13} className="tool-status-icon is-done" />
          <span className="activity-summary-title">
            {totalMs >= 100
              ? `Worked for ${(totalMs / 1000).toFixed(1)}s`
              : 'Completed'}
            {' · '}
            {calls.length} steps
          </span>
        </button>
      )}
      <div className="activity-rail">
        {calls.map((call) => <ToolRow key={call.id} call={call} />)}
      </div>
    </div>
  )
}
