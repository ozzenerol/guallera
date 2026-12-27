import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, ClipboardEvent, DragEvent, KeyboardEvent } from 'react'
import {
  ArrowUp,
  AtSign,
  ChevronDown,
  FileCode2,
  ImagePlus,
  ListPlus,
  ShieldCheck,
  Square,
  X,
  Zap,
} from 'lucide-react'
import type { PermissionMode } from '../../shared/types'
import { getApi } from '../lib/api'
import { useDataStore } from '../store/data'
import { useAgentStore } from '../store/agent'
import { useRigsStore } from '../store/rigs'
import { useUIStore } from '../store/ui'
import type { ImageAttachment } from '../store/ui'
import { clamp, cn, formatTokenCount } from '../lib/utils'

const fallbackModelOptions = [
  'Qwen3.8-FN-NVFP4-DQ6_K',
  'NemoChonk-Nano-95B-A7B-Heretic',
  'Muse-Glimmer-1.5-30B Q8_0',
]

const permissionOptions: Array<{ value: PermissionMode; label: string; description: string }> = [
  { value: 'ask', label: 'Ask', description: 'Confirm file and command changes' },
  { value: 'auto-edit', label: 'Auto-edit', description: 'Edit files, confirm commands' },
  { value: 'full-auto', label: 'Full auto', description: 'Approve workspace tools' },
]

const builtinCommands = [
  { command: '/btw', label: 'Side question', description: 'Quick ephemeral answer without touching chat history', content: '' },
  { command: '/agent', label: 'Delegate to subagent', description: 'Spawn a worker subagent for a focused task', content: '' },
  { command: '/plan', label: 'Plan first', description: 'Produce a step-by-step plan before editing', content: '' },
  { command: '/review', label: 'Review changes', description: 'Inspect git diff for bugs and regressions', content: '' },
  { command: '/compact', label: 'Compact conversation', description: 'Summarize older turns into a handoff', content: '' },
  { command: '/mcp', label: 'MCP Servers', description: 'Inspect or reload iris-rag & searxng MCP', content: '' },
  { command: '/new', label: 'New conversation', description: 'Start a fresh local chat', content: '' },
  { command: '/clear', label: 'Clear chat', description: 'Start a fresh conversation', content: '' },
  { command: '/rigs', label: 'Open Rigs', description: 'Manage local and Mac model servers', content: '' },
  { command: '/settings', label: 'Settings', description: 'Open Guallera settings (Ctrl+,)', content: '' },
  { command: '/help', label: 'Help', description: 'Show available commands', content: '' },
]

interface MentionMatch {
  start: number
  end: number
  query: string
}

function detectMention(value: string, cursor: number): MentionMatch | null {
  const before = value.slice(0, cursor)
  const atIndex = before.lastIndexOf('@')
  if (atIndex === -1) return null
  if (atIndex > 0 && !/\s/.test(before[atIndex - 1]!)) return null
  const query = before.slice(atIndex + 1)
  if (/\s/.test(query)) return null
  return { start: atIndex, end: cursor, query }
}

function splitFileParts(filePath: string): { base: string; dir: string } {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  if (idx === -1) return { base: normalized, dir: '' }
  return { base: normalized.slice(idx + 1), dir: normalized.slice(0, idx) }
}

function attachmentId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function readImage(file: File): Promise<ImageAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ id: attachmentId(), name: file.name, dataUrl: String(reader.result) })
    reader.onerror = () => reject(reader.error || new Error('Unable to read image'))
    reader.readAsDataURL(file)
  })
}

function ContextRing({ ratio, used, limit, toneClass }: {
  ratio: number
  used: number
  limit: number
  toneClass: string
}) {
  const radius = 6
  const circumference = 2 * Math.PI * radius
  const visualRatio = used > 0 ? Math.max(ratio, 0.04) : 0
  const dashOffset = circumference * (1 - visualRatio)
  const pct = Math.round(ratio * 100)

  return (
    <div
      className={cn('context-ring-pill', toneClass)}
      title={`Context: ${formatTokenCount(used)} / ${formatTokenCount(limit)} tokens (${pct}%)`}
    >
      <svg className="context-ring-svg" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <circle className="context-ring-track" cx="8" cy="8" r={radius} strokeWidth="1.75" fill="none" />
        <circle
          className="context-ring-fill"
          cx="8"
          cy="8"
          r={radius}
          strokeWidth="1.75"
          fill="none"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
        />
      </svg>
      <span>{used > 0 ? formatTokenCount(used) : '0'}</span>
    </div>
  )
}

export function Composer() {
  const [text, setText] = useState('')
  const [slashOpen, setSlashOpen] = useState(false)
  const [slashIndex, setSlashIndex] = useState(0)
  const [mentionMatch, setMentionMatch] = useState<MentionMatch | null>(null)
  const [mentionResults, setMentionResults] = useState<string[]>([])
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionLoading, setMentionLoading] = useState(false)
  const [customCommands, setCustomCommands] = useState<Array<{ command: string; label: string; description: string; content: string }>>([])
  const [modelOpen, setModelOpen] = useState(false)
  const [permissionOpen, setPermissionOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [historyIndex, setHistoryIndex] = useState(-1)
  const draftRef = useRef('')
  const composerRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const activeConversation = useDataStore((state) => state.conversations.find((conversation) => conversation.id === state.activeConversationId))
  const messages = useDataStore((state) => state.messages)
  const activeWorkspaceId = useDataStore((state) => state.activeWorkspaceId)
  const createConversation = useDataStore((state) => state.createConversation)
  const updateSettings = useDataStore((state) => state.updateSettings)
  const selectConversation = useDataStore((state) => state.selectConversation)
  const persistMessage = useDataStore((state) => state.sendMessage)

  const modelId = useUIStore((state) => state.modelId)
  const setModelId = useUIStore((state) => state.setModelId)
  const fallbackPermissionMode = useUIStore((state) => state.permissionMode)
  const permissionMode = activeConversation?.permissionMode || fallbackPermissionMode
  const setPermissionMode = useUIStore((state) => state.setPermissionMode)
  const contextTokens = useUIStore((state) => state.contextTokens)
  const contextLimit = useUIStore((state) => state.contextLimit)
  const setContextTokens = useUIStore((state) => state.setContextTokens)
  const attachments = useUIStore((state) => state.attachments)
  const addAttachments = useUIStore((state) => state.addAttachments)
  const setAttachments = useUIStore((state) => state.setAttachments)
  const removeAttachment = useUIStore((state) => state.removeAttachment)
  const isSending = useUIStore((state) => state.isSending)
  const setSending = useUIStore((state) => state.setSending)
  const openInspector = useUIStore((state) => state.openInspector)
  const openSettings = useUIStore((state) => state.openSettings)
  const composerDraftOverride = useUIStore((state) => state.composerDraftOverride)

  const startAgent = useAgentStore((state) => state.start)
  const stopAgent = useAgentStore((state) => state.stop)
  const askBtw = useAgentStore((state) => state.askBtw)
  const enqueueMessage = useAgentStore((state) => state.enqueueMessage)
  const steerNow = useAgentStore((state) => state.steerNow)
  const sendNowQueued = useAgentStore((state) => state.sendNowQueued)
  const queuedMessages = useAgentStore((state) => state.queuedMessages)
  const rigSnapshot = useRigsStore((state) => state.snapshot)

  const queuedForActive = activeConversation
    ? queuedMessages.filter((item) => item.conversationId === activeConversation.id)
    : []

  const isGenericModel = (name: string | null | undefined): boolean => !name || /^(ckpt|default|model|local)$/i.test(name.trim())
  const liveModels = Array.from(new Set([
    ...(rigSnapshot?.rigs ?? []).map((rig) => rig.activeModel).filter((value): value is string => !isGenericModel(value)),
    ...fallbackModelOptions,
  ]))
  const activeRigObj = rigSnapshot?.rigs.find((rig) => rig.rigId === (activeConversation?.orchestratorRig || 'rig-basalt-01'))
  const activePcModel = activeRigObj?.activeModel
  const displayedModel = !isGenericModel(activePcModel) ? activePcModel! : modelId
  const rigOnline = activeRigObj?.state === 'running'

  const mentionOpen = Boolean(mentionMatch && activeWorkspaceId && !slashOpen)

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`
  }, [text])

  useEffect(() => {
    if (!composerDraftOverride) return
    setText(composerDraftOverride.text)
    setHistoryIndex(-1)
    setMentionMatch(null)
    textareaRef.current?.focus()
  }, [composerDraftOverride])

  useEffect(() => {
    setSlashOpen(false)
    setMentionMatch(null)
    setModelOpen(false)
    setPermissionOpen(false)
  }, [activeConversation?.id])

  useEffect(() => {
    if (!slashOpen && !mentionOpen && !modelOpen && !permissionOpen) return
    const onOutside = (event: Event) => {
      if (composerRef.current && !composerRef.current.contains(event.target as Node)) {
        setSlashOpen(false)
        setMentionMatch(null)
        setModelOpen(false)
        setPermissionOpen(false)
      }
    }
    window.addEventListener('pointerdown', onOutside)
    window.addEventListener('click', onOutside)
    return () => {
      window.removeEventListener('pointerdown', onOutside)
      window.removeEventListener('click', onOutside)
    }
  }, [slashOpen, mentionOpen, modelOpen, permissionOpen])

  useEffect(() => {
    void getApi()?.agent.listCommands().then((items) => {
      if (!items) return
      setCustomCommands(items.map((item) => ({
        command: item.command,
        label: item.name,
        description: item.description,
        content: item.content,
      })))
    }).catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!mentionOpen || !activeWorkspaceId || !mentionMatch) {
      setMentionResults([])
      setMentionLoading(false)
      return
    }
    const api = getApi()
    if (!api?.files?.search) {
      setMentionResults([])
      return
    }
    let cancelled = false
    setMentionLoading(true)
    const timer = window.setTimeout(() => {
      void api.files.search(activeWorkspaceId, mentionMatch.query, 12)
        .then((files) => {
          if (cancelled) return
          setMentionResults(files)
          setMentionIndex(0)
        })
        .catch(() => {
          if (!cancelled) setMentionResults([])
        })
        .finally(() => {
          if (!cancelled) setMentionLoading(false)
        })
    }, 45)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [mentionOpen, activeWorkspaceId, mentionMatch?.query])

  const allCommands = [...builtinCommands, ...customCommands]
  const filteredCommands = allCommands.filter((item) => item.command.includes(text.slice(1).toLowerCase()))
  const estimatedContext = Math.min(contextLimit, contextTokens + Math.ceil(text.length / 4))
  const contextRatio = clamp(estimatedContext / contextLimit, 0, 1)
  const contextClass = contextRatio > 0.9 ? 'is-high' : contextRatio > 0.75 ? 'is-warm' : ''

  const userHistory = messages
    .filter((message) => message.role === 'user' && message.content.text.trim().length > 0)
    .map((message) => message.content.text)

  const syncPopovers = (value: string, cursor: number) => {
    const isSlash = value.startsWith('/') && !value.includes(' ') && !value.includes('\n')
    setSlashOpen(isSlash)
    if (isSlash) {
      setSlashIndex(0)
      setMentionMatch(null)
    } else {
      const nextMention = detectMention(value, cursor)
      setMentionMatch(nextMention)
      if (nextMention) setMentionIndex(0)
    }
    setModelOpen(false)
    setPermissionOpen(false)
  }

  const updateText = (value: string, cursor?: number) => {
    setText(value)
    setHistoryIndex(-1)
    syncPopovers(value, cursor ?? value.length)
  }

  const chooseMention = (filePath: string) => {
    if (!mentionMatch) return
    const inserted = `@${filePath} `
    const next = `${text.slice(0, mentionMatch.start)}${inserted}${text.slice(mentionMatch.end)}`
    const nextCursor = mentionMatch.start + inserted.length
    setText(next)
    setMentionMatch(null)
    setMentionResults([])
    window.requestAnimationFrame(() => {
      const textarea = textareaRef.current
      if (!textarea) return
      textarea.focus()
      textarea.setSelectionRange(nextCursor, nextCursor)
    })
  }

  const triggerMentionPicker = () => {
    const textarea = textareaRef.current
    const cursor = textarea?.selectionStart ?? text.length
    const needsSpace = cursor > 0 && !/\s/.test(text[cursor - 1]!)
    const insert = needsSpace ? ' @' : '@'
    const next = `${text.slice(0, cursor)}${insert}${text.slice(cursor)}`
    const nextCursor = cursor + insert.length
    updateText(next, nextCursor)
    window.requestAnimationFrame(() => {
      if (!textarea) return
      textarea.focus()
      textarea.setSelectionRange(nextCursor, nextCursor)
    })
  }

  const runCompact = async () => {
    if (!activeConversation) return
    setSending(true)
    setText('')
    try {
      await getApi()?.agent.compact(activeConversation.id)
      await selectConversation(activeConversation.id)
    } finally {
      setSending(false)
    }
  }

  const chooseCommand = (command: string) => {
    setSlashOpen(false)
    if (command === '/new' || command === '/clear') {
      setText('')
      void createConversation()
      return
    }
    if (command === '/compact') {
      void runCompact()
      return
    }
    if (command === '/rigs') {
      setText('')
      openInspector('rigs')
      return
    }
    if (command === '/mcp') {
      setText('')
      openSettings('mcp')
      return
    }
    if (command === '/settings') {
      setText('')
      openSettings('general')
      return
    }
    if (command === '/review') {
      setText('Review the current uncommitted git diff (`git_status` and `git_diff`) for bugs, edge cases, type issues, and regressions.')
      textareaRef.current?.focus()
      return
    }
    if (command === '/help') {
      setText(allCommands.map((item) => `${item.command} — ${item.description}`).join('\n'))
      textareaRef.current?.focus()
      return
    }
    const custom = customCommands.find((item) => item.command === command)
    if (custom) {
      setText(custom.content)
      textareaRef.current?.focus()
      return
    }
    setText(`${command} `)
    textareaRef.current?.focus()
  }

  const addFiles = async (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/'))
    if (images.length === 0) return
    try {
      const next = await Promise.all(images.map(readImage))
      addAttachments(next)
    } catch {
      // Keep the composer usable when a pasted image cannot be decoded.
    }
  }

  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files)
    if (files.length > 0) {
      event.preventDefault()
      void addFiles(files)
    }
  }

  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    void addFiles(Array.from(event.dataTransfer.files))
  }

  const choosePermission = (mode: PermissionMode) => {
    setPermissionMode(mode)
    setPermissionOpen(false)
    if (activeConversation) void updateSettings(activeConversation.id, { permissionMode: mode })
  }

  const expandPromptShortcut = (rawText: string): string => {
    if (rawText.startsWith('/agent ')) {
      const task = rawText.slice(7).trim()
      return `Delegate this task to a worker subagent using \`spawn_subagent\` and report back with the result:\n\n${task}`
    }
    if (rawText.startsWith('/plan ')) {
      const goal = rawText.slice(6).trim()
      return `Create a concise step-by-step plan using \`update_plan\` before making any edits:\n\n${goal}`
    }
    if (rawText === '/review') {
      return 'Review the current uncommitted git diff (`git_status` and `git_diff`) for bugs, edge cases, type issues, and regressions.'
    }
    return rawText
  }

  const clearDraft = () => {
    setSlashOpen(false)
    setMentionMatch(null)
    setModelOpen(false)
    setPermissionOpen(false)
    setText('')
    setHistoryIndex(-1)
    draftRef.current = ''
    setAttachments([])
  }

  const handleBtwIfMatched = (rawText: string): boolean => {
    const btwMatch = /^\/btw(?:\s+([\s\S]+))?$/i.exec(rawText)
    if (!btwMatch) return false
    const question = (btwMatch[1] ?? '').trim()
    if (!question) {
      setText('/btw ')
      textareaRef.current?.focus()
      return true
    }
    clearDraft()
    void askBtw(question)
    return true
  }

  const queueCurrentDraft = () => {
    const rawText = text.trim()
    if (handleBtwIfMatched(rawText)) return
    if (!rawText && attachments.length === 0) return
    if (!activeConversation) return
    const contentText = expandPromptShortcut(rawText)
    const imageDataUrls = attachments.map((attachment) => attachment.dataUrl)
    enqueueMessage(activeConversation.id, contentText, imageDataUrls)
    clearDraft()
  }

  const sendNowAction = async () => {
    const rawText = text.trim()
    if (handleBtwIfMatched(rawText)) return
    if (!rawText && attachments.length === 0) {
      if (isSending && queuedForActive.length > 0) {
        await sendNowQueued(queuedForActive[0]!.id, {
          modelId: displayedModel,
          rigId: activeConversation?.orchestratorRig || 'rig-basalt-01',
        })
      }
      return
    }
    if (!isSending) {
      await send()
      return
    }
    const contentText = expandPromptShortcut(rawText)
    const imageDataUrls = attachments.map((attachment) => attachment.dataUrl)
    clearDraft()
    await steerNow(contentText, imageDataUrls, {
      modelId: displayedModel,
      rigId: activeConversation?.orchestratorRig || 'rig-basalt-01',
    })
  }

  const send = async () => {
    const rawText = text.trim()
    if (handleBtwIfMatched(rawText)) return
    if (isSending) {
      if (rawText || attachments.length > 0) {
        queueCurrentDraft()
        return
      }
      await stopAgent()
      setSending(false)
      return
    }
    if (!rawText && attachments.length === 0) return
    if (rawText === '/compact') {
      await runCompact()
      return
    }
    if (rawText === '/new' || rawText === '/clear') {
      setText('')
      await createConversation()
      return
    }
    if (rawText === '/rigs') {
      setText('')
      openInspector('rigs')
      return
    }
    if (rawText === '/mcp') {
      setText('')
      openSettings('mcp')
      return
    }
    if (rawText === '/settings') {
      setText('')
      openSettings('general')
      return
    }
    const contentText = expandPromptShortcut(rawText)
    setSending(true)
    setSlashOpen(false)
    setMentionMatch(null)
    setModelOpen(false)
    setPermissionOpen(false)
    let conversation = activeConversation
    if (!conversation && activeWorkspaceId) {
      conversation = await createConversation() || undefined
      if (conversation && permissionMode !== 'full-auto') {
        await updateSettings(conversation.id, { permissionMode })
      }
    }
    const created = await persistMessage({
      text: contentText,
      images: attachments.map((attachment) => attachment.dataUrl),
    }, {
      modelId: displayedModel,
      rigId: conversation?.orchestratorRig || 'rig-basalt-01',
    })
    if (!created) {
      setSending(false)
      return
    }
    setText('')
    setHistoryIndex(-1)
    draftRef.current = ''
    setAttachments([])
    setContextTokens(estimatedContext)
    const started = await startAgent({
      conversationId: created.conversationId,
      userMessageId: created.id,
    })
    if (!started) setSending(false)
  }

  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return

    if (mentionOpen && mentionResults.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setMentionIndex((idx) => (idx + 1) % mentionResults.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setMentionIndex((idx) => (idx - 1 + mentionResults.length) % mentionResults.length)
        return
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault()
        const target = mentionResults[mentionIndex] ?? mentionResults[0]
        if (target) chooseMention(target)
        return
      }
    }

    if (slashOpen && filteredCommands.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setSlashIndex((idx) => (idx + 1) % filteredCommands.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setSlashIndex((idx) => (idx - 1 + filteredCommands.length) % filteredCommands.length)
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        const target = filteredCommands[slashIndex] ?? filteredCommands[0]
        if (target) chooseCommand(target.command)
        return
      }
    }

    if (!slashOpen && !mentionOpen && userHistory.length > 0) {
      const textarea = textareaRef.current
      const selStart = textarea?.selectionStart ?? 0
      const selEnd = textarea?.selectionEnd ?? 0
      const onFirstLine = !text.slice(0, selStart).includes('\n')
      const onLastLine = !text.slice(selEnd).includes('\n')
      if (event.key === 'ArrowUp' && onFirstLine && selStart === selEnd) {
        event.preventDefault()
        if (historyIndex === -1) {
          draftRef.current = text
          const nextIdx = userHistory.length - 1
          setHistoryIndex(nextIdx)
          setText(userHistory[nextIdx]!)
        } else if (historyIndex > 0) {
          const nextIdx = historyIndex - 1
          setHistoryIndex(nextIdx)
          setText(userHistory[nextIdx]!)
        }
        return
      }
      if (event.key === 'ArrowDown' && historyIndex >= 0 && onLastLine && selStart === selEnd) {
        event.preventDefault()
        if (historyIndex < userHistory.length - 1) {
          const nextIdx = historyIndex + 1
          setHistoryIndex(nextIdx)
          setText(userHistory[nextIdx]!)
        } else {
          setHistoryIndex(-1)
          setText(draftRef.current)
        }
        return
      }
    }

    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      if (slashOpen && filteredCommands.length > 0) {
        const target = filteredCommands[slashIndex] ?? filteredCommands[0]
        if (target) chooseCommand(target.command)
      } else {
        void sendNowAction()
      }
      return
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (slashOpen && filteredCommands.length > 0) {
        const target = filteredCommands[slashIndex] ?? filteredCommands[0]
        if (target) chooseCommand(target.command)
      } else if (isSending) {
        queueCurrentDraft()
      } else {
        void send()
      }
    }

    if (event.key === 'Escape') {
      setSlashOpen(false)
      setMentionMatch(null)
      setModelOpen(false)
      setPermissionOpen(false)
    }
  }

  const fileChanged = (event: ChangeEvent<HTMLInputElement>) => {
    void addFiles(Array.from(event.target.files || []))
    event.target.value = ''
  }

  return (
    <div
      className={cn('composer-dock', dragging && 'is-dragging')}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
    >
      <div className="composer" ref={composerRef}>
        {attachments.length > 0 && (
          <div className="attachment-strip">
            {attachments.map((attachment) => (
              <div className="attachment-thumb" key={attachment.id}>
                <img src={attachment.dataUrl} alt={attachment.name} />
                <span>{attachment.name}</span>
                <button type="button" onClick={() => removeAttachment(attachment.id)} aria-label={`Remove ${attachment.name}`}><X size={12} /></button>
              </div>
            ))}
          </div>
        )}
        <div className="composer-input-wrap">
          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            onChange={(event) => updateText(event.target.value, event.target.selectionStart)}
            onClick={(event) => syncPopovers(text, event.currentTarget.selectionStart)}
            onKeyDown={keyDown}
            onPaste={paste}
            placeholder={
              isSending
                ? 'Type to queue (Enter) or send now (Ctrl+Enter)... (/btw side question)'
                : 'Ask anything... (/btw side question, @ files, / commands)'
            }
            aria-label="Message"
          />

          {mentionOpen && (
            <div className="mention-popover" role="listbox" aria-label="Workspace files">
              <div className="popover-label">
                Files{mentionMatch?.query ? ` · ${mentionMatch.query}` : ''}
              </div>
              {mentionResults.map((filePath, idx) => {
                const { base, dir } = splitFileParts(filePath)
                return (
                  <button
                    type="button"
                    key={filePath}
                    className={idx === mentionIndex ? 'is-active' : ''}
                    onMouseEnter={() => setMentionIndex(idx)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => chooseMention(filePath)}
                  >
                    <FileCode2 size={13} strokeWidth={1.75} className="mention-file-icon" />
                    <span className="mention-file-base">{base}</span>
                    {dir && <span className="mention-file-dir">{dir}</span>}
                  </button>
                )
              })}
              {!mentionLoading && mentionResults.length === 0 && (
                <div className="popover-empty">No matching files</div>
              )}
              {mentionLoading && mentionResults.length === 0 && (
                <div className="popover-empty">Searching workspace...</div>
              )}
            </div>
          )}

          {slashOpen && (
            <div className="slash-popover" role="listbox" aria-label="Slash commands">
              <div className="popover-label">Commands</div>
              {filteredCommands.map((item, idx) => (
                <button
                  type="button"
                  key={item.command}
                  className={idx === slashIndex ? 'is-active' : ''}
                  onMouseEnter={() => setSlashIndex(idx)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseCommand(item.command)}
                >
                  <span className="slash-command">{item.command}</span>
                  <span><strong>{item.label}</strong><small>{item.description}</small></span>
                </button>
              ))}
              {filteredCommands.length === 0 && <div className="popover-empty">No matching command</div>}
            </div>
          )}
        </div>

        <div className="composer-utilities">
          <div className="composer-utilities-left">
            <button
              type="button"
              className="attach-button"
              title="Attach image (or paste / drop)"
              aria-label="Attach image"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={14} strokeWidth={1.75} />
            </button>
            <input ref={fileInputRef} className="attach-input" type="file" accept="image/*" multiple onChange={fileChanged} />

            {activeWorkspaceId && (
              <button
                type="button"
                className="attach-button"
                title="Mention workspace file (@)"
                aria-label="Mention file"
                onClick={triggerMentionPicker}
              >
                <AtSign size={14} strokeWidth={1.75} />
              </button>
            )}

            <div className="utility-popover-wrap">
              <button type="button" className="utility-pill permission-pill" onClick={() => {
                setPermissionOpen((open) => !open)
                setModelOpen(false)
              }} aria-expanded={permissionOpen}>
                <ShieldCheck size={13} strokeWidth={1.75} />
                <span>{permissionOptions.find((option) => option.value === permissionMode)?.label || 'Full auto'}</span>
                <ChevronDown size={11} />
              </button>
              {permissionOpen && (
                <div className="utility-popover permission-popover">
                  <div className="popover-label">Permission mode</div>
                  {permissionOptions.map((option) => (
                    <button type="button" key={option.value} className={permissionMode === option.value ? 'is-active' : ''} onClick={() => choosePermission(option.value)}>
                      <span><strong>{option.label}</strong><small>{option.description}</small></span>
                      {permissionMode === option.value && <span className="selected-dot" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="utility-popover-wrap">
              <button type="button" className="utility-pill model-pill" onClick={() => {
                setModelOpen((open) => !open)
                setPermissionOpen(false)
              }} aria-expanded={modelOpen}>
                <span className={cn('status-dot', rigOnline ? 'status-ok' : 'status-muted')} />
                <span className="utility-value">{displayedModel.replace('NemoChonk-Nano-', 'NemoChonk-').replace('-MXFP8', '').replace('-MXFP4', '')}</span>
                <ChevronDown size={11} />
              </button>
              {modelOpen && (
                <div className="utility-popover model-popover">
                  <div className="popover-label">Model</div>
                  {liveModels.map((option) => (
                    <button type="button" key={option} className={displayedModel === option ? 'is-active' : ''} onClick={() => {
                      setModelId(option)
                      setModelOpen(false)
                    }}>
                      <span>{option}</span>
                      {displayedModel === option && <span className="selected-dot" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="composer-utilities-right">
            <ContextRing
              ratio={contextRatio}
              used={estimatedContext}
              limit={contextLimit}
              toneClass={contextClass}
            />
            {(() => {
              const hasDraft = Boolean(text.trim() || attachments.length > 0)
              const isBtwDraft = /^\/btw\s+\S/i.test(text.trim())
              if (isSending) {
                return (
                  <div className="composer-busy-actions">
                    {isBtwDraft ? (
                      <button
                        type="button"
                        className="send-button is-btw"
                        title="Ask ephemeral side question (/btw)"
                        aria-label="Ask side question"
                        onClick={() => void send()}
                      >
                        <ArrowUp size={15} strokeWidth={2.35} />
                      </button>
                    ) : hasDraft ? (
                      <>
                        <button
                          type="button"
                          className="composer-queue-btn"
                          title="Queue follow-up message (Enter)"
                          onClick={queueCurrentDraft}
                        >
                          <ListPlus size={12} strokeWidth={1.85} />
                          <span>Queue</span>
                        </button>
                        <button
                          type="button"
                          className="composer-send-now"
                          title="Interrupt and send now (Ctrl+Enter)"
                          onClick={() => void sendNowAction()}
                        >
                          <Zap size={12} strokeWidth={2} />
                          <span>Send now</span>
                        </button>
                      </>
                    ) : queuedForActive.length > 0 ? (
                      <button
                        type="button"
                        className="composer-send-now"
                        title="Send top queued message now (Ctrl+Enter)"
                        onClick={() => void sendNowAction()}
                      >
                        <Zap size={12} strokeWidth={2} />
                        <span>Send now</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="send-button is-stop"
                      title="Stop generation"
                      aria-label="Stop generation"
                      onClick={() => {
                        void stopAgent()
                        setSending(false)
                      }}
                    >
                      <Square size={10} fill="currentColor" />
                    </button>
                  </div>
                )
              }
              return (
                <button
                  type="button"
                  className={cn('send-button', isBtwDraft && 'is-btw')}
                  title={isBtwDraft ? 'Ask ephemeral side question (/btw)' : 'Send message (Enter)'}
                  aria-label={isBtwDraft ? 'Ask side question' : 'Send message'}
                  disabled={!hasDraft}
                  onClick={() => void send()}
                >
                  <ArrowUp size={15} strokeWidth={2.35} />
                </button>
              )
            })()}
          </div>
        </div>
      </div>
    </div>
  )
}
