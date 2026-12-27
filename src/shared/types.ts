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

export interface PlanStep {
  title: string
  status: 'pending' | 'active' | 'done' | 'error' | 'running' | string
}

export interface SubagentInfo {
  id: string
  targetRig: string
  role: string
  modelId?: string | null
  state: 'running' | 'done' | 'error'
  summary: string
  prompt?: string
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
  error?: string | null
  createdAt: string
  toolCalls?: ToolCall[]
  thoughtDurationMs?: number
  steps?: PlanStep[]
  subagents?: SubagentInfo[]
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
  orchestratorRig?: string
  workerRig?: string
  permissionMode?: PermissionMode
}

export type ApprovalDecision = 'approved' | 'approved-session' | 'rejected'

export interface ToolApproval {
  id: string
  conversationId: string
  turnIndex: number
  toolCallId: string
  name: string
  args: unknown
  preview: string
  status: 'pending' | ApprovalDecision
  note?: string | null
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
  approval?: ToolApproval
}

export interface SnapshotChange {
  id: string
  conversationId: string
  turnIndex: number
  filePath: string
  existedBefore: boolean
  changed: boolean
  beforeContent: string | null
  afterContent: string | null
  encoding: 'utf8' | 'base64'
  createdAt: string
}

export interface AgentStartInput {
  conversationId: string
  userMessageId: string
}

export interface AgentSteerInput {
  conversationId: string
  text: string
  images?: string[]
}

export interface AgentSteerResult {
  steered: boolean
}

export interface BtwStartInput {
  conversationId: string | null
  workspaceId: string | null
  question: string
}

export interface BtwStartResult {
  id: string
  question: string
}

export interface AgentStartResult {
  conversationId: string
  turnIndex: number
  conversation: Conversation
  userMessage: Message
  assistantMessage: Message
}

export interface SubagentInfo {
  callId: string
  targetRig: string
  role: string
  state: 'running' | 'done' | 'error'
  summary: string
}

export interface SlashCommandEntry {
  name: string
  command: string
  description: string
  content: string
  source: 'builtin' | 'custom'
}

export interface CompactResult {
  conversationId: string
  compactedCount: number
  summary: string
  message: Message
}

export interface TerminalSession {
  id: string
  title: string
  cwd: string
  pid: number
}

export interface AgentEvent {
  type:
    | 'turn:started'
    | 'message:delta'
    | 'message:updated'
    | 'tool:updated'
    | 'tool:output'
    | 'subagent:updated'
    | 'changes:updated'
    | 'plan:updated'
    | 'approval:requested'
    | 'approval:resolved'
    | 'conversation:compacted'
    | 'conversation:updated'
    | 'workspace:created'
    | 'turn:completed'
    | 'turn:error'
    | 'btw:started'
    | 'btw:delta'
    | 'btw:completed'
  conversationId: string
  turnIndex: number
  btwId?: string
  question?: string
  modelId?: string | null
  rigId?: string | null
  content?: string
  thoughtText?: string | null
  decodeTps?: number | null
  messageId?: string
  userMessage?: Message
  assistantMessage?: Message
  message?: Message
  conversation?: Conversation
  workspace?: Workspace
  toolCall?: ToolCall
  subagent?: SubagentInfo
  approval?: ToolApproval
  approvalId?: string
  decision?: ApprovalDecision
  note?: string | null
  steps?: PlanStep[]
  delta?: string
  kind?: 'thought' | 'content'
  elapsedMs?: number
  status?: 'done' | 'stopped' | 'error'
  error?: string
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
    search: (workspaceId: string, query?: string, limit?: number) => Promise<string[]>
  }
  git: {
    status: (workspaceId: string) => Promise<GitStatus>
  }
  window: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<void>
    close: () => Promise<void>
    zoomIn: () => number
    zoomOut: () => number
    resetZoom: () => number
    setZoomFactor: (factor: number) => number
  }
  app: {
    sessionInfo: () => Promise<SessionInfo>
  }
  rigs: {
    getSnapshot: () => Promise<RigSnapshot>
    onSnapshot: (callback: (snapshot: RigSnapshot) => void) => () => void
    listModels: (rigId: string, forceRefresh?: boolean) => Promise<RigModel[]>
    getParams: (rigId: string) => Promise<RigRuntimeParams | null>
    applyParams: (rigId: string, params: RigRuntimeParams) => Promise<string>
    lifecycle: (rigId: string, action: RigLifecycleAction) => Promise<string>
    logs: (rigId: string, lines?: number) => Promise<string[]>
    updateConfig: (patch: RigConfigPatch) => Promise<RigConfig>
    setRole: (role: RoleName, binding: RoleBinding) => Promise<RigConfig>
  }
  agent: {
    start: (input: AgentStartInput) => Promise<AgentStartResult>
    stop: (conversationId?: string) => Promise<void>
    steer: (input: AgentSteerInput) => Promise<AgentSteerResult>
    btw: (input: BtwStartInput) => Promise<BtwStartResult>
    stopBtw: (btwId?: string) => Promise<void>
    compact: (conversationId: string) => Promise<CompactResult>
    listCommands: () => Promise<SlashCommandEntry[]>
    respondApproval: (input: {
      approvalId: string
      decision: ApprovalDecision
      note?: string
    }) => Promise<void>
    changes: (conversationId: string) => Promise<SnapshotChange[]>
    revertFile: (input: { conversationId: string; snapshotId: string }) => Promise<SnapshotChange[]>
    revertTurn: (input: { conversationId: string; turnIndex: number }) => Promise<SnapshotChange[]>
    onEvent: (callback: (event: AgentEvent) => void) => () => void
  }
  artifacts: {
    list: (conversationId: string) => Promise<Artifact[]>
    create: (input: { conversationId: string; title: string; kind: string; content: string }) => Promise<Artifact>
    exportFile: (input: { title: string; content: string }) => Promise<string | null>
  }
  terminal: {
    create: (input?: { cwd?: string; cols?: number; rows?: number }) => Promise<TerminalSession>
    write: (id: string, data: string) => Promise<void>
    resize: (id: string, cols: number, rows: number) => Promise<void>
    close: (id: string) => Promise<void>
    onData: (callback: (payload: { id: string; data: string }) => void) => () => void
    onExit: (callback: (payload: { id: string; exitCode: number }) => void) => () => void
  }
  mcp: {
    list: () => Promise<McpServerStatus[]>
    toggle: (serverId: string, enabled: boolean) => Promise<McpServerStatus[]>
    reload: () => Promise<McpServerStatus[]>
  }
}

export interface McpServerConfig {
  command: string[]
  env?: Record<string, string>
  enabled: boolean
}

export interface McpConfig {
  servers: Record<string, McpServerConfig>
}

export interface McpToolSummary {
  name: string
  qualifiedName: string
  description: string
}

export interface McpServerStatus {
  id: string
  command: string[]
  enabled: boolean
  status: 'connected' | 'disconnected' | 'disabled' | 'error'
  error: string | null
  tools: McpToolSummary[]
}

export type RigState =
  | 'running'
  | 'starting'
  | 'stopping'
  | 'restarting'
  | 'stopped'
  | 'error'
  | 'unreachable'

export type RoleName = 'orchestrator' | 'worker' | 'utility'
export type RigLifecycleAction = 'start' | 'stop' | 'restart' | 'status'
export type BasaltModelFamily = 'mistral5' | 'qwen4' | 'hy4flash' | 'flashnext'
export type KvCacheFormat = 'fp8' | 'int8' | 'nvfp4' | 'fp16' | 'k8v4' | 'k8v5'
export type BasaltDrafter = 'off' | 'dflash2' | 'mtp' | 'dfly2'

export interface BasaltRuntimeParams {
  modelPath: string
  contextLength: number
  kvCacheFormat: KvCacheFormat
  drafter: BasaltDrafter
  pleIo: 'off' | 'ram' | 'direct'
  routeTailSkip: string
  vision?: 'dynamic' | 'off'
}

export interface MacSplashRuntimeParams {
  model: string
  contextLength: number
  reasoningEffort: 'low' | 'medium' | 'high'
  thinkingBudget: number
  networkBind: 'lan' | 'local'
  closeCompetingApps: boolean
}

export type RigRuntimeParams = BasaltRuntimeParams | MacSplashRuntimeParams

export interface RigModel {
  id: string
  label: string
  pathOrRepo: string
  sizeHint: string
  family?: BasaltModelFamily
  opencodeRef?: string
}

export interface CustomEndpoint {
  id: string
  label: string
  protocol: 'openai' | 'anthropic'
  url: string
}

export interface RoleBinding {
  rigId: string
  modelId: string | null
}

export interface RigConfig {
  pc: {
    endpoint: string
  }
  mac: {
    endpoint: string
    sshTarget: string
    sshKeyPath: string
  }
  endpoints: CustomEndpoint[]
  roles: Record<RoleName, RoleBinding>
  searxngUrl?: string
}

export interface RigConfigPatch {
  pc?: Partial<RigConfig['pc']>
  mac?: Partial<RigConfig['mac']>
  endpoints?: CustomEndpoint[]
  roles?: Partial<Record<RoleName, RoleBinding>>
  searxngUrl?: string
}

export interface RigTelemetry {
  rigId: string
  displayName: string
  subtitle: string
  endpoint: string
  state: RigState
  phase: string | null
  activeModel: string | null
  activeModelId: string | null
  contextSize: number
  decodeTps: number
  prefillTps: number
  memoryUsedGb: number
  memoryTotalGb: number
  memoryLabel: string
  systemRamUsedGb: number | null
  systemRamTotalGb: number | null
  gpuTempC: number | null
  thermalLabel: string | null
  gpuUtilPct: number | null
  draftAcceptancePct: number | null
  draftedTokensTotal: number | null
  acceptedDraftTokensTotal: number | null
  promptCacheHitPct: number | null
  promptCacheReusedTokens: number | null
  promptCacheTotalTokens: number | null
  ttftMs: number | null
  requestsCompleted: number | null
  updatedAt: number
  stale: boolean
  error: string | null
  dflashAcceptancePct?: number | null
  dflashDraftedTotal?: number | null
  dflashAcceptedTotal?: number | null
  lastUpdatedMs?: number
}

export interface RigSnapshot {
  config: RigConfig
  rigs: RigTelemetry[]
  updatedAt: number
}
