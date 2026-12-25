import { useEffect, useState } from 'react'
import { AlertCircle, Check, Copy, LoaderCircle, Square, X } from 'lucide-react'
import { useAgentStore } from '../../store/agent'
import { useUIStore } from '../../store/ui'
import { Markdown } from '../Markdown'
import { ThoughtBlock } from './ThoughtBlock'

export function BtwPanel() {
  const btw = useAgentStore((state) => state.btw)
  const stopBtw = useAgentStore((state) => state.stopBtw)
  const dismissBtw = useAgentStore((state) => state.dismissBtw)
  const settingsOpen = useUIStore((state) => state.settingsOpen)
  const commandOpen = useUIStore((state) => state.commandOpen)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!btw) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || settingsOpen || commandOpen) return
      const target = event.target as HTMLElement | null
      // Let open composer popovers handle Escape first if input is actively non-empty
      if (target?.tagName === 'TEXTAREA' && (target as HTMLTextAreaElement).value.trim().length > 0) {
        return
      }
      event.preventDefault()
      dismissBtw()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [btw, settingsOpen, commandOpen, dismissBtw])

  if (!btw) return null

  const isStreaming = btw.status === 'streaming'

  const copyAnswer = async () => {
    if (!btw.content) return
    try {
      await navigator.clipboard.writeText(btw.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="btw-dock">
      <section className="btw-card" role="region" aria-label="Side question">
        <header className="btw-header">
          <span className="btw-badge">BTW</span>
          <span className="btw-question" title={btw.question}>{btw.question}</span>
          <div className="btw-header-actions">
            {isStreaming ? (
              <>
                <LoaderCircle size={13} className="spin btw-spinner" />
                <button
                  type="button"
                  className="btw-action-btn"
                  onClick={() => void stopBtw()}
                  title="Stop side question"
                >
                  <Square size={10} fill="currentColor" />
                  <span>Stop</span>
                </button>
              </>
            ) : (
              <>
                {btw.decodeTps != null && btw.decodeTps > 0 && (
                  <span className="btw-telemetry">{btw.decodeTps.toFixed(1)} t/s</span>
                )}
                {btw.content && (
                  <button
                    type="button"
                    className="btw-action-btn"
                    onClick={() => void copyAnswer()}
                    title="Copy answer"
                  >
                    {copied ? <Check size={11} strokeWidth={2} /> : <Copy size={11} strokeWidth={1.75} />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              className="btw-close-btn"
              onClick={dismissBtw}
              title="Dismiss (Esc)"
              aria-label="Dismiss side question"
            >
              <X size={13} strokeWidth={1.85} />
            </button>
          </div>
        </header>

        <div className="btw-body">
          {btw.thoughtText && (
            <ThoughtBlock
              text={btw.thoughtText}
              durationMs={btw.thoughtDurationMs}
              isThinking={isStreaming && !btw.content}
            />
          )}
          {btw.content ? (
            <Markdown content={btw.content} />
          ) : isStreaming ? (
            <div className="btw-loading">
              <span className="thinking-dot" />
              <span>Answering side question...</span>
            </div>
          ) : btw.status === 'stopped' ? (
            <div className="btw-stopped">Stopped</div>
          ) : null}

          {btw.error && (
            <div className="btw-error" role="alert">
              <AlertCircle size={13} strokeWidth={2} />
              <span>{btw.error}</span>
            </div>
          )}
        </div>

        <footer className="btw-footer">
          <span>Ephemeral · not added to chat history · Esc to dismiss</span>
          {btw.modelId && (
            <span className="btw-model">
              {btw.modelId.replace('NemoChonk-Nano-', 'NemoChonk-').replace('-MXFP8', '').replace('-MXFP4', '')}
            </span>
          )}
        </footer>
      </section>
    </div>
  )
}
