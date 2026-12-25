import { useState } from 'react'
import { Check, ChevronDown, ChevronRight, Circle, ListChecks, LoaderCircle, X } from 'lucide-react'
import { cn } from '../../lib/utils'

export interface StepInfo {
  title: string
  status: 'pending' | 'active' | 'done' | 'error' | string
}

export function StepStrip({ steps }: { steps: StepInfo[] }) {
  const [open, setOpen] = useState(false)
  if (steps.length === 0) return null
  const done = steps.filter((step) => step.status === 'done').length
  const pct = Math.round((done / steps.length) * 100)
  const current = steps.find((step) => step.status === 'active' || step.status === 'running')
  return (
    <div className="step-strip">
      <button type="button" className="step-strip-summary" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <ListChecks size={13} className="step-strip-icon" />
        <span className="step-count-pill">{done}/{steps.length}</span>
        <span className="step-current">{current?.title || steps[steps.length - 1]?.title}</span>
        <span className="step-progress-track" aria-hidden="true">
          <span className="step-progress-fill" style={{ width: `${pct}%` }} />
        </span>
      </button>
      {open && (
        <div className="step-list">
          {steps.map((step, index) => (
            <div className={cn('step-row', `is-${step.status}`)} key={`${step.title}-${index}`}>
              {step.status === 'done'
                ? <Check size={13} className="status-ok" />
                : step.status === 'error'
                  ? <X size={13} className="status-err" />
                  : step.status === 'active' || step.status === 'running'
                    ? <LoaderCircle size={13} className="spin step-active-icon" />
                    : <Circle size={12} className="status-muted" />}
              <span className="step-title">{step.title}</span>
              <span className={cn('step-status', step.status)}>{step.status}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
