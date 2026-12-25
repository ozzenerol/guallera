import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Sparkles } from 'lucide-react'
import { cn } from '../../lib/utils'

export function ThoughtBlock({
  text,
  durationMs,
  isThinking = false,
}: {
  text: string
  durationMs?: number
  isThinking?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [liveMs, setLiveMs] = useState(durationMs ?? 0)
  const startRef = useRef<number>(Date.now())

  useEffect(() => {
    if (isThinking) {
      startRef.current = Date.now() - (durationMs ?? 0)
      const timer = window.setInterval(() => {
        setLiveMs(Date.now() - startRef.current)
      }, 200)
      return () => window.clearInterval(timer)
    }
    if (durationMs != null) setLiveMs(durationMs)
    return undefined
  }, [isThinking, durationMs])

  const shownMs = isThinking ? liveMs : (durationMs ?? liveMs)
  const seconds = (shownMs / 1000).toFixed(1)
  const label = isThinking
    ? `Thinking · ${seconds}s`
    : shownMs > 0
      ? `Thought for ${seconds}s`
      : 'Thought'

  return (
    <div className={cn('thought-block', isThinking && 'is-thinking', open && 'is-open')}>
      <button
        type="button"
        className="thought-toggle"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Sparkles size={13} strokeWidth={1.75} className={cn(isThinking && 'thought-pulse')} />
        <span>{label}</span>
      </button>
      {open && <div className="thought-content">{text}</div>}
    </div>
  )
}
