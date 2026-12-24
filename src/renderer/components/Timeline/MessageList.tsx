import type { Message, ToolCall } from '../../../shared/types'
import { imageSource } from '../../lib/utils'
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

function timestamp(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function MessageList({ messages }: { messages: Message[] }) {
  const isSending = useUIStore((state) => state.isSending)
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id

  return (
    <div className="message-list">
      {messages.map((message) => {
        const extended = message as TimelineMessage
        const isActiveAssistant = isSending && message.id === lastAssistantId
        if (message.role === 'user') {
          return (
            <article className="message user-message" key={message.id}>
              <div className="user-card">
                <div className="message-meta"><span>You</span><time>{timestamp(message.createdAt)}</time></div>
                {message.content.text && <div className="user-text">{message.content.text}</div>}
                <MessageImages images={message.content.images} />
              </div>
            </article>
          )
        }
        if (message.role === 'assistant') {
          return (
            <article className="message assistant-message" key={message.id}>
              <div className="assistant-meta">
                <span>{message.modelId || 'Assistant'}</span>
                {message.rigId && <span>{message.rigId}</span>}
                <time>{timestamp(message.createdAt)}</time>
              </div>
              {message.thoughtText && (
                <ThoughtBlock
                  text={message.thoughtText}
                  durationMs={extended.thoughtDurationMs}
                  isThinking={isActiveAssistant && !message.content.text}
                />
              )}
              {message.content.text && <Markdown content={message.content.text} />}
              {!message.content.text && !message.thoughtText && (!extended.toolCalls || extended.toolCalls.length === 0) && (
                <div className="assistant-thinking">Thinking...</div>
              )}
              <MessageImages images={message.content.images} />
              {extended.toolCalls && extended.toolCalls.length > 0 && <ToolGroup calls={extended.toolCalls} />}
              {extended.subagents?.map((subagent, index) => <SubagentCard key={`${subagent.targetRig}-${index}`} subagent={subagent} />)}
              {(message.promptTokens != null || message.decodeTps != null) && (
                <div className="message-telemetry">
                  {message.promptTokens != null && <span>{message.promptTokens} prompt tokens</span>}
                  {message.decodeTps != null && <span>{message.decodeTps.toFixed(1)} tok/s</span>}
                </div>
              )}
            </article>
          )
        }
        return (
          <article className="message system-message" key={message.id}>
            <div className="message-meta"><span>{message.role}</span><time>{timestamp(message.createdAt)}</time></div>
            {message.content.text && <div className="system-text">{message.content.text}</div>}
          </article>
        )
      })}
    </div>
  )
}
