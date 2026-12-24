import { useState } from 'react'
import { Check, ChevronDown, ChevronRight, Circle, LoaderCircle } from 'lucide-react'
import { cn } from '../../lib/utils'

export interface StepInfo {
  title: string
  status: 'pending' | 'active' | 'done' | 'error' | string
}

export function StepStrip({ steps }: { steps: StepInfo[] }) {
  const [open, setOpen] = useState(false)
  if (steps.length === 0) return null
  const done = steps.filter((step) => step.status === 'done').length
  const current = steps.find((step) => step.status === 'active' || step.status === 'running')
  return (
    <div className="step-strip">
      <button type="button" className="step-strip-summary" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span>{done}/{steps.length}</span>
        <span className="step-current">{current?.title || steps[steps.length - 1]?.title}</span>
      </button>
      {open && (
        <div className="step-list">
          {steps.map((step, index) => (
            <div className="step-row" key={`${step.title}-${index}`}>
              {step.status === 'done'
                ? <Check size={13} className="status-ok" />
                : step.status === 'error'
                  ? <Circle size={13} className="status-err" />
                  : step.status === 'active' || step.status === 'running'
                    ? <LoaderCircle size={13} className="spin" />
                    : <Circle size={13} className="status-muted" />}
              <span>{step.title}</span>
              <span className={cn('step-status', step.status)}>{step.status}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
