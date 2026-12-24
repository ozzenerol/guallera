export type PermissionMode = 'ask' | 'auto-edit' | 'full-auto'
export type MessageRole = 'user' | 'assistant' | 'system' | 'tool'

export interface Workspace {
  id: string
  name: string
  rootPath: string
  lastOpenedAt: string
}

export interface Conversation {
  id: string
  workspaceId: string
  title: string
  pinned: boolean
  archived: boolean
  orchestratorRig: string
  workerRig: string
  permissionMode: PermissionMode
  createdAt: string
  updatedAt: string
}

export interface MessageContent {
  text: string
  images: string[]
}

export interface Message {
  id: string
  conversationId: string
  turnIndex: number
  role: MessageRole
  content: MessageContent
  thoughtText: string | null
  modelId: string | null
  rigId: string | null
  promptTokens: number | null
  completionTokens: number | null
  cachedTokens: number | null
  prefillTps: number | null
  decodeTps: number | null
  createdAt: string
}

export interface CreateMessageInput {
  conversationId: string
  role: MessageRole
  content: MessageContent
  turnIndex?: number
  thoughtText?: string | null
  modelId?: string | null
  rigId?: string | null
  promptTokens?: number | null
  completionTokens?: number | null
  cachedTokens?: number | null
  prefillTps?: number | null
  decodeTps?: number | null
}

export interface ConversationSettings {
  orchestratorRig?: string
  workerRig?: string
  permissionMode?: PermissionMode
}

export interface FileTreeEntry {
  name: string
  relativePath: string
  isDirectory: boolean
}

export interface FilePreview {
  workspaceId: string
  relativePath: string
  content: string
  language: string
  lineCount: number
  truncated: boolean
  isBinary: boolean
}

export interface GitStatus {
  branch: string
  dirty: boolean
}

export interface SessionInfo {
  sessionId: string
  dbPath: string
}

export interface CreateWorkspaceInput {
  name: string
  rootPath: string
}

export interface CreateConversationInput {
  workspaceId: string
  title?: string
}

export interface ToolCall {
  id: string
  messageId: string
  callId: string
  name: string
  args: unknown
  result: unknown
  status: string
  durationMs: number | null
  createdAt: string
}

export interface Artifact {
  id: string
  conversationId: string
  title: string
  kind: string
  content: string
  createdAt: string
  updatedAt: string
}

export interface GualleraAPI {
  workspaces: {
    list: () => Promise<Workspace[]>
    create: (input: CreateWorkspaceInput) => Promise<Workspace>
    touch: (id: string) => Promise<void>
    remove: (id: string) => Promise<void>
    pickDirectory: () => Promise<string | null>
  }
  conversations: {
    list: (workspaceId: string) => Promise<Conversation[]>
    create: (input: CreateConversationInput) => Promise<Conversation>
    rename: (id: string, title: string) => Promise<Conversation>
    setPinned: (id: string, pinned: boolean) => Promise<Conversation>
    setArchived: (id: string, archived: boolean) => Promise<Conversation>
    remove: (id: string) => Promise<void>
    updateSettings: (id: string, settings: ConversationSettings) => Promise<Conversation>
  }
  messages: {
    list: (conversationId: string) => Promise<Message[]>
    create: (input: CreateMessageInput) => Promise<Message>
  }
  files: {
    readTree: (workspaceId: string, relativePath?: string) => Promise<FileTreeEntry[]>
    readPreview: (workspaceId: string, relativePath: string) => Promise<FilePreview>
  }
  git: {
    status: (workspaceId: string) => Promise<GitStatus>
  }
  window: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<void>
    close: () => Promise<void>
  }
  app: {
    sessionInfo: () => Promise<SessionInfo>
  }
}
