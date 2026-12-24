import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, ClipboardEvent, DragEvent, KeyboardEvent } from 'react'
import {
  ChevronDown,
  ImagePlus,
  Plus,
  Send,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react'
import type { PermissionMode } from '../../shared/types'
import { getApi } from '../lib/api'
import { useDataStore } from '../store/data'
import { useAgentStore } from '../store/agent'
import { useUIStore } from '../store/ui'
import type { ImageAttachment } from '../store/ui'
import { clamp, cn, formatTokenCount } from '../lib/utils'

const modelOptions = [
  'NemoChonk-Nano-95B-A7B-Heretic',
  'Muse-Glimmer-1.5-30B Q8_0',
]

const permissionOptions: Array<{ value: PermissionMode; label: string; description: string }> = [
  { value: 'ask', label: 'Ask', description: 'Confirm file and command changes' },
  { value: 'auto-edit', label: 'Auto-edit', description: 'Edit files, confirm commands' },
  { value: 'full-auto', label: 'Full auto', description: 'Approve workspace tools' },
]

const builtinCommands = [
  { command: '/compact', label: 'Compact conversation', description: 'Summarize older turns into a handoff', content: '' },
  { command: '/new', label: 'New conversation', description: 'Start a fresh local chat', content: '' },
  { command: '/help', label: 'Help', description: 'Show available commands', content: '' },
]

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

export function Composer() {
  const [text, setText] = useState('')
  const [slashOpen, setSlashOpen] = useState(false)
  const [customCommands, setCustomCommands] = useState<Array<{ command: string; label: string; description: string; content: string }>>([])
  const [modelOpen, setModelOpen] = useState(false)
  const [permissionOpen, setPermissionOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const activeConversation = useDataStore((state) => state.conversations.find((conversation) => conversation.id === state.activeConversationId))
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
  const startAgent = useAgentStore((state) => state.start)
  const stopAgent = useAgentStore((state) => state.stop)

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`
  }, [text])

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

  const allCommands = [...builtinCommands, ...customCommands]
  const filteredCommands = allCommands.filter((item) => item.command.includes(text.slice(1).toLowerCase()))
  const estimatedContext = Math.min(contextLimit, contextTokens + Math.ceil(text.length / 4))
  const contextRatio = clamp(estimatedContext / contextLimit, 0, 1)
  const contextClass = contextRatio > 0.9 ? 'is-high' : contextRatio > 0.75 ? 'is-warm' : ''

  const updateText = (value: string) => {
    setText(value)
    setSlashOpen(value.startsWith('/'))
    setModelOpen(false)
    setPermissionOpen(false)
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
    if (command === '/new') {
      setText('')
      void createConversation()
      return
    }
    if (command === '/compact') {
      void runCompact()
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

  const send = async () => {
    if (isSending) {
      await stopAgent()
      setSending(false)
      return
    }
    const contentText = text.trim()
    if (!contentText && attachments.length === 0) return
    if (contentText === '/compact') {
      await runCompact()
      return
    }
    if (contentText === '/new') {
      setText('')
      await createConversation()
      return
    }
    setSending(true)
    setSlashOpen(false)
    setModelOpen(false)
    setPermissionOpen(false)
    let conversation = activeConversation
    if (!conversation && activeWorkspaceId) {
      conversation = await createConversation() || undefined
      if (conversation && permissionMode !== 'ask') {
        await updateSettings(conversation.id, { permissionMode })
      }
    }
    const created = await persistMessage({
      text: contentText,
      images: attachments.map((attachment) => attachment.dataUrl),
    }, {
      modelId,
      rigId: conversation?.orchestratorRig || 'rig-basalt-01',
    })
    if (!created) {
      setSending(false)
      return
    }
    setText('')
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
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (slashOpen && filteredCommands[0]) chooseCommand(filteredCommands[0].command)
      else void send()
    }
    if (event.key === 'Escape') {
      setSlashOpen(false)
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
      <div className="composer">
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
            onChange={(event) => updateText(event.target.value)}
            onKeyDown={keyDown}
            onPaste={paste}
            placeholder="Message Guallera..."
            aria-label="Message"
          />
          {slashOpen && (
            <div className="slash-popover" role="listbox" aria-label="Slash commands">
              <div className="popover-label">Commands</div>
              {filteredCommands.map((item) => (
                <button type="button" key={item.command} onMouseDown={(event) => event.preventDefault()} onClick={() => chooseCommand(item.command)}>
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
            <div className="utility-popover-wrap">
              <button type="button" className="utility-pill model-pill" onClick={() => {
                setModelOpen((open) => !open)
                setPermissionOpen(false)
              }} aria-expanded={modelOpen}>
                <span className="utility-kicker">Orchestrator</span>
                <span className="utility-value">{modelId.replace('NemoChonk-Nano-', 'NemoChonk-')}</span>
                <ChevronDown size={12} />
              </button>
              {modelOpen && (
                <div className="utility-popover model-popover">
                  <div className="popover-label">Orchestrator model</div>
                  {modelOptions.map((option) => (
                    <button type="button" key={option} className={modelId === option ? 'is-active' : ''} onClick={() => {
                      setModelId(option)
                      setModelOpen(false)
                    }}>{option}{modelId === option && <span className="selected-dot" />}</button>
                  ))}
                </div>
              )}
            </div>
            <div className="utility-popover-wrap">
              <button type="button" className="utility-pill permission-pill" onClick={() => {
                setPermissionOpen((open) => !open)
                setModelOpen(false)
              }} aria-expanded={permissionOpen}>
                <ShieldCheck size={13} strokeWidth={1.75} />
                <span>{permissionOptions.find((option) => option.value === permissionMode)?.label || 'Ask'}</span>
                <ChevronDown size={12} />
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
            <button type="button" className="attach-button" title="Attach image" aria-label="Attach image" onClick={() => fileInputRef.current?.click()}>
              <ImagePlus size={15} strokeWidth={1.75} />
              <span>Attach</span>
            </button>
            <input ref={fileInputRef} className="attach-input" type="file" accept="image/*" multiple onChange={fileChanged} />
          </div>
          <div className="composer-utilities-right">
            <div className={cn('context-pill', contextClass)} title="Estimated context usage">
              <span>{formatTokenCount(estimatedContext)} / {formatTokenCount(contextLimit)}</span>
              <span className="context-track"><span style={{ width: `${contextRatio * 100}%` }} /></span>
            </div>
            <button
              type="button"
              className={cn('send-button', isSending && 'is-stop')}
              title={isSending ? 'Stop generation' : 'Send message'}
              aria-label={isSending ? 'Stop generation' : 'Send message'}
              disabled={!isSending && !text.trim() && attachments.length === 0}
              onClick={() => void send()}
            >
              {isSending ? <Square size={12} fill="currentColor" /> : <Send size={15} strokeWidth={1.75} />}
            </button>
          </div>
        </div>
      </div>
      <div className="composer-hint"><Plus size={11} />Enter to send <span>·</span> Shift+Enter for a new line <span>·</span> Ctrl+V to paste</div>
    </div>
  )
}
