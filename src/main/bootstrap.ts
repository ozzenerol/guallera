import { basename } from 'node:path'
import type { Conversation, Workspace } from '../shared/types'
import type { Repositories } from './db/repositories'

export interface DefaultState {
  workspace: Workspace
  conversation: Conversation
}

export function ensureDefaultState(
  repositories: Repositories,
  rootPath = process.cwd(),
): DefaultState {
  let workspace = repositories.workspaces.list()[0]
  if (!workspace) {
    workspace = repositories.workspaces.create({
      name: basename(rootPath) || 'Guallera',
      rootPath,
    })
  } else {
    repositories.workspaces.touch(workspace.id)
    workspace = repositories.workspaces.getOrThrow(workspace.id)
  }

  let conversation = repositories.conversations.list(workspace.id)[0]
  if (!conversation) {
    conversation = repositories.conversations.create({ workspaceId: workspace.id })
  }
  return { workspace, conversation }
}
