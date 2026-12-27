import { useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { ArrowDown, Check, Copy, FileText, FolderSearch, GitBranch, Play, Plug } from 'lucide-react'
import { useDataStore } from '../store/data'
import { useAgentStore } from '../store/agent'
import { useRigsStore } from '../store/rigs'
import { useUIStore } from '../store/ui'
import { cn } from '../lib/utils'
import { copyConversationContent, copyToClipboard } from '../lib/chatExport'
import { ContextMenu } from './ContextMenu'
import type { ContextMenuItem } from './ContextMenu'
import { GualleraLogo } from './GualleraLogo'
import { MessageList } from './Timeline/MessageList'
import type { TimelineMessage } from './Timeline/MessageList'
import { StepStrip } from './Timeline/StepStrip'
import type { StepInfo } from './Timeline/StepStrip'

const STARTER_PROMPTS = [
  {
    icon: FolderSearch,
    label: 'Map repository',
    prompt: 'Summarize the architecture and key files in this workspace.',
  },
  {
    icon: GitBranch,
    label: 'Review git diff',
    prompt: 'Review the current uncommitted git diff (`git_status` and `git_diff`) for bugs and regressions.',
  },
  {
    icon: Play,
    label: 'Run tests & typecheck',
    prompt: 'Run the project typecheck and tests via `run_command` and report any failures.',
  },
  {
    icon: Plug,
    label: 'Query Iris RAG',
    prompt: 'List the available projects in the Iris RAG corpus using MCP (`mcp__iris-rag__iris_projects`) and summarize what is indexed.',
  },
]

export function Timeline() {
  const messages = useDataStore((state) => state.messages)
  const activeConversationId = useDataStore((state) => state.activeConversationId)
  const activeConversation = useDataStore((state) => state.conversations.find((c) => c.id === state.activeConversationId))
  const activeWorkspace = useDataStore((state) => state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId))
  const createConversation = useDataStore((state) => state.createConversation)
  const persistMessage = useDataStore((state) => state.sendMessage)
  const error = useDataStore((state) => state.error)
  const startAgent = useAgentStore((state) => state.start)
  const snapshot = useRigsStore((state) => state.snapshot)
  const setSending = useUIStore((state) => state.setSending)
  const modelId = useUIStore((state) => state.modelId)
  const mcpConnectedCount = useUIStore((state) => state.mcpConnectedCount)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickBottomRef = useRef(true)
  const [showJumpDown, setShowJumpDown] = useState(false)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; selection: string } | null>(null)
  const [copyToast, setCopyToast] = useState<string | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  const showToast = (label: string) => {
    setCopyToast(label)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setCopyToast(null), 1600)
  }

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
  }, [])

  const onTimelineContextMenu = (event: MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea')) return
    const selection = window.getSelection()?.toString() ?? ''
    if (!selection.trim() && messages.length === 0) return
    event.preventDefault()
    setCtxMenu({ x: event.clientX, y: event.clientY, selection })
  }

  const copyChat = async (includeThoughtsAndTools: boolean) => {
    const targetConv = activeConversation ?? { id: activeConversationId ?? 'chat', title: 'Conversation' }
    const res = await copyConversationContent(
      targetConv,
      messages,
      targetConv.id,
      { includeThoughtsAndTools },
    )
    if (res.ok) {
      showToast(includeThoughtsAndTools ? 'Copied full chat with thoughts & tools' : 'Copied entire chat')
    }
  }

  const contextMenuItems: ContextMenuItem[] = ctxMenu ? [
    ...(ctxMenu.selection.trim()
      ? [
          {
            id: 'copy-selection',
            label: 'Copy selection',
            icon: <Copy size={13} strokeWidth={1.75} />,
            onSelect: () => {
              void copyToClipboard(ctxMenu.selection).then((ok) => {
                if (ok) showToast('Copied selection')
              })
            },
          },
          { type: 'separator' as const, id: 'sep-sel' },
        ]
      : []),
    {
      id: 'copy-chat',
      label: 'Copy entire chat',
      icon: <Copy size={13} strokeWidth={1.75} />,
      disabled: messages.length === 0,
      onSelect: () => { void copyChat(false) },
    },
    {
      id: 'copy-chat-full',
      label: 'Copy entire chat (with thoughts & tools)',
      icon: <FileText size={13} strokeWidth={1.75} />,
      disabled: messages.length === 0,
      onSelect: () => { void copyChat(true) },
    },
  ] : []

  const pcRig = snapshot?.rigs.find((r) => r.rigId === (activeConversation?.orchestratorRig || 'rig-basalt-01'))
  const liveModel = (pcRig?.activeModel && !/^(ckpt|default|model)$/i.test(pcRig.activeModel))
    ? pcRig.activeModel
    : modelId

  const handleScroll = () => {
    const element = scrollRef.current
    if (!element) return
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    stickBottomRef.current = distance < 80
    setShowJumpDown(distance > 140)
  }

  const jumpToBottom = () => {
    const element = scrollRef.current
    if (!element) return
    stickBottomRef.current = true
    setShowJumpDown(false)
    element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
  }

  useEffect(() => {
    stickBottomRef.current = true
    setShowJumpDown(false)
  }, [activeConversationId])

  useEffect(() => {
    const element = scrollRef.current
    if (element && stickBottomRef.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [activeConversationId, messages])

  const sendStarter = async (prompt: string) => {
    setSending(true)
    let conversation = activeConversation
    if (!conversation && activeWorkspace) {
      conversation = (await createConversation()) || undefined
    }
    const created = await persistMessage({ text: prompt, images: [] }, {
      modelId: liveModel,
      rigId: conversation?.orchestratorRig || 'rig-basalt-01',
    })
    if (!created) {
      setSending(false)
      return
    }
    const started = await startAgent({
      conversationId: created.conversationId,
      userMessageId: created.id,
    })
    if (!started) setSending(false)
  }

  const latestSteps = [...messages].reverse().find((message) => {
    return (message as TimelineMessage & { steps?: StepInfo[] }).steps?.length
  }) as (TimelineMessage & { steps?: StepInfo[] }) | undefined
  const steps = latestSteps?.steps || []

  return (
    <section
      className="timeline-pane"
      aria-label="Conversation timeline"
      onContextMenu={onTimelineContextMenu}
    >
      {steps.length > 0 && <StepStrip steps={steps} />}
      {copyToast && (
        <div className="copy-toast" role="status" aria-live="polite">
          <Check size={12} strokeWidth={2.2} />
          <span>{copyToast}</span>
        </div>
      )}
      <div className="timeline-scroll" ref={scrollRef} onScroll={handleScroll}>
        <div className="timeline-content">
          {error && <div className="inline-error" role="alert">{error}</div>}
          {messages.length > 0 ? <MessageList messages={messages} /> : (
            <div className="timeline-empty">
              <div className="empty-logo"><GualleraLogo size={42} /></div>
              <h1>{activeWorkspace ? `Working in ${activeWorkspace.name}` : 'Start a conversation'}</h1>
              <div className="empty-meta">
                <span className={cn('status-dot', pcRig?.state === 'running' ? 'status-ok' : 'status-muted')} />
                <span>{liveModel.replace('NemoChonk-Nano-', 'NemoChonk-')}</span>
                <span className="empty-meta-sep">·</span>
                <span>{pcRig?.rigId || 'rig-basalt-01'}</span>
                {mcpConnectedCount > 0 && (
                  <>
                    <span className="empty-meta-sep">·</span>
                    <span>{mcpConnectedCount} MCP</span>
                  </>
                )}
              </div>
              <div className="starter-pills">
                {STARTER_PROMPTS.map(({ icon: Icon, label, prompt }) => (
                  <button
                    key={label}
                    type="button"
                    className="starter-pill"
                    onClick={() => void sendStarter(prompt)}
                  >
                    <Icon size={13} strokeWidth={1.75} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {showJumpDown && (
        <button
          type="button"
          className="jump-bottom-btn"
          onClick={jumpToBottom}
          title="Jump to latest"
          aria-label="Jump to latest message"
        >
          <ArrowDown size={15} strokeWidth={2} />
        </button>
      )}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={contextMenuItems}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </section>
  )
}
