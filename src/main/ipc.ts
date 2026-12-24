import {
  BrowserWindow,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
} from 'electron'
import type {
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
import type { RigManager } from './rigs/rigManager'
import { ipcChannels } from './ipcChannels'
import { getGitStatus } from './services/git'
import { readWorkspacePreview, readWorkspaceTree } from './services/files'

export interface IpcContext {
  repositories: Repositories
  sessionId: string
  dbPath: string
  rigManager?: RigManager
}

export function registerIpc({ repositories, sessionId, dbPath, rigManager }: IpcContext): void {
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
    (_event, id: string, settings: ConversationSettings) =>
      repositories.conversations.updateSettings(id, settings),
  )

  ipcMain.handle(ipcChannels.messages.list, (_event, conversationId: string) =>
    repositories.messages.list(conversationId),
  )
  ipcMain.handle(
    ipcChannels.messages.create,
    (_event, input: CreateMessageInput) => repositories.messages.create(input),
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
}

function browserWindowFor(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getFocusedWindow()
}
