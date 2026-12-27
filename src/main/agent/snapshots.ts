import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { SnapshotChange, Workspace } from '../../shared/types'
import type { FileSnapshot, Repositories } from '../db/repositories'

const MAX_WORKSPACE_SNAPSHOTS = 400
const MAX_SNAPSHOT_FILE_BYTES = 512 * 1024
const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'out',
  'build',
  'target',
  '.next',
  '.cache',
])

function asBuffer(value: Buffer | string | null): Buffer | null {
  if (value === null) return null
  return Buffer.isBuffer(value) ? value : Buffer.from(value)
}

function equalBytes(left: Buffer | null, right: Buffer | null): boolean {
  if (left === null || right === null) return left === right
  return left.equals(right)
}

function isBinary(value: Buffer): boolean {
  if (value.includes(0)) return true
  const text = value.toString('utf8')
  return Buffer.from(text, 'utf8').equals(value) === false
}

function contentView(value: Buffer | null): { content: string | null; encoding: 'utf8' | 'base64' } {
  if (value === null) return { content: null, encoding: 'utf8' }
  return isBinary(value)
    ? { content: value.toString('base64'), encoding: 'base64' }
    : { content: value.toString('utf8'), encoding: 'utf8' }
}

function insideRoot(rootPath: string, filePath: string): string {
  const absolute = isAbsolute(filePath) ? resolve(filePath) : resolve(rootPath, filePath)
  const rel = relative(rootPath, absolute)
  if (rel === '..' || rel.startsWith(`..${sep}`)) {
    throw new Error(`Path is outside the workspace: ${filePath}`)
  }
  return absolute
}

async function atomicWrite(filePath: string, contents: Buffer): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const temporary = resolve(dirname(filePath), `.guallera-${process.pid}-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, contents)
    await rename(temporary, filePath)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

async function readOptional(filePath: string): Promise<Buffer | null> {
  try {
    return await readFile(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function listFiles(rootPath: string): Promise<string[]> {
  const files: string[] = []
  const walk = async (directory: string): Promise<void> => {
    if (files.length >= MAX_WORKSPACE_SNAPSHOTS) return
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue
      const path = resolve(directory, entry.name)
      if (entry.isDirectory()) {
        await walk(path)
      } else if (entry.isFile()) {
        files.push(path)
        if (files.length >= MAX_WORKSPACE_SNAPSHOTS) return
      }
    }
  }
  await walk(rootPath)
  return files
}

export class SnapshotManager {
  constructor(
    private readonly repositories: Repositories,
    private readonly workspace: Workspace,
  ) {}

  private relativePath(absolutePath: string): string {
    const absolute = insideRoot(this.workspace.rootPath, absolutePath)
    return relative(this.workspace.rootPath, absolute).split(sep).join('/') || '.'
  }

  async capture(conversationId: string, turnIndex: number, absolutePath: string): Promise<FileSnapshot | null> {
    const filePath = this.relativePath(absolutePath)
    const existing = this.repositories.fileSnapshots.listForTurn(conversationId, turnIndex)
      .find((snapshot) => snapshot.filePath === filePath)
    if (existing) return existing
    const absolute = insideRoot(this.workspace.rootPath, absolutePath)
    const before = await readOptional(absolute)
    return this.repositories.fileSnapshots.create({
      conversationId,
      turnIndex,
      filePath,
      existedBefore: before !== null,
      beforeContent: before,
      afterContent: null,
    })
  }

  async captureWorkspace(conversationId: string, turnIndex: number): Promise<void> {
    if (resolve(this.workspace.rootPath) === resolve(join(homedir(), 'projects'))) return
    const files = await listFiles(this.workspace.rootPath)
    const existing = new Set(
      this.repositories.fileSnapshots.listForTurn(conversationId, turnIndex).map((s) => s.filePath),
    )
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i]!
      const filePath = this.relativePath(file)
      if (existing.has(filePath)) continue
      const info = await stat(file).catch(() => null)
      if (info && info.size > MAX_SNAPSHOT_FILE_BYTES) continue
      const absolute = insideRoot(this.workspace.rootPath, file)
      const before = await readOptional(absolute)
      this.repositories.fileSnapshots.create({
        conversationId,
        turnIndex,
        filePath,
        existedBefore: before !== null,
        beforeContent: before,
        afterContent: null,
      })
      existing.add(filePath)
      if (i % 25 === 24) await new Promise<void>((r) => setImmediate(r))
    }
  }

  async markAfter(conversationId: string, turnIndex: number, absolutePath: string): Promise<void> {
    const filePath = this.relativePath(absolutePath)
    const snapshot = this.repositories.fileSnapshots.listForTurn(conversationId, turnIndex)
      .find((item) => item.filePath === filePath)
    if (!snapshot) return
    const absolute = insideRoot(this.workspace.rootPath, absolutePath)
    this.repositories.fileSnapshots.updateAfter(snapshot.id, await readOptional(absolute))
    void conversationId
  }

  async refreshAfter(conversationId: string, turnIndex: number): Promise<void> {
    for (const snapshot of this.repositories.fileSnapshots.listForTurn(conversationId, turnIndex)) {
      const absolute = insideRoot(this.workspace.rootPath, snapshot.filePath)
      const current = await readOptional(absolute)
      if (equalBytes(asBuffer(snapshot.beforeContent), current)) continue
      this.repositories.fileSnapshots.updateAfter(snapshot.id, current)
    }
  }

  async changes(conversationId: string): Promise<SnapshotChange[]> {
    const snapshots = this.repositories.fileSnapshots.listForConversation(conversationId)
    const changes: SnapshotChange[] = []
    for (const snapshot of snapshots) {
      const absolute = insideRoot(this.workspace.rootPath, snapshot.filePath)
      const current = await readOptional(absolute)
      const before = asBuffer(snapshot.beforeContent)
      const beforeView = contentView(before)
      const afterView = contentView(current)
      changes.push({
        id: snapshot.id,
        conversationId: snapshot.conversationId,
        turnIndex: snapshot.turnIndex,
        filePath: snapshot.filePath,
        existedBefore: snapshot.existedBefore,
        changed: !equalBytes(before, current),
        beforeContent: beforeView.content,
        afterContent: afterView.content,
        encoding: afterView.encoding === 'base64' || beforeView.encoding === 'base64' ? 'base64' : 'utf8',
        createdAt: snapshot.createdAt,
      })
    }
    return changes
  }

  private async restore(snapshot: FileSnapshot): Promise<void> {
    const absolute = insideRoot(this.workspace.rootPath, snapshot.filePath)
    if (snapshot.existedBefore) {
      await atomicWrite(absolute, asBuffer(snapshot.beforeContent) ?? Buffer.alloc(0))
    } else {
      await rm(absolute, { force: true })
    }
    this.repositories.fileSnapshots.updateAfter(
      snapshot.id,
      snapshot.existedBefore ? asBuffer(snapshot.beforeContent) : null,
    )
  }

  async revertFile(conversationId: string, snapshotId: string): Promise<SnapshotChange[]> {
    const snapshot = this.repositories.fileSnapshots.get(snapshotId)
    if (!snapshot || snapshot.conversationId !== conversationId) throw new Error('File snapshot not found')
    await this.restore(snapshot)
    return this.changes(conversationId)
  }

  async revertTurn(conversationId: string, turnIndex: number): Promise<SnapshotChange[]> {
    const snapshots = this.repositories.fileSnapshots.listForTurn(conversationId, turnIndex)
    for (const snapshot of [...snapshots].reverse()) await this.restore(snapshot)
    return this.changes(conversationId)
  }
}

export function workspaceForConversation(
  repositories: Repositories,
  conversationId: string,
): Workspace {
  const conversation = repositories.conversations.get(conversationId)
  if (!conversation) throw new Error(`Conversation not found: ${conversationId}`)
  const workspace = repositories.workspaces.get(conversation.workspaceId)
  if (!workspace) throw new Error(`Workspace not found: ${conversation.workspaceId}`)
  return workspace
}

