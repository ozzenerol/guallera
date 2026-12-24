import { useEffect, useState } from 'react'
import { Brain, ChevronDown, ChevronRight } from 'lucide-react'

export function ThoughtBlock({
  text,
  durationMs,
  isThinking = false,
}: {
  text: string
  durationMs?: number
  isThinking?: boolean
}) {
  const [open, setOpen] = useState(isThinking)
  const [userToggled, setUserToggled] = useState(false)

  useEffect(() => {
    if (isThinking && !userToggled) {
      setOpen(true)
    }
  }, [isThinking, userToggled])

  const label = isThinking
    ? 'Thinking...'
    : durationMs == null
      ? 'Thought'
      : `Thought for ${(durationMs / 1000).toFixed(1)}s`

  return (
    <div className="thought-block">
      <button
        type="button"
        className="thought-toggle"
        onClick={() => {
          setUserToggled(true)
          setOpen((value) => !value)
        }}
        aria-expanded={open}
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Brain size={13} strokeWidth={1.75} />
        <span>{label}</span>
      </button>
      {open && <div className="thought-content">{text}</div>}
    </div>
  )
}
