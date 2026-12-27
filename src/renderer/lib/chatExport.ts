import type { Conversation, Message, ToolCall } from '../../shared/types'
import { getApi } from './api'

type ExtendedMessage = Message & {
  toolCalls?: ToolCall[]
}

export interface FormatConversationOptions {
  includeThoughtsAndTools?: boolean
}

export function formatConversationMarkdown(
  title: string,
  messages: Message[],
  options: FormatConversationOptions = {},
): string {
  const includeExtras = Boolean(options.includeThoughtsAndTools)
  const sections: string[] = []
  const heading = title.trim() || 'Conversation'
  sections.push(`# ${heading}`)

  let lastRole: string | null = null
  let lastTurn = -1

  for (const raw of messages) {
    const message = raw as ExtendedMessage
    const text = message.content.text.trim()
    const thought = includeExtras ? (message.thoughtText ?? '').trim() : ''
    const toolCalls = includeExtras ? (message.toolCalls ?? []) : []
    const images = message.content.images ?? []
    const error = message.error?.trim() ?? ''

    if (!text && !thought && toolCalls.length === 0 && images.length === 0 && !error) {
      continue
    }

    const isContinuation = message.role === 'assistant'
      && lastRole === 'assistant'
      && lastTurn === message.turnIndex

    const blocks: string[] = []
    if (!isContinuation) {
      const roleLabel = message.role === 'user'
        ? 'User'
        : message.role === 'assistant'
          ? 'Assistant'
          : 'System'
      blocks.push(`## ${roleLabel}`)
    }

    if (thought) {
      blocks.push(`<details>\n<summary>Thought</summary>\n\n${thought}\n\n</details>`)
    }

    if (toolCalls.length > 0) {
      const toolLines = toolCalls.map((call) => {
        const argPreview = Object.keys(call.args || {}).length > 0
          ? JSON.stringify(call.args)
          : ''
        const status = call.status
        const rawResult = call.result as { content?: unknown } | string | null | undefined
        const resultText = typeof rawResult === 'string'
          ? rawResult.trim()
          : typeof rawResult?.content === 'string'
            ? rawResult.content.trim()
            : rawResult != null
              ? JSON.stringify(rawResult)
              : ''
        const clippedResult = resultText.length > 800
          ? `${resultText.slice(0, 800)}\n... [truncated]`
          : resultText
        return [
          `- **${call.name}**${argPreview ? ` \`${argPreview}\`` : ''} (${status})`,
          ...(clippedResult ? [`  \`\`\`\n  ${clippedResult.replace(/\n/g, '\n  ')}\n  \`\`\``] : []),
        ].join('\n')
      })
      blocks.push(toolLines.join('\n'))
    }

    if (text) {
      blocks.push(text)
    }

    if (images.length > 0) {
      blocks.push(`_[${images.length} image attachment${images.length > 1 ? 's' : ''}]_`)
    }

    if (error) {
      blocks.push(`> **Error:** ${error}`)
    }

    sections.push(blocks.join('\n\n'))
    lastRole = message.role
    lastTurn = message.turnIndex
  }

  return sections.join('\n\n')
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const field = document.createElement('textarea')
    field.value = text
    field.style.position = 'fixed'
    field.style.opacity = '0'
    field.style.pointerEvents = 'none'
    document.body.appendChild(field)
    field.select()
    const ok = document.execCommand('copy')
    field.remove()
    return ok
  } catch {
    return false
  }
}

export async function copyConversationContent(
  conversation: Pick<Conversation, 'id' | 'title'>,
  activeMessages: Message[],
  activeConversationId: string | null,
  options: FormatConversationOptions = {},
): Promise<{ ok: boolean; count: number }> {
  let messages = conversation.id === activeConversationId ? activeMessages : []
  if (conversation.id !== activeConversationId) {
    const api = getApi()
    if (api) {
      try {
        messages = await api.messages.list(conversation.id)
      } catch {
        return { ok: false, count: 0 }
      }
    }
  }
  if (messages.length === 0) return { ok: false, count: 0 }
  const markdown = formatConversationMarkdown(conversation.title, messages, options)
  const ok = await copyToClipboard(markdown)
  return { ok, count: messages.length }
}
