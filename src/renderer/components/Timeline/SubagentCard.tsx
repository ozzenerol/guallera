import { useState } from 'react'
import { ChevronDown, ChevronRight, Cpu } from 'lucide-react'
import { cn } from '../../lib/utils'

export interface SubagentInfo {
  targetRig: string
  role: string
  state: 'running' | 'done' | 'error' | string
  summary: string
}

export function SubagentCard({ subagent }: { subagent: SubagentInfo }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="subagent-card">
      <button type="button" className="subagent-summary" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Cpu size={14} strokeWidth={1.75} />
        <span className="subagent-rig">{subagent.targetRig}</span>
        <span className="subagent-role">{subagent.role}</span>
        <span className={cn('subagent-state', subagent.state)}>{subagent.state}</span>
      </button>
      {open && <div className="subagent-content">{subagent.summary}</div>}
    </div>
  )
}
