import { contextBridge, ipcRenderer, webFrame, type IpcRendererEvent } from 'electron'
import type {
  AgentEvent,
  AgentStartInput,
  AgentStartResult,
  AgentSteerInput,
  AgentSteerResult,
  ApprovalDecision,
  BtwStartInput,
  BtwStartResult,
  Conversation,
  ConversationSettings,
  CreateConversationInput,
  CreateMessageInput,
  CreateWorkspaceInput,
  FilePreview,
  FileTreeEntry,
  GitStatus,
  GualleraAPI,
  McpServerStatus,
  Message,
  RoleBinding,
  RoleName,
  RigConfig,
  RigConfigPatch,
  RigLifecycleAction,
  RigModel,
  RigRuntimeParams,
  RigSnapshot,
  SessionInfo,
  SnapshotChange,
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
    search: (workspaceId: string, query?: string, limit?: number) =>
      invoke<string[]>(ipcChannels.files.search, workspaceId, query, limit),
  },
  git: {
    status: (workspaceId: string) => invoke<GitStatus>(ipcChannels.git.status, workspaceId),
  },
  window: {
    minimize: () => invoke<void>(ipcChannels.window.minimize),
    toggleMaximize: () => invoke<void>(ipcChannels.window.toggleMaximize),
    close: () => invoke<void>(ipcChannels.window.close),
    zoomIn: () => {
      const next = Math.min(2.2, Math.round((webFrame.getZoomFactor() + 0.1) * 10) / 10)
      webFrame.setZoomFactor(next)
      return next
    },
    zoomOut: () => {
      const next = Math.max(0.6, Math.round((webFrame.getZoomFactor() - 0.1) * 10) / 10)
      webFrame.setZoomFactor(next)
      return next
    },
    resetZoom: () => {
      webFrame.setZoomFactor(1)
      return 1
    },
    setZoomFactor: (factor: number) => {
      const clamped = Math.min(2.2, Math.max(0.6, factor))
      webFrame.setZoomFactor(clamped)
      return clamped
    },
  },
  app: {
    sessionInfo: () => invoke<SessionInfo>(ipcChannels.app.sessionInfo),
  },
  agent: {
    start: (input: AgentStartInput) => invoke<AgentStartResult>(ipcChannels.agent.start, input),
    stop: (conversationId?: string) => invoke<void>(ipcChannels.agent.stop, conversationId),
    steer: (input: AgentSteerInput) => invoke<AgentSteerResult>(ipcChannels.agent.steer, input),
    btw: (input: BtwStartInput) => invoke<BtwStartResult>(ipcChannels.agent.btw, input),
    stopBtw: (btwId?: string) => invoke<void>(ipcChannels.agent.stopBtw, btwId),
    compact: (conversationId: string) => invoke(ipcChannels.agent.compact, conversationId),
    listCommands: () => invoke(ipcChannels.agent.listCommands),
    respondApproval: (input: { approvalId: string; decision: ApprovalDecision; note?: string }) =>
      invoke<void>(ipcChannels.agent.respondApproval, input),
    changes: (conversationId: string) => invoke<SnapshotChange[]>(ipcChannels.agent.changes, conversationId),
    revertFile: (input: { conversationId: string; snapshotId: string }) =>
      invoke<SnapshotChange[]>(ipcChannels.agent.revertFile, input),
    revertTurn: (input: { conversationId: string; turnIndex: number }) =>
      invoke<SnapshotChange[]>(ipcChannels.agent.revertTurn, input),
    onEvent: (callback: (event: AgentEvent) => void) => {
      const listener = (_event: IpcRendererEvent, agentEvent: AgentEvent) => callback(agentEvent)
      ipcRenderer.on(ipcChannels.agent.event, listener)
      return () => {
        ipcRenderer.removeListener(ipcChannels.agent.event, listener)
      }
    },
  },
  artifacts: {
    list: (conversationId: string) => invoke(ipcChannels.artifacts.list, conversationId),
    create: (input: { conversationId: string; title: string; kind: string; content: string }) =>
      invoke(ipcChannels.artifacts.create, input),
    exportFile: (input: { title: string; content: string }) =>
      invoke(ipcChannels.artifacts.exportFile, input),
  },
  terminal: {
    create: (input?: { cwd?: string; cols?: number; rows?: number }) =>
      invoke(ipcChannels.terminal.create, input),
    write: (id: string, data: string) => invoke<void>(ipcChannels.terminal.write, id, data),
    resize: (id: string, cols: number, rows: number) =>
      invoke<void>(ipcChannels.terminal.resize, id, cols, rows),
    close: (id: string) => invoke<void>(ipcChannels.terminal.close, id),
    onData: (callback: (payload: { id: string; data: string }) => void) => {
      const listener = (_event: IpcRendererEvent, payload: { id: string; data: string }) => callback(payload)
      ipcRenderer.on(ipcChannels.terminal.data, listener)
      return () => ipcRenderer.removeListener(ipcChannels.terminal.data, listener)
    },
    onExit: (callback: (payload: { id: string; exitCode: number }) => void) => {
      const listener = (_event: IpcRendererEvent, payload: { id: string; exitCode: number }) => callback(payload)
      ipcRenderer.on(ipcChannels.terminal.exit, listener)
      return () => ipcRenderer.removeListener(ipcChannels.terminal.exit, listener)
    },
  },
  rigs: {
    getSnapshot: () => invoke<RigSnapshot>(ipcChannels.rigs.getSnapshot),
    onSnapshot: (callback: (snapshot: RigSnapshot) => void) => {
      const listener = (_event: IpcRendererEvent, snapshot: RigSnapshot) => callback(snapshot)
      ipcRenderer.on(ipcChannels.rigs.snapshot, listener)
      return () => {
        ipcRenderer.removeListener(ipcChannels.rigs.snapshot, listener)
      }
    },
    listModels: (rigId: string, forceRefresh?: boolean) =>
      invoke<RigModel[]>(ipcChannels.rigs.listModels, rigId, forceRefresh),
    getParams: (rigId: string) => invoke<RigRuntimeParams | null>(ipcChannels.rigs.getParams, rigId),
    applyParams: (rigId: string, params: RigRuntimeParams) =>
      invoke<string>(ipcChannels.rigs.applyParams, rigId, params),
    lifecycle: (rigId: string, action: RigLifecycleAction) =>
      invoke<string>(ipcChannels.rigs.lifecycle, rigId, action),
    logs: (rigId: string, lines?: number) => invoke<string[]>(ipcChannels.rigs.logs, rigId, lines),
    updateConfig: (patch: RigConfigPatch) => invoke<RigConfig>(ipcChannels.rigs.updateConfig, patch),
    setRole: (role: RoleName, binding: RoleBinding) =>
      invoke<RigConfig>(ipcChannels.rigs.setRole, role, binding),
  },
  mcp: {
    list: () => invoke<McpServerStatus[]>(ipcChannels.mcp.list),
    toggle: (serverId: string, enabled: boolean) =>
      invoke<McpServerStatus[]>(ipcChannels.mcp.toggle, serverId, enabled),
    reload: () => invoke<McpServerStatus[]>(ipcChannels.mcp.reload),
  },
}

contextBridge.exposeInMainWorld('guallera', api)

declare global {
  interface Window {
    guallera: GualleraAPI
  }
}
