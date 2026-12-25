import { Fragment, useState } from 'react'
import { AlertCircle, Check, Copy, CornerUpLeft, FileCode2 } from 'lucide-react'
import type { Message, ToolCall } from '../../../shared/types'
import { cn, formatTokenCount, imageSource } from '../../lib/utils'
import { useDataStore } from '../../store/data'
import { useUIStore } from '../../store/ui'
import { Markdown } from '../Markdown'
import { ThoughtBlock } from './ThoughtBlock'
import { ToolGroup } from './ToolGroup'
import { SubagentCard } from './SubagentCard'
import type { SubagentInfo } from './SubagentCard'

export type TimelineMessage = Message & {
  toolCalls?: ToolCall[]
  subagents?: SubagentInfo[]
  thoughtDurationMs?: number
}

const MENTION_REGEX = /(^|\s)@([A-Za-z0-9_./-]+\.[A-Za-z0-9_-]+)/g

function UserMessageText({ text }: { text: string }) {
  const activeWorkspaceId = useDataStore((state) => state.activeWorkspaceId)
  const openPreview = useDataStore((state) => state.openPreview)
  const openInspector = useUIStore((state) => state.openInspector)
  const setSelectedFilePath = useUIStore((state) => state.setSelectedFilePath)

  const parts: Array<{ type: 'text' | 'mention'; value: string }> = []
  let lastIndex = 0
  for (const match of text.matchAll(MENTION_REGEX)) {
    const start = match.index ?? 0
    const prefix = match[1] ?? ''
    const filePath = match[2] ?? ''
    const mentionStart = start + prefix.length
    if (mentionStart > lastIndex) {
      parts.push({ type: 'text', value: text.slice(lastIndex, mentionStart) })
    }
    parts.push({ type: 'mention', value: filePath })
    lastIndex = start + match[0].length
  }
  if (lastIndex < text.length) {
    parts.push({ type: 'text', value: text.slice(lastIndex) })
  }

  const openMention = (filePath: string) => {
    if (!activeWorkspaceId) return
    setSelectedFilePath(filePath)
    void openPreview(activeWorkspaceId, filePath)
    openInspector('preview')
  }

  if (parts.length === 1 && parts[0]?.type === 'text') {
    return <div className="user-text">{text}</div>
  }

  return (
    <div className="user-text">
      {parts.map((part, idx) => (
        part.type === 'mention' ? (
          <button
            key={`${part.value}-${idx}`}
            type="button"
            className="inline-mention-chip"
            title={`Open ${part.value}`}
            onClick={() => openMention(part.value)}
          >
            <FileCode2 size={11} strokeWidth={1.75} />
            <span>{part.value}</span>
          </button>
        ) : (
          <Fragment key={idx}>{part.value}</Fragment>
        )
      ))}
    </div>
  )
}

function MessageImages({ images }: { images: string[] }) {
  if (images.length === 0) return null
  return (
    <div className="message-images">
      {images.map((image, index) => (
        <img key={`${image.slice(0, 32)}-${index}`} src={imageSource(image)} alt={`Attachment ${index + 1}`} />
      ))}
    </div>
  )
}

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setCopied(false)
    }
  }
  return (
    <button type="button" className="msg-action-btn" onClick={() => void onCopy()} title={label} aria-label={label}>
      {copied ? <Check size={12} strokeWidth={2} /> : <Copy size={12} strokeWidth={1.75} />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  )
}

export function MessageList({ messages }: { messages: Message[] }) {
  const isSending = useUIStore((state) => state.isSending)
  const injectComposerText = useUIStore((state) => state.injectComposerText)
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id

  return (
    <div className="message-list">
      {messages.map((message, index) => {
        const extended = message as TimelineMessage
        const prev = index > 0 ? messages[index - 1] : undefined
        const next = index < messages.length - 1 ? messages[index + 1] : undefined
        const isActiveAssistant = isSending && message.id === lastAssistantId
        const isContinuation = message.role === 'assistant'
          && prev?.role === 'assistant'
          && prev.turnIndex === message.turnIndex
        const isLastInTurn = message.role === 'assistant'
          && !(next?.role === 'assistant' && next.turnIndex === message.turnIndex)

        if (message.role === 'user') {
          return (
            <article className="message user-message" key={message.id}>
              <div className="user-card">
                {message.content.text && <UserMessageText text={message.content.text} />}
                <MessageImages images={message.content.images} />
                {message.content.text && (
                  <div className="user-card-actions">
                    <button
                      type="button"
                      className="msg-action-btn"
                      onClick={() => injectComposerText(message.content.text)}
                      title="Reuse in composer"
                      aria-label="Reuse prompt in composer"
                    >
                      <CornerUpLeft size={12} strokeWidth={1.75} />
                      <span>Reuse</span>
                    </button>
                    <CopyButton text={message.content.text} />
                  </div>
                )}
              </div>
            </article>
          )
        }

        if (message.role === 'assistant') {
          const hasTools = Boolean(extended.toolCalls && extended.toolCalls.length > 0)
          const hasActivity = Boolean(message.thoughtText || hasTools || (extended.subagents && extended.subagents.length > 0))
          return (
            <article className={cn('message assistant-message', isContinuation && 'is-continuation')} key={message.id}>
              {hasActivity && (
                <div className="assistant-activity">
                  {message.thoughtText && (
                    <ThoughtBlock
                      text={message.thoughtText}
                      durationMs={extended.thoughtDurationMs}
                      isThinking={isActiveAssistant && !message.content.text && !hasTools}
                    />
                  )}
                  {hasTools && <ToolGroup calls={extended.toolCalls!} />}
                  {extended.subagents?.map((subagent, subIndex) => (
                    <SubagentCard key={`${subagent.targetRig}-${subIndex}`} subagent={subagent} />
                  ))}
                </div>
              )}
              {message.content.text && <Markdown content={message.content.text} />}
              {!message.content.text && !message.thoughtText && !message.error && !hasTools && (
                isActiveAssistant
                  ? (
                    <div className="assistant-thinking">
                      <span className="thinking-dot" />
                      <span>Thinking...</span>
                    </div>
                  )
                  : <div className="assistant-stopped">Stopped</div>
              )}
              {message.error && (
                <div className="assistant-error" role="alert">
                  <div className="assistant-error-head">
                    <AlertCircle size={14} strokeWidth={2} />
                    <span>Model error</span>
                  </div>
                  <div className="assistant-error-body">{message.error}</div>
                </div>
              )}
              <MessageImages images={message.content.images} />
              {isLastInTurn && !isActiveAssistant && (message.content.text || message.decodeTps != null) && (
                <div className="assistant-footer">
                  {message.content.text && (
                    <div className="assistant-actions">
                      <CopyButton text={message.content.text} label="Copy" />
                    </div>
                  )}
                  {(message.promptTokens != null || message.decodeTps != null) && (
                    <div className="message-telemetry">
                      {message.decodeTps != null && message.decodeTps > 0 && (
                        <span>{message.decodeTps.toFixed(1)} tok/s</span>
                      )}
                      {message.promptTokens != null && (
                        <span>{formatTokenCount(message.promptTokens)} ctx</span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </article>
          )
        }

        return (
          <article className="message system-message" key={message.id}>
            <div className="system-label">{message.role}</div>
            {message.content.text && <div className="system-text">{message.content.text}</div>}
          </article>
        )
      })}
    </div>
  )
}
