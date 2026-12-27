import {
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
} from 'electron'
import type {
  AgentStartInput,
  AgentSteerInput,
  ApprovalDecision,
  BtwStartInput,
  ConversationSettings,
  CreateConversationInput,
  CreateMessageInput,
  CreateWorkspaceInput,
  RoleBinding,
  RoleName,
  RigConfigPatch,
  RigLifecycleAction,
  RigRuntimeParams,
} from '../shared/types'
import type { Repositories } from './db/repositories'
import type { AgentLoop } from './agent/loop'
import { listCustomCommands } from './agent/commands'
import type { McpManager } from './mcp/mcpManager'
import type { RigManager } from './rigs/rigManager'
import type { PtyManager } from './terminal/ptyManager'
import { ipcChannels } from './ipcChannels'
import { getGitStatus } from './services/git'
import { readWorkspacePreview, readWorkspaceTree, searchWorkspaceFiles } from './services/files'
import { writeFile } from 'node:fs/promises'

export interface IpcContext {
  repositories: Repositories
  sessionId: string
  dbPath: string
  rigManager?: RigManager
  mcpManager?: McpManager
  agent?: AgentLoop
  ptyManager?: PtyManager
}

export function registerIpc({ repositories, sessionId, dbPath, rigManager, mcpManager, agent, ptyManager }: IpcContext): void {
  ipcMain.handle(ipcChannels.workspaces.list, () => repositories.workspaces.list())
  ipcMain.handle(
    ipcChannels.workspaces.create,
    (_event, input: CreateWorkspaceInput) => repositories.workspaces.create(input),
  )
  ipcMain.handle(ipcChannels.workspaces.touch, (_event, id: string) => {
    repositories.workspaces.touch(id)
  })
  ipcMain.handle(ipcChannels.workspaces.remove, (_event, id: string) => {
    repositories.workspaces.remove(id)
  })
  ipcMain.handle(ipcChannels.workspaces.pickDirectory, async (event) => {
    const options: OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Choose folder',
    }
    const window = browserWindowFor(event)
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle(ipcChannels.conversations.list, (_event, workspaceId: string) =>
    repositories.conversations.list(workspaceId),
  )
  ipcMain.handle(
    ipcChannels.conversations.create,
    (_event, input: CreateConversationInput) => repositories.conversations.create(input),
  )
  ipcMain.handle(ipcChannels.conversations.rename, (_event, id: string, title: string) =>
    repositories.conversations.rename(id, title),
  )
  ipcMain.handle(ipcChannels.conversations.setPinned, (_event, id: string, pinned: boolean) =>
    repositories.conversations.setPinned(id, pinned),
  )
  ipcMain.handle(ipcChannels.conversations.setArchived, (_event, id: string, archived: boolean) =>
    repositories.conversations.setArchived(id, archived),
  )
  ipcMain.handle(ipcChannels.conversations.remove, (_event, id: string) => {
    repositories.conversations.remove(id)
  })
  ipcMain.handle(
    ipcChannels.conversations.updateSettings,
    (_event, id: string, settings: ConversationSettings) => {
      const updated = repositories.conversations.updateSettings(id, settings)
      if (settings.permissionMode !== undefined) {
        agent?.updatePermissionMode(id, updated.permissionMode)
      }
      return updated
    },
  )

  ipcMain.handle(ipcChannels.messages.list, (_event, conversationId: string) =>
    repositories.messages.list(conversationId).map((message) => {
      const toolCalls = repositories.toolCalls.listForMessage(message.id)
      const planCall = [...toolCalls].reverse().find((call) => call.name === 'update_plan')
      const result = planCall?.result as { data?: { steps?: Array<{ title: string; status: string }> } } | null
      return {
        ...message,
        toolCalls,
        ...(result?.data?.steps ? { steps: result.data.steps } : {}),
      }
    }),
  )
  ipcMain.handle(
    ipcChannels.messages.create,
    (_event, input: CreateMessageInput) => repositories.messages.create(input),
  )

  const agentLoop = (): AgentLoop => {
    if (!agent) throw new Error('Agent loop is unavailable')
    return agent
  }
  ipcMain.handle(ipcChannels.agent.start, (_event, input: AgentStartInput) => agentLoop().start(input))
  ipcMain.handle(ipcChannels.agent.stop, (_event, conversationId?: string) => agentLoop().stop(conversationId))
  ipcMain.handle(ipcChannels.agent.steer, (_event, input: AgentSteerInput) => agentLoop().steer(input))
  ipcMain.handle(ipcChannels.agent.btw, (_event, input: BtwStartInput) => agentLoop().btw(input))
  ipcMain.handle(ipcChannels.agent.stopBtw, (_event, btwId?: string) => agentLoop().stopBtw(btwId))
  ipcMain.handle(ipcChannels.agent.compact, (_event, conversationId: string) => agentLoop().compact(conversationId))
  ipcMain.handle(ipcChannels.agent.listCommands, () => listCustomCommands())
  ipcMain.handle(
    ipcChannels.agent.respondApproval,
    (_event, input: { approvalId: string; decision: ApprovalDecision; note?: string }) => {
      agentLoop().respondApproval(input.approvalId, input.decision, input.note)
    },
  )
  ipcMain.handle(ipcChannels.agent.changes, (_event, conversationId: string) => agentLoop().changes(conversationId))
  ipcMain.handle(
    ipcChannels.agent.revertFile,
    (_event, input: { conversationId: string; snapshotId: string }) =>
      agentLoop().revertFile(input.conversationId, input.snapshotId),
  )
  ipcMain.handle(
    ipcChannels.agent.revertTurn,
    (_event, input: { conversationId: string; turnIndex: number }) =>
      agentLoop().revertTurn(input.conversationId, input.turnIndex),
  )

  ipcMain.handle(ipcChannels.files.readTree, (_event, workspaceId: string, relativePath?: string) => {
    const workspace = repositories.workspaces.getOrThrow(workspaceId)
    return readWorkspaceTree(workspace, relativePath)
  })
  ipcMain.handle(
    ipcChannels.files.readPreview,
    (_event, workspaceId: string, relativePath: string) => {
      const workspace = repositories.workspaces.getOrThrow(workspaceId)
      return readWorkspacePreview(workspace, relativePath)
    },
  )
  ipcMain.handle(
    ipcChannels.files.search,
    (_event, workspaceId: string, query?: string, limit?: number) => {
      const workspace = repositories.workspaces.getOrThrow(workspaceId)
      return searchWorkspaceFiles(workspace, query ?? '', limit ?? 16)
    },
  )
  ipcMain.handle(ipcChannels.git.status, async (_event, workspaceId: string) => {
    const workspace = repositories.workspaces.getOrThrow(workspaceId)
    return getGitStatus(workspace)
  })

  ipcMain.handle(ipcChannels.window.minimize, (event) => {
    browserWindowFor(event)?.minimize()
  })
  ipcMain.handle(ipcChannels.window.toggleMaximize, (event) => {
    const window = browserWindowFor(event)
    if (!window) {
      return
    }
    if (window.isMaximized()) {
      window.unmaximize()
    } else {
      window.maximize()
    }
  })
  ipcMain.handle(ipcChannels.window.close, (event) => {
    browserWindowFor(event)?.close()
  })

  const rigs = (): RigManager => {
    if (!rigManager) throw new Error('Rig manager is unavailable')
    return rigManager
  }

  ipcMain.handle(ipcChannels.rigs.getSnapshot, () => rigs().getSnapshot())
  ipcMain.handle(ipcChannels.rigs.listModels, (_event, rigId: string, forceRefresh?: boolean) =>
    rigs().listModels(rigId, forceRefresh),
  )
  ipcMain.handle(ipcChannels.rigs.getParams, (_event, rigId: string) => rigs().getParams(rigId))
  ipcMain.handle(ipcChannels.rigs.applyParams, (_event, rigId: string, params: RigRuntimeParams) =>
    rigs().applyParams(rigId, params),
  )
  ipcMain.handle(ipcChannels.rigs.lifecycle, (_event, rigId: string, action: RigLifecycleAction) =>
    rigs().lifecycle(rigId, action),
  )
  ipcMain.handle(ipcChannels.rigs.logs, (_event, rigId: string, lines?: number) => rigs().logs(rigId, lines))
  ipcMain.handle(ipcChannels.rigs.updateConfig, (_event, patch: RigConfigPatch) => rigs().updateConfig(patch))
  ipcMain.handle(ipcChannels.rigs.setRole, (_event, role: RoleName, binding: RoleBinding) =>
    rigs().setRole(role, binding),
  )

  ipcMain.handle(ipcChannels.app.sessionInfo, () => ({ sessionId, dbPath }))

  ipcMain.handle(ipcChannels.artifacts.list, (_event, conversationId: string) =>
    repositories.artifacts.listForConversation(conversationId),
  )
  ipcMain.handle(
    ipcChannels.artifacts.create,
    (_event, input: { conversationId: string; title: string; kind: string; content: string }) =>
      repositories.artifacts.create(input),
  )
  ipcMain.handle(
    ipcChannels.artifacts.exportFile,
    async (event, input: { title: string; content: string }) => {
      const window = browserWindowFor(event)
      const saveOpts = {
        defaultPath: input.title || 'artifact.md',
        buttonLabel: 'Export',
      }
      const res = window
        ? await dialog.showSaveDialog(window, saveOpts)
        : await dialog.showSaveDialog(saveOpts)
      if (res.canceled || !res.filePath) return null
      await writeFile(res.filePath, input.content, 'utf8')
      return res.filePath
    },
  )

  const pty = (): PtyManager => {
    if (!ptyManager) throw new Error('Terminal manager is unavailable')
    return ptyManager
  }
  ipcMain.handle(
    ipcChannels.terminal.create,
    (_event, input?: { cwd?: string; cols?: number; rows?: number }) => pty().create(input),
  )
  ipcMain.handle(ipcChannels.terminal.write, (_event, id: string, data: string) => {
    pty().write(id, data)
  })
  ipcMain.handle(ipcChannels.terminal.resize, (_event, id: string, cols: number, rows: number) => {
    pty().resize(id, cols, rows)
  })
  ipcMain.handle(ipcChannels.terminal.close, (_event, id: string) => {
    pty().close(id)
  })

  ipcMain.handle(ipcChannels.mcp.list, async () => {
    if (!mcpManager) return []
    await mcpManager.start()
    return mcpManager.listServers()
  })
  ipcMain.handle(ipcChannels.mcp.toggle, async (_event, serverId: string, enabled: boolean) => {
    if (!mcpManager) return []
    return mcpManager.toggleServer(serverId, enabled)
  })
  ipcMain.handle(ipcChannels.mcp.reload, async () => {
    if (!mcpManager) return []
    await mcpManager.reload()
    return mcpManager.listServers()
  })
}

function browserWindowFor(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getFocusedWindow()
}
