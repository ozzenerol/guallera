import { create } from 'zustand'
import type {
  AgentEvent,
  AgentStartInput,
  AgentStartResult,
  ApprovalDecision,
  Message,
  SnapshotChange,
  ToolCall,
} from '../../shared/types'
import { errorMessage, getApi } from '../lib/api'
import { useDataStore } from './data'
import { useUIStore } from './ui'

export interface BtwState {
  id: string
  conversationId: string
  question: string
  content: string
  thoughtText: string
  thoughtDurationMs?: number
  modelId: string | null
  rigId: string | null
  decodeTps: number | null
  status: 'streaming' | 'done' | 'stopped' | 'error'
  error: string | null
}

export interface QueuedMessage {
  id: string
  conversationId: string
  text: string
  images: string[]
  createdAt: number
}

interface AgentState {
  initialized: boolean
  runningConversationId: string | null
  changes: SnapshotChange[]
  btw: BtwState | null
  queuedMessages: QueuedMessage[]
  initialize: () => void
  start: (input: AgentStartInput) => Promise<AgentStartResult | null>
  stop: () => Promise<void>
  enqueueMessage: (conversationId: string, text: string, images?: string[]) => void
  removeQueued: (id: string) => void
  steerNow: (text: string, images?: string[], options?: { modelId?: string | null; rigId?: string | null }) => Promise<void>
  sendNowQueued: (id: string, options?: { modelId?: string | null; rigId?: string | null }) => Promise<void>
  askBtw: (question: string) => Promise<void>
  stopBtw: () => Promise<void>
  dismissBtw: () => void
  respondApproval: (approvalId: string, decision: ApprovalDecision, note?: string) => Promise<void>
  loadChanges: (conversationId?: string | null) => Promise<void>
  revertFile: (conversationId: string, snapshotId: string) => Promise<void>
  revertTurn: (conversationId: string, turnIndex: number) => Promise<void>
}

let unsubscribe: (() => void) | null = null
const pendingDeltas = new Map<string, { thought: string; content: string; elapsedMs?: number }>()
let deltaFrame: number | null = null

function flushPendingDeltas(): void {
  deltaFrame = null
  if (pendingDeltas.size === 0) return
  const batch = new Map(pendingDeltas)
  pendingDeltas.clear()
  useDataStore.setState((state) => ({
    messages: state.messages.map((message) => {
      const entry = batch.get(message.id)
      if (!entry) return message
      return {
        ...message,
        ...(entry.thought ? { thoughtText: `${message.thoughtText ?? ''}${entry.thought}` } : {}),
        ...(entry.elapsedMs != null ? { thoughtDurationMs: entry.elapsedMs } : {}),
        ...(entry.content ? { content: { ...message.content, text: `${message.content.text}${entry.content}` } } : {}),
      }
    }),
  }))
}

function queueDelta(messageId: string, kind: 'thought' | 'content' | undefined, delta: string, elapsedMs?: number): void {
  const entry = pendingDeltas.get(messageId) ?? { thought: '', content: '' }
  if (kind === 'thought') {
    entry.thought += delta
    if (elapsedMs != null) entry.elapsedMs = elapsedMs
  } else {
    entry.content += delta
  }
  pendingDeltas.set(messageId, entry)
  if (deltaFrame == null) {
    deltaFrame = window.requestAnimationFrame(flushPendingDeltas)
  }
}

function sortedMessages(messages: Message[]): Message[] {
  return [...messages].sort((left, right) => {
    if (left.turnIndex !== right.turnIndex) return left.turnIndex - right.turnIndex
    if (left.role !== right.role) return left.role === 'user' ? -1 : right.role === 'user' ? 1 : 0
    return left.createdAt.localeCompare(right.createdAt)
  })
}

function upsertMessage(message: Message): void {
  useDataStore.setState((state) => {
    const previous = state.messages.find((item) => item.id === message.id)
    const merged: Message = {
      ...previous,
      ...message,
      content: message.content.text || !previous
        ? message.content
        : {
            ...message.content,
            text: previous.content.text,
            images: message.content.images.length > 0 ? message.content.images : previous.content.images,
          },
      thoughtText: message.thoughtText ?? previous?.thoughtText ?? null,
      toolCalls: message.toolCalls ?? previous?.toolCalls,
      steps: message.steps ?? previous?.steps,
      thoughtDurationMs: message.thoughtDurationMs ?? previous?.thoughtDurationMs,
      error: message.error !== undefined ? message.error : previous?.error,
    }
    return {
      messages: sortedMessages([
        ...state.messages.filter((item) => item.id !== message.id),
        merged,
      ]),
    }
  })
}

function updateMessage(messageId: string, update: (message: Message) => Message): void {
  useDataStore.setState((state) => ({
    messages: state.messages.map((message) => message.id === messageId ? update(message) : message),
  }))
}

function updateToolCall(event: AgentEvent): void {
  if (!event.toolCall) return
  const incoming = event.toolCall
  const messageId = event.messageId
    ?? useDataStore.getState().messages.find((message) => message.toolCalls?.some((call) => call.id === incoming.id))?.id
  if (!messageId) return
  updateMessage(messageId, (message) => {
    const calls = [...(message.toolCalls ?? [])]
    const index = calls.findIndex((call) => call.callId === incoming.callId || call.id === incoming.id)
    const previous = index >= 0 ? calls[index] : undefined
    const merged: ToolCall = {
      ...previous,
      ...incoming,
      approval: incoming.approval ?? previous?.approval,
    }
    if (index >= 0) calls[index] = merged
    else calls.push(merged)
    return { ...message, toolCalls: calls }
  })
}

function updateApproval(event: AgentEvent): void {
  if (!event.approval) return
  const approval = event.approval
  if (event.toolCall) {
    updateToolCall(event)
    return
  }
  useDataStore.setState((state) => ({
    messages: state.messages.map((message) => ({
      ...message,
      toolCalls: message.toolCalls?.map((call) => call.id === approval.toolCallId
        ? { ...call, approval }
        : call),
    })),
  }))
}

async function refreshConversation(conversationId: string): Promise<void> {
  const api = getApi()
  if (!api || useDataStore.getState().activeConversationId !== conversationId) return
  try {
    const messages = await api.messages.list(conversationId)
    useDataStore.setState({ messages: sortedMessages(messages) })
  } catch (error) {
    useDataStore.setState({ error: errorMessage(error) })
  }
}

async function dispatchNextQueued(conversationId: string): Promise<void> {
  const api = getApi()
  if (!api) return
  const next = useAgentStore.getState().queuedMessages.find((item) => item.conversationId === conversationId)
  if (!next) return
  useAgentStore.setState((state) => ({
    queuedMessages: state.queuedMessages.filter((item) => item.id !== next.id),
  }))
  try {
    const data = useDataStore.getState()
    const conversation = data.conversations.find((c) => c.id === conversationId)
    const existingMessages = data.activeConversationId === conversationId
      ? data.messages
      : await api.messages.list(conversationId)
    const turnIndex = existingMessages.reduce((latest, message) => Math.max(latest, message.turnIndex), -1) + 1
    const created = await api.messages.create({
      conversationId,
      role: 'user',
      content: { text: next.text, images: next.images },
      turnIndex,
      modelId: useUIStore.getState().modelId || null,
      rigId: conversation?.orchestratorRig || 'rig-basalt-01',
    })
    if (useDataStore.getState().activeConversationId === conversationId) {
      upsertMessage(created)
    }
    await useAgentStore.getState().start({
      conversationId,
      userMessageId: created.id,
    })
  } catch (error) {
    useDataStore.setState({ error: errorMessage(error) })
  }
}

function handleEvent(event: AgentEvent): void {
  const data = useDataStore.getState()
  if (event.type === 'btw:started' && event.btwId) {
    useAgentStore.setState((state) => ({
      btw: {
        id: event.btwId!,
        conversationId: event.conversationId,
        question: event.question ?? state.btw?.question ?? '',
        content: '',
        thoughtText: '',
        modelId: event.modelId ?? null,
        rigId: event.rigId ?? null,
        decodeTps: null,
        status: 'streaming',
        error: null,
      },
    }))
    return
  }
  if (event.type === 'btw:delta' && event.btwId && event.delta) {
    useAgentStore.setState((state) => {
      if (!state.btw || (state.btw.id && state.btw.id !== event.btwId)) return state
      return {
        btw: {
          ...state.btw,
          id: event.btwId!,
          ...(event.kind === 'thought'
            ? {
                thoughtText: `${state.btw.thoughtText}${event.delta}`,
                ...(event.elapsedMs != null ? { thoughtDurationMs: event.elapsedMs } : {}),
              }
            : { content: `${state.btw.content}${event.delta}` }),
        },
      }
    })
    return
  }
  if (event.type === 'btw:completed' && event.btwId) {
    useAgentStore.setState((state) => {
      if (!state.btw || (state.btw.id && state.btw.id !== event.btwId)) return state
      return {
        btw: {
          ...state.btw,
          id: event.btwId!,
          content: event.content != null && event.content.length > 0 ? event.content : state.btw.content,
          thoughtText: event.thoughtText ?? state.btw.thoughtText,
          decodeTps: event.decodeTps ?? state.btw.decodeTps,
          status: event.status ?? 'done',
          error: event.error ?? null,
        },
      }
    })
    return
  }
  if (event.type === 'workspace:created' && event.workspace) {
    const created = event.workspace
    useDataStore.setState((state) => ({
      workspaces: state.workspaces.some((w) => w.id === created.id)
        ? state.workspaces
        : [created, ...state.workspaces],
      activeWorkspaceId: created.id,
      ...(event.conversation
        ? { conversations: state.conversations.map((item) => item.id === event.conversation!.id ? event.conversation! : item) }
        : {}),
    }))
    void useDataStore.getState().loadFileTree(created.id)
    void useDataStore.getState().refreshGit()
  }
  if (event.type === 'conversation:updated' && event.conversation) {
    const updated = event.conversation
    useDataStore.setState((state) => ({
      conversations: state.conversations.map((item) => item.id === updated.id ? updated : item),
    }))
  }
  if (event.type === 'turn:completed' || event.type === 'turn:error') {
    if (useAgentStore.getState().runningConversationId === event.conversationId
      || !useAgentStore.getState().runningConversationId) {
      useAgentStore.setState({ runningConversationId: null })
      useUIStore.setState({ isSending: false })
    }
    if (event.type === 'turn:completed' && event.status === 'done') {
      const hasQueued = useAgentStore.getState().queuedMessages.some(
        (item) => item.conversationId === event.conversationId,
      )
      if (hasQueued) {
        window.setTimeout(() => {
          void dispatchNextQueued(event.conversationId)
        }, 40)
      }
    }
  }
  if (event.conversationId !== data.activeConversationId) return
  switch (event.type) {
    case 'turn:started':
      useAgentStore.setState({ runningConversationId: event.conversationId })
      useUIStore.setState({ isSending: true })
      useDataStore.setState({ error: null })
      if (event.userMessage) upsertMessage(event.userMessage)
      if (event.assistantMessage) upsertMessage(event.assistantMessage)
      break
    case 'message:delta': {
      if (!event.messageId || !event.delta) break
      queueDelta(event.messageId, event.kind, event.delta, event.elapsedMs)
      break
    }
    case 'message:updated':
      flushPendingDeltas()
      if (event.message) {
        upsertMessage(event.message)
        if (event.message.promptTokens != null) {
          const tokens = event.message.promptTokens + (event.message.completionTokens ?? 0)
          useUIStore.setState({ contextTokens: tokens })
        }
      }
      break
    case 'tool:updated':
    case 'tool:output':
      updateToolCall(event)
      break
    case 'changes:updated':
      void useAgentStore.getState().loadChanges(event.conversationId)
      break
    case 'subagent:updated':
      if (event.messageId && event.subagent) {
        const subagent = event.subagent
        updateMessage(event.messageId, (message) => {
          const existing = (message as { subagents?: Array<typeof subagent> }).subagents ?? []
          const idx = existing.findIndex((item) => item.callId === subagent.callId)
          const next = idx >= 0
            ? existing.map((item, i) => (i === idx ? subagent : item))
            : [...existing, subagent]
          return { ...message, subagents: next }
        })
      }
      break
    case 'conversation:compacted':
      void refreshConversation(event.conversationId)
      break
    case 'plan:updated':
      if (event.messageId && event.steps) {
        updateMessage(event.messageId, (message) => ({ ...message, steps: event.steps }))
      }
      break
    case 'approval:requested':
    case 'approval:resolved':
      updateApproval(event)
      break
    case 'turn:completed':
      void refreshConversation(event.conversationId)
      void useAgentStore.getState().loadChanges(event.conversationId)
      void data.refreshGit()
      break
    case 'turn:error':
      break
    default:
      break
  }
}

export const useAgentStore = create<AgentState>((set, get) => ({
  initialized: false,
  runningConversationId: null,
  changes: [],
  btw: null,
  queuedMessages: [],

  initialize: () => {
    if (get().initialized) return
    const api = getApi()
    if (!api) {
      set({ initialized: true })
      return
    }
    set({ initialized: true })
    unsubscribe?.()
    unsubscribe = api.agent.onEvent(handleEvent)
  },

  start: async (input) => {
    const api = getApi()
    if (!api) return null
    set({ runningConversationId: input.conversationId })
    useUIStore.setState({ isSending: true })
    try {
      const result = await api.agent.start(input)
      useDataStore.setState((state) => ({
        activeConversationId: result.conversationId,
        conversations: state.conversations.some((conversation) => conversation.id === result.conversationId)
          ? state.conversations
          : [result.conversation, ...state.conversations],
      }))
      upsertMessage(result.userMessage)
      upsertMessage(result.assistantMessage)
      void get().loadChanges(result.conversationId)
      return result
    } catch (error) {
      set({ runningConversationId: null })
      useUIStore.setState({ isSending: false })
      useDataStore.setState({ error: errorMessage(error) })
      return null
    }
  },

  stop: async () => {
    const api = getApi()
    if (!api) return
    const conversationId = get().runningConversationId
      ?? useDataStore.getState().activeConversationId
      ?? undefined
    try {
      await api.agent.stop(conversationId)
    } catch (error) {
      useDataStore.setState({ error: errorMessage(error) })
    }
  },

  enqueueMessage: (conversationId, text, images = []) => {
    const trimmed = text.trim()
    if (!trimmed && images.length === 0) return
    const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`
    set((state) => ({
      queuedMessages: [
        ...state.queuedMessages,
        { id, conversationId, text: trimmed, images, createdAt: Date.now() },
      ],
    }))
  },

  removeQueued: (id) => {
    set((state) => ({
      queuedMessages: state.queuedMessages.filter((item) => item.id !== id),
    }))
  },

  steerNow: async (text, images = [], options) => {
    const api = getApi()
    const trimmed = text.trim()
    if (!api || (!trimmed && images.length === 0)) return
    const data = useDataStore.getState()
    const conversationId = get().runningConversationId ?? data.activeConversationId
    if (conversationId && get().runningConversationId === conversationId && api.agent.steer) {
      try {
        const result = await api.agent.steer({ conversationId, text: trimmed, images })
        if (result.steered) return
      } catch {
        // Fall through to starting a normal turn if the active turn just finished.
      }
    }
    const conversation = data.conversations.find((c) => c.id === data.activeConversationId)
    const created = await data.sendMessage(
      { text: trimmed, images },
      {
        modelId: options?.modelId ?? useUIStore.getState().modelId,
        rigId: options?.rigId ?? conversation?.orchestratorRig ?? 'rig-basalt-01',
      },
    )
    if (!created) return
    await get().start({
      conversationId: created.conversationId,
      userMessageId: created.id,
    })
  },

  sendNowQueued: async (id, options) => {
    const item = get().queuedMessages.find((entry) => entry.id === id)
    if (!item) return
    set((state) => ({
      queuedMessages: state.queuedMessages.filter((entry) => entry.id !== id),
    }))
    await get().steerNow(item.text, item.images, options)
  },

  askBtw: async (question) => {
    const api = getApi()
    const trimmed = question.trim()
    if (!api || !trimmed) return
    const { activeConversationId, activeWorkspaceId } = useDataStore.getState()
    set({
      btw: {
        id: '',
        conversationId: activeConversationId ?? '',
        question: trimmed,
        content: '',
        thoughtText: '',
        modelId: null,
        rigId: null,
        decodeTps: null,
        status: 'streaming',
        error: null,
      },
    })
    try {
      const result = await api.agent.btw({
        conversationId: activeConversationId,
        workspaceId: activeWorkspaceId,
        question: trimmed,
      })
      set((state) => (state.btw && !state.btw.id ? { btw: { ...state.btw, id: result.id } } : state))
    } catch (error) {
      set((state) => ({
        btw: state.btw
          ? { ...state.btw, status: 'error', error: errorMessage(error) }
          : null,
      }))
    }
  },

  stopBtw: async () => {
    const api = getApi()
    const current = get().btw
    if (!api || !current) return
    try {
      await api.agent.stopBtw(current.id || undefined)
    } catch {
      // Ignore stop errors
    }
  },

  dismissBtw: () => {
    const current = get().btw
    if (current?.status === 'streaming') {
      void get().stopBtw()
    }
    set({ btw: null })
  },

  respondApproval: async (approvalId, decision, note) => {
    const api = getApi()
    if (!api) return
    try {
      await api.agent.respondApproval({ approvalId, decision, note })
    } catch (error) {
      useDataStore.setState({ error: errorMessage(error) })
    }
  },

  loadChanges: async (conversationId) => {
    const api = getApi()
    const id = conversationId ?? useDataStore.getState().activeConversationId
    if (!api || !id) {
      set({ changes: [] })
      return
    }
    try {
      const changes = await api.agent.changes(id)
      if (useDataStore.getState().activeConversationId === id) set({ changes })
    } catch (error) {
      useDataStore.setState({ error: errorMessage(error) })
    }
  },

  revertFile: async (conversationId, snapshotId) => {
    const api = getApi()
    if (!api) return
    try {
      const changes = await api.agent.revertFile({ conversationId, snapshotId })
      set({ changes })
      await useDataStore.getState().refreshGit()
    } catch (error) {
      useDataStore.setState({ error: errorMessage(error) })
    }
  },

  revertTurn: async (conversationId, turnIndex) => {
    const api = getApi()
    if (!api) return
    try {
      const changes = await api.agent.revertTurn({ conversationId, turnIndex })
      set({ changes })
      await useDataStore.getState().refreshGit()
    } catch (error) {
      useDataStore.setState({ error: errorMessage(error) })
    }
  },
}))
