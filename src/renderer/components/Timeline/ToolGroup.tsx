import { useState } from 'react'
import { ChevronDown, ChevronRight, FileDiff, FileSearch, Terminal, Wrench } from 'lucide-react'
import type { ToolCall } from '../../../shared/types'
import { useUIStore } from '../../store/ui'
import { cn } from '../../lib/utils'
import { ApprovalCard } from './ApprovalCard'

function summary(call: ToolCall): string {
  const args = call.args && typeof call.args === 'object' ? call.args as Record<string, unknown> : {}
  const path = typeof args.path === 'string' ? args.path : ''
  if (call.name === 'read_file' && path) return `Read ${path}`
  if ((call.name === 'write_file' || call.name === 'edit_file') && path) return `Edited ${path}`
  if (call.name === 'run_command' && typeof args.command === 'string') return `Ran ${args.command}`
  return call.name.replaceAll('_', ' ')
}

function ToolIcon({ name }: { name: string }) {
  if (name === 'read_file') return <FileSearch size={14} strokeWidth={1.75} />
  if (name === 'run_command') return <Terminal size={14} strokeWidth={1.75} />
  if (name === 'write_file' || name === 'edit_file') return <FileDiff size={14} strokeWidth={1.75} />
  return <Wrench size={14} strokeWidth={1.75} />
}

function json(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) || String(value)
  } catch {
    return String(value)
  }
}

export function ToolGroup({ calls }: { calls: ToolCall[] }) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const [raw, setRaw] = useState(false)
  const openInspector = useUIStore((state) => state.openInspector)
  if (calls.length === 0) return null
  return (
    <div className="tool-group">
      {calls.map((call) => {
        const isOpen = expanded === call.id
        return (
          <div className="tool-call" key={call.id}>
            <button type="button" className="tool-call-row" onClick={() => setExpanded(isOpen ? null : call.id)} aria-expanded={isOpen}>
              {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <ToolIcon name={call.name} />
              <span className="tool-summary">{summary(call)}</span>
              {call.durationMs != null && <span className="tool-duration">{(call.durationMs / 1000).toFixed(1)}s</span>}
              <span className={cn('tool-status', call.status)}>{call.status}</span>
            </button>
            {call.approval && <ApprovalCard approval={call.approval} />}
            {isOpen && (
              <div className="tool-details">
                <div className="tool-detail-actions">
                  <button type="button" onClick={() => openInspector('changes')}><FileDiff size={12} />Inspect diff</button>
                  <button type="button" onClick={() => setRaw((value) => !value)}>{raw ? 'Hide raw JSON' : 'Raw JSON'}</button>
                </div>
                {raw ? <pre>{json({ args: call.args, result: call.result, status: call.status })}</pre> : (
                  <div className="tool-detail-grid">
                    <div><span>Args</span><pre>{json(call.args)}</pre></div>
                    <div><span>Output</span><pre>{json(call.result)}</pre></div>
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
