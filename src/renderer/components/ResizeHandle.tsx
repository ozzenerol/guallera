import { useEffect, useRef } from 'react'
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { clamp } from '../lib/utils'

interface ResizeHandleProps {
  side: 'left' | 'right'
  value: number
  min: number
  max: number
  label: string
  onChange: (value: number) => void
}

export function ResizeHandle({ side, value, min, max, label, onChange }: ResizeHandleProps) {
  const cleanup = useRef<(() => void) | null>(null)

  useEffect(() => () => cleanup.current?.(), [])

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    cleanup.current?.()
    const startX = event.clientX
    const startValue = value
    const previousSelect = document.body.style.userSelect
    document.body.style.userSelect = 'none'
    const move = (moveEvent: PointerEvent) => {
      const delta = side === 'left' ? startX - moveEvent.clientX : moveEvent.clientX - startX
      onChange(clamp(startValue + delta, min, max))
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      document.body.style.userSelect = previousSelect
      cleanup.current = null
    }
    cleanup.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }

  const keyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const direction = event.key === 'ArrowLeft' ? -1 : 1
    const signedDirection = side === 'left' ? -direction : direction
    onChange(clamp(value + signedDirection * 16, min, max))
  }

  return (
    <div
      className={`resize-handle resize-handle-${side}`}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      onPointerDown={startResize}
      onKeyDown={keyDown}
    />
  )
}
