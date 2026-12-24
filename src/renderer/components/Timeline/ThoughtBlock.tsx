import { useState } from 'react'
import { Brain, ChevronDown, ChevronRight } from 'lucide-react'

export function ThoughtBlock({ text, durationMs }: { text: string; durationMs?: number }) {
  const [open, setOpen] = useState(false)
  const label = durationMs == null ? 'Thought block' : `Thought for ${(durationMs / 1000).toFixed(1)}s`
  return (
    <div className="thought-block">
      <button type="button" className="thought-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Brain size={13} strokeWidth={1.75} />
        <span>{open ? 'Hide thought' : label}</span>
      </button>
      {open && <div className="thought-content">{text}</div>}
    </div>
  )
}
