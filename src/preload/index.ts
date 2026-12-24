import { contextBridge, ipcRenderer } from 'electron'
import type {
  Conversation,
  ConversationSettings,
  CreateConversationInput,
  CreateMessageInput,
  CreateWorkspaceInput,
  FilePreview,
  FileTreeEntry,
  GitStatus,
  GualleraAPI,
  Message,
  SessionInfo,
  Workspace,
} from '../shared/types'
import { ipcChannels } from '../main/ipcChannels'

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args) as Promise<T>
}

const api: GualleraAPI = {
  workspaces: {
    list: () => invoke<Workspace[]>(ipcChannels.workspaces.list),
    create: (input: CreateWorkspaceInput) =>
      invoke<Workspace>(ipcChannels.workspaces.create, input),
    touch: (id: string) => invoke<void>(ipcChannels.workspaces.touch, id),
    remove: (id: string) => invoke<void>(ipcChannels.workspaces.remove, id),
    pickDirectory: () => invoke<string | null>(ipcChannels.workspaces.pickDirectory),
  },
  conversations: {
    list: (workspaceId: string) =>
      invoke<Conversation[]>(ipcChannels.conversations.list, workspaceId),
    create: (input: CreateConversationInput) =>
      invoke<Conversation>(ipcChannels.conversations.create, input),
    rename: (id: string, title: string) =>
      invoke<Conversation>(ipcChannels.conversations.rename, id, title),
    setPinned: (id: string, pinned: boolean) =>
      invoke<Conversation>(ipcChannels.conversations.setPinned, id, pinned),
    setArchived: (id: string, archived: boolean) =>
      invoke<Conversation>(ipcChannels.conversations.setArchived, id, archived),
    remove: (id: string) => invoke<void>(ipcChannels.conversations.remove, id),
    updateSettings: (id: string, settings: ConversationSettings) =>
      invoke<Conversation>(ipcChannels.conversations.updateSettings, id, settings),
  },
  messages: {
    list: (conversationId: string) =>
      invoke<Message[]>(ipcChannels.messages.list, conversationId),
    create: (input: CreateMessageInput) =>
      invoke<Message>(ipcChannels.messages.create, input),
  },
  files: {
    readTree: (workspaceId: string, relativePath?: string) =>
      invoke<FileTreeEntry[]>(ipcChannels.files.readTree, workspaceId, relativePath),
    readPreview: (workspaceId: string, relativePath: string) =>
      invoke<FilePreview>(ipcChannels.files.readPreview, workspaceId, relativePath),
  },
  git: {
    status: (workspaceId: string) => invoke<GitStatus>(ipcChannels.git.status, workspaceId),
  },
  window: {
    minimize: () => invoke<void>(ipcChannels.window.minimize),
    toggleMaximize: () => invoke<void>(ipcChannels.window.toggleMaximize),
    close: () => invoke<void>(ipcChannels.window.close),
  },
  app: {
    sessionInfo: () => invoke<SessionInfo>(ipcChannels.app.sessionInfo),
  },
}

contextBridge.exposeInMainWorld('guallera', api)

declare global {
  interface Window {
    guallera: GualleraAPI
  }
}
