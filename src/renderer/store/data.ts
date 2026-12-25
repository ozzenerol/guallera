import { create } from 'zustand'
import type {
  Conversation,
  ConversationSettings,
  FilePreview,
  FileTreeEntry,
  GitStatus,
  Message,
  MessageContent,
  SessionInfo,
  Workspace,
} from '../../shared/types'
import { errorMessage, getApi } from '../lib/api'
import { useUIStore } from './ui'

function syncContextTokens(messages: Message[]): void {
  const latestWithTokens = [...messages].reverse().find((m) => m.promptTokens != null)
  if (latestWithTokens?.promptTokens != null) {
    useUIStore.getState().setContextTokens(latestWithTokens.promptTokens + (latestWithTokens.completionTokens ?? 0))
    return
  }
  const approx = messages.reduce((sum, m) => sum + Math.ceil((m.content.text.length + (m.thoughtText?.length ?? 0)) / 4), 0)
  useUIStore.getState().setContextTokens(approx)
}

export function treeKey(workspaceId: string, relativePath = ''): string {
  return `${workspaceId}:${relativePath}`
}

interface DataState {
  workspaces: Workspace[]
  activeWorkspaceId: string | null
  conversations: Conversation[]
  activeConversationId: string | null
  messages: Message[]
  fileTrees: Record<string, FileTreeEntry[]>
  fileTreeLoading: Record<string, boolean>
  preview: FilePreview | null
  previewPath: string | null
  previewLoading: boolean
  gitStatus: GitStatus | null
  sessionInfo: SessionInfo | null
  initialized: boolean
  loading: boolean
  error: string | null
  initialize: () => Promise<void>
  selectWorkspace: (id: string) => Promise<void>
  createWorkspace: () => Promise<Workspace | null>
  selectConversation: (id: string | null) => Promise<void>
  createConversation: (title?: string) => Promise<Conversation | null>
  renameConversation: (id: string, title: string) => Promise<Conversation | null>
  setPinned: (id: string, pinned: boolean) => Promise<Conversation | null>
  setArchived: (id: string, archived: boolean) => Promise<Conversation | null>
  removeConversation: (id: string) => Promise<void>
  updateSettings: (id: string, settings: ConversationSettings) => Promise<Conversation | null>
  sendMessage: (content: MessageContent, options?: { modelId?: string | null; rigId?: string | null }) => Promise<Message | null>
  loadFileTree: (workspaceId: string, relativePath?: string) => Promise<FileTreeEntry[]>
  openPreview: (workspaceId: string, relativePath: string) => Promise<void>
  refreshGit: () => Promise<void>
}

function replaceConversation(conversations: Conversation[], updated: Conversation): Conversation[] {
  return conversations.map((conversation) => conversation.id === updated.id ? updated : conversation)
}

export const useDataStore = create<DataState>((set, get) => ({
  workspaces: [],
  activeWorkspaceId: null,
  conversations: [],
  activeConversationId: null,
  messages: [],
  fileTrees: {},
  fileTreeLoading: {},
  preview: null,
  previewPath: null,
  previewLoading: false,
  gitStatus: null,
  sessionInfo: null,
  initialized: false,
  loading: false,
  error: null,

  initialize: async () => {
    if (get().initialized || get().loading) return
    const api = getApi()
    if (!api) {
      set({ error: 'Electron IPC is unavailable. Open Guallera in the desktop app.', initialized: true })
      return
    }
    set({ loading: true, error: null })
    try {
      const [workspaces, sessionInfo] = await Promise.all([
        api.workspaces.list(),
        Promise.resolve().then(() => api.app.sessionInfo()).catch(() => null),
      ])
      const requested = get().activeWorkspaceId
      const activeWorkspaceId = workspaces.some((workspace) => workspace.id === requested)
        ? requested
        : workspaces[0]?.id ?? null
      set({ workspaces, activeWorkspaceId, sessionInfo, initialized: true })
      if (activeWorkspaceId) await get().selectWorkspace(activeWorkspaceId)
    } catch (error) {
      set({ error: errorMessage(error) })
    } finally {
      set({ loading: false })
    }
  },

  selectWorkspace: async (id) => {
    const api = getApi()
    if (!api) return
    set({
      activeWorkspaceId: id,
      conversations: [],
      activeConversationId: null,
      messages: [],
      preview: null,
      previewPath: null,
      previewLoading: false,
      gitStatus: null,
      error: null,
    })
    try {
      const [conversations, gitStatus] = await Promise.all([
        api.conversations.list(id),
        Promise.resolve().then(() => api.git.status(id)).catch(() => null),
      ])
      if (get().activeWorkspaceId !== id) return
      set({ conversations, gitStatus })
      void Promise.resolve().then(() => api.workspaces.touch(id)).catch(() => undefined)
      const first = conversations.find((conversation) => !conversation.archived)
      if (first) await get().selectConversation(first.id)
    } catch (error) {
      if (get().activeWorkspaceId === id) set({ error: errorMessage(error) })
    }
  },

  createWorkspace: async () => {
    const api = getApi()
    if (!api) return null
    try {
      const rootPath = await api.workspaces.pickDirectory()
      if (!rootPath) return null
      const name = rootPath.split(/[\\/]/).filter(Boolean).pop() || 'Workspace'
      const workspace = await api.workspaces.create({ name, rootPath })
      set({ workspaces: [...get().workspaces, workspace] })
      await get().selectWorkspace(workspace.id)
      return workspace
    } catch (error) {
      set({ error: errorMessage(error) })
      return null
    }
  },

  selectConversation: async (id) => {
    const api = getApi()
    set({ activeConversationId: id, messages: [], preview: null, previewPath: null, previewLoading: false, error: null })
    useUIStore.getState().setContextTokens(0)
    if (!id || !api) return
    try {
      const messages = await api.messages.list(id)
      if (get().activeConversationId === id) {
        set({ messages })
        syncContextTokens(messages)
      }
    } catch (error) {
      if (get().activeConversationId === id) set({ error: errorMessage(error) })
    }
  },

  createConversation: async (title = 'New conversation') => {
    const api = getApi()
    const workspaceId = get().activeWorkspaceId
    if (!api || !workspaceId) {
      set({ error: 'Create or select a workspace first.' })
      return null
    }
    try {
      const conversation = await api.conversations.create({ workspaceId, title })
      set({
        conversations: [conversation, ...get().conversations],
        activeConversationId: conversation.id,
        messages: [],
        preview: null,
        previewPath: null,
        previewLoading: false,
      })
      useUIStore.getState().setContextTokens(0)
      return conversation
    } catch (error) {
      set({ error: errorMessage(error) })
      return null
    }
  },

  renameConversation: async (id, title) => {
    const api = getApi()
    if (!api || !title.trim()) return null
    try {
      const conversation = await api.conversations.rename(id, title.trim())
      set({ conversations: replaceConversation(get().conversations, conversation) })
      return conversation
    } catch (error) {
      set({ error: errorMessage(error) })
      return null
    }
  },

  setPinned: async (id, pinned) => {
    const api = getApi()
    if (!api) return null
    try {
      const conversation = await api.conversations.setPinned(id, pinned)
      set({ conversations: replaceConversation(get().conversations, conversation) })
      return conversation
    } catch (error) {
      set({ error: errorMessage(error) })
      return null
    }
  },

  setArchived: async (id, archived) => {
    const api = getApi()
    if (!api) return null
    try {
      const conversation = await api.conversations.setArchived(id, archived)
      set({ conversations: replaceConversation(get().conversations, conversation) })
      if (archived && get().activeConversationId === id) {
        const next = get().conversations.find((item) => item.id !== id && !item.archived && !item.pinned)
          ?? get().conversations.find((item) => item.id !== id && !item.archived)
        if (next) await get().selectConversation(next.id)
        else set({ activeConversationId: null, messages: [] })
      }
      return conversation
    } catch (error) {
      set({ error: errorMessage(error) })
      return null
    }
  },

  removeConversation: async (id) => {
    const api = getApi()
    if (!api) return
    try {
      await api.conversations.remove(id)
      const remaining = get().conversations.filter((conversation) => conversation.id !== id)
      set({ conversations: remaining })
      if (get().activeConversationId === id) {
        const next = remaining.find((conversation) => !conversation.archived)
        if (next) await get().selectConversation(next.id)
        else set({ activeConversationId: null, messages: [] })
      }
    } catch (error) {
      set({ error: errorMessage(error) })
    }
  },

  updateSettings: async (id, settings) => {
    const api = getApi()
    if (!api) return null
    try {
      const conversation = await api.conversations.updateSettings(id, settings)
      set({ conversations: replaceConversation(get().conversations, conversation) })
      return conversation
    } catch (error) {
      set({ error: errorMessage(error) })
      return null
    }
  },

  sendMessage: async (content, options) => {
    const api = getApi()
    if (!api) {
      set({ error: 'Electron IPC is unavailable.' })
      return null
    }
    try {
      let conversationId = get().activeConversationId
      if (!conversationId) {
        const workspaceId = get().activeWorkspaceId
        if (!workspaceId) {
          set({ error: 'Create or select a workspace first.' })
          return null
        }
        const conversation = await api.conversations.create({ workspaceId, title: 'New conversation' })
        conversationId = conversation.id
        set({
          conversations: [conversation, ...get().conversations],
          activeConversationId: conversation.id,
          messages: [],
          previewLoading: false,
        })
      }
      const turnIndex = get().messages.reduce((latest, message) => Math.max(latest, message.turnIndex), -1) + 1
      const message = await api.messages.create({
        conversationId,
        role: 'user',
        content,
        turnIndex,
        modelId: options?.modelId ?? null,
        rigId: options?.rigId ?? null,
      })
      if (get().activeConversationId === conversationId) {
        set({
          messages: [...get().messages, message],
          conversations: get().conversations.map((conversation) => conversation.id === conversationId
            ? { ...conversation, updatedAt: message.createdAt }
            : conversation),
        })
      }
      return message
    } catch (error) {
      set({ error: errorMessage(error) })
      return null
    }
  },

  loadFileTree: async (workspaceId, relativePath = '') => {
    const api = getApi()
    const key = treeKey(workspaceId, relativePath)
    const cached = get().fileTrees[key]
    if (cached) return cached
    if (get().fileTreeLoading[key]) return []
    if (!api) {
      set({
        fileTrees: { ...get().fileTrees, [key]: [] },
        fileTreeLoading: { ...get().fileTreeLoading, [key]: false },
      })
      return []
    }
    set({ fileTreeLoading: { ...get().fileTreeLoading, [key]: true } })
    try {
      const entries = (await api.files.readTree(workspaceId, relativePath))
        .filter((entry) => entry.name !== '.git' && entry.name !== 'node_modules')
      set({
        fileTrees: { ...get().fileTrees, [key]: entries },
        fileTreeLoading: { ...get().fileTreeLoading, [key]: false },
      })
      return entries
    } catch (error) {
      set({
        fileTrees: { ...get().fileTrees, [key]: [] },
        fileTreeLoading: { ...get().fileTreeLoading, [key]: false },
        error: errorMessage(error),
      })
      return []
    }
  },

  openPreview: async (workspaceId, relativePath) => {
    const api = getApi()
    if (!api) return
    set({ previewPath: relativePath, previewLoading: true, error: null })
    try {
      const preview = await api.files.readPreview(workspaceId, relativePath)
      if (get().activeWorkspaceId === workspaceId && get().previewPath === relativePath) {
        set({ preview, previewLoading: false })
      } else {
        set({ previewLoading: false })
      }
    } catch (error) {
      if (get().activeWorkspaceId === workspaceId && get().previewPath === relativePath) {
        set({ preview: null, previewLoading: false, error: errorMessage(error) })
      }
    }
  },

  refreshGit: async () => {
    const api = getApi()
    const workspaceId = get().activeWorkspaceId
    if (!api || !workspaceId) return
    try {
      set({ gitStatus: await api.git.status(workspaceId) })
    } catch (error) {
      set({ error: errorMessage(error) })
    }
  },
}))
