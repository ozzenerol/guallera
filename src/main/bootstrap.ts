import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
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
  const isGualleraSource = rootPath === '/home/dev/projects/guallera' || basename(rootPath) === 'guallera'
  const fallbackRoot = join(homedir(), 'projects')
  const initialRoot = isGualleraSource ? fallbackRoot : rootPath
  let workspace = repositories.workspaces.list()[0]
  if (!workspace) {
    if (isGualleraSource) mkdirSync(initialRoot, { recursive: true })
    workspace = repositories.workspaces.create({
      name: basename(initialRoot) || 'Projects',
      rootPath: initialRoot,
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
