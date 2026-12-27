import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import type {
  Artifact,
  Conversation,
  ConversationSettings,
  CreateConversationInput,
  CreateMessageInput,
  CreateWorkspaceInput,
  Message,
  MessageContent,
  PermissionMode,
  ToolCall,
  Workspace,
} from '../../shared/types'

interface WorkspaceRow {
  id: string
  name: string
  root_path: string
  last_opened_at: string
}

interface ConversationRow {
  id: string
  workspace_id: string
  title: string
  pinned: number
  archived: number
  orchestrator_rig: string
  worker_rig: string
  permission_mode: PermissionMode
  created_at: string
  updated_at: string
}

interface MessageRow {
  id: string
  conversation_id: string
  turn_index: number
  role: Message['role']
  content_json: string
  thought_text: string | null
  model_id: string | null
  rig_id: string | null
  prompt_tokens: number | null
  completion_tokens: number | null
  cached_tokens: number | null
  prefill_tps: number | null
  decode_tps: number | null
  ttft_ms: number | null
  error_text: string | null
  created_at: string
}

interface ToolCallRow {
  id: string
  message_id: string
  call_id: string
  name: string
  args_json: string
  result_json: string | null
  status: string
  duration_ms: number | null
  created_at: string
}

interface FileSnapshotRow {
  id: string
  conversation_id: string
  turn_index: number
  file_path: string
  existed_before: number
  before_content: Buffer | string | null
  after_content: Buffer | string | null
  created_at: string
}

interface ArtifactRow {
  id: string
  conversation_id: string
  title: string
  kind: string
  content: string
  created_at: string
  updated_at: string
}

export interface FileSnapshot {
  id: string
  conversationId: string
  turnIndex: number
  filePath: string
  existedBefore: boolean
  beforeContent: Buffer | string | null
  afterContent: Buffer | string | null
  createdAt: string
}

export interface UpdateMessageInput {
  content?: MessageContent
  thoughtText?: string | null
  modelId?: string | null
  rigId?: string | null
  promptTokens?: number | null
  completionTokens?: number | null
  cachedTokens?: number | null
  prefillTps?: number | null
  decodeTps?: number | null
  ttftMs?: number | null
  error?: string | null
}

export interface CreateToolCallInput {
  messageId: string
  callId: string
  name: string
  args: unknown
  result?: unknown
  status: string
  durationMs?: number | null
}

export interface UpdateToolCallInput {
  result?: unknown
  status?: string
  durationMs?: number | null
}

export interface CreateFileSnapshotInput {
  conversationId: string
  turnIndex: number
  filePath: string
  existedBefore: boolean
  beforeContent?: Buffer | string | null
  afterContent?: Buffer | string | null
}

export interface CreateArtifactInput {
  conversationId: string
  title: string
  kind: string
  content: string
}

export type UpdateArtifactInput = Partial<Pick<Artifact, 'title' | 'kind' | 'content'>>

function now(): string {
  return new Date().toISOString()
}

function required(value: string, label: string): string {
  const trimmed = value.trim()
  if (!trimmed) {
    throw new Error(`${label} is required`)
  }
  return trimmed
}

function serializeJson(value: unknown): string {
  const serialized = JSON.stringify(value)
  return serialized === undefined ? 'null' : serialized
}

function parseJson(value: string): unknown {
  return JSON.parse(value) as unknown
}

function messageContent(value: string): MessageContent {
  const parsed = parseJson(value) as Partial<MessageContent> | null
  if (
    !parsed ||
    typeof parsed.text !== 'string' ||
    !Array.isArray(parsed.images) ||
    !parsed.images.every((image) => typeof image === 'string')
  ) {
    throw new Error('Invalid message content JSON')
  }
  return { text: parsed.text, images: [...parsed.images] }
}

function mapWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    name: row.name,
    rootPath: row.root_path,
    lastOpenedAt: row.last_opened_at,
  }
}

function mapConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    pinned: row.pinned === 1,
    archived: row.archived === 1,
    orchestratorRig: row.orchestrator_rig,
    workerRig: row.worker_rig,
    permissionMode: row.permission_mode,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapMessage(row: MessageRow): Message {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    turnIndex: row.turn_index,
    role: row.role,
    content: messageContent(row.content_json),
    thoughtText: row.thought_text,
    modelId: row.model_id,
    rigId: row.rig_id,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    cachedTokens: row.cached_tokens,
    prefillTps: row.prefill_tps,
    decodeTps: row.decode_tps,
    error: row.error_text ?? null,
    createdAt: row.created_at,
  }
}

function mapToolCall(row: ToolCallRow): ToolCall {
  return {
    id: row.id,
    messageId: row.message_id,
    callId: row.call_id,
    name: row.name,
    args: parseJson(row.args_json),
    result: row.result_json === null ? null : parseJson(row.result_json),
    status: row.status,
    durationMs: row.duration_ms,
    createdAt: row.created_at,
  }
}

function mapFileSnapshot(row: FileSnapshotRow): FileSnapshot {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    turnIndex: row.turn_index,
    filePath: row.file_path,
    existedBefore: row.existed_before === 1,
    beforeContent: row.before_content,
    afterContent: row.after_content,
    createdAt: row.created_at,
  }
}

function mapArtifact(row: ArtifactRow): Artifact {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    title: row.title,
    kind: row.kind,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export class WorkspaceRepository {
  constructor(private readonly db: Database.Database) {}

  list(): Workspace[] {
    return this.db
      .prepare<[], WorkspaceRow>('SELECT * FROM workspaces ORDER BY last_opened_at DESC, name ASC')
      .all()
      .map(mapWorkspace)
  }

  get(id: string): Workspace | undefined {
    const row = this.db.prepare<[string], WorkspaceRow>('SELECT * FROM workspaces WHERE id = ?').get(id)
    return row ? mapWorkspace(row) : undefined
  }

  getOrThrow(id: string): Workspace {
    const workspace = this.get(id)
    if (!workspace) {
      throw new Error(`Workspace not found: ${id}`)
    }
    return workspace
  }

  create(input: CreateWorkspaceInput): Workspace {
    const name = required(input.name, 'Workspace name')
    const rootPath = resolve(required(input.rootPath, 'Workspace root path'))
    const workspace: Workspace = {
      id: randomUUID(),
      name,
      rootPath,
      lastOpenedAt: now(),
    }
    this.db
      .prepare<
        [string, string, string, string],
        WorkspaceRow
      >('INSERT INTO workspaces (id, name, root_path, last_opened_at) VALUES (?, ?, ?, ?)')
      .run(workspace.id, workspace.name, workspace.rootPath, workspace.lastOpenedAt)
    return workspace
  }

  touch(id: string): void {
    const result = this.db
      .prepare<[string, string]>('UPDATE workspaces SET last_opened_at = ? WHERE id = ?')
      .run(now(), id)
    if (result.changes === 0) {
      throw new Error(`Workspace not found: ${id}`)
    }
  }

  remove(id: string): void {
    this.db.prepare<[string]>('DELETE FROM workspaces WHERE id = ?').run(id)
  }
}

export class ConversationRepository {
  constructor(private readonly db: Database.Database) {}

  list(workspaceId: string): Conversation[] {
    return this.db
      .prepare<[string], ConversationRow>(
        `SELECT * FROM conversations
         WHERE workspace_id = ?
         ORDER BY pinned DESC, archived ASC, updated_at DESC, created_at DESC`,
      )
      .all(workspaceId)
      .map(mapConversation)
  }

  get(id: string): Conversation | undefined {
    const row = this.db.prepare<[string], ConversationRow>('SELECT * FROM conversations WHERE id = ?').get(id)
    return row ? mapConversation(row) : undefined
  }

  getOrThrow(id: string): Conversation {
    const conversation = this.get(id)
    if (!conversation) {
      throw new Error(`Conversation not found: ${id}`)
    }
    return conversation
  }

  create(input: CreateConversationInput): Conversation {
    const workspaceId = required(input.workspaceId, 'Workspace id')
    const timestamp = now()
    const conversation: Conversation = {
      id: randomUUID(),
      workspaceId,
      title: input.title?.trim() || 'New conversation',
      pinned: false,
      archived: false,
      orchestratorRig: input.orchestratorRig?.trim() || 'rig-basalt-01',
      workerRig: input.workerRig?.trim() || 'mac-splash-01',
      permissionMode: input.permissionMode || 'full-auto',
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    this.db
      .prepare<
        [string, string, string, number, number, string, string, string, string, string],
        ConversationRow
      >(
        `INSERT INTO conversations
          (id, workspace_id, title, pinned, archived, orchestrator_rig, worker_rig,
           permission_mode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        conversation.id,
        conversation.workspaceId,
        conversation.title,
        0,
        0,
        conversation.orchestratorRig,
        conversation.workerRig,
        conversation.permissionMode,
        conversation.createdAt,
        conversation.updatedAt,
      )
    return conversation
  }

  rename(id: string, title: string): Conversation {
    const nextTitle = required(title, 'Conversation title')
    this.update(id, { title: nextTitle })
    return this.getOrThrow(id)
  }

  setPinned(id: string, pinned: boolean): Conversation {
    this.update(id, { pinned })
    return this.getOrThrow(id)
  }

  setArchived(id: string, archived: boolean): Conversation {
    this.update(id, { archived })
    return this.getOrThrow(id)
  }

  remove(id: string): void {
    this.db.prepare<[string]>('DELETE FROM conversations WHERE id = ?').run(id)
  }

  updateSettings(id: string, settings: ConversationSettings): Conversation {
    if (settings.permissionMode !== undefined && !isPermissionMode(settings.permissionMode)) {
      throw new Error(`Invalid permission mode: ${String(settings.permissionMode)}`)
    }
    const current = this.getOrThrow(id)
    this.update(id, {
      orchestratorRig: settings.orchestratorRig ?? current.orchestratorRig,
      workerRig: settings.workerRig ?? current.workerRig,
      permissionMode: settings.permissionMode ?? current.permissionMode,
    })
    return this.getOrThrow(id)
  }

  setWorkspace(id: string, workspaceId: string): Conversation {
    this.getOrThrow(id)
    const timestamp = now()
    this.db
      .prepare<[string, string, string]>(
        'UPDATE conversations SET workspace_id = ?, updated_at = ? WHERE id = ?',
      )
      .run(workspaceId, timestamp, id)
    return this.getOrThrow(id)
  }

  private update(
    id: string,
    values: {
      title?: string
      pinned?: boolean
      archived?: boolean
      orchestratorRig?: string
      workerRig?: string
      permissionMode?: PermissionMode
    },
  ): void {
    const current = this.getOrThrow(id)
    const timestamp = now()
    this.db
      .prepare<
        [string, number, number, string, string, string, string, string],
        ConversationRow
      >(
        `UPDATE conversations SET
          title = ?, pinned = ?, archived = ?, orchestrator_rig = ?, worker_rig = ?,
          permission_mode = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        values.title ?? current.title,
        values.pinned === undefined ? (current.pinned ? 1 : 0) : values.pinned ? 1 : 0,
        values.archived === undefined ? (current.archived ? 1 : 0) : values.archived ? 1 : 0,
        values.orchestratorRig ?? current.orchestratorRig,
        values.workerRig ?? current.workerRig,
        values.permissionMode ?? current.permissionMode,
        timestamp,
        id,
      )
  }
}

export class MessageRepository {
  constructor(private readonly db: Database.Database) {}

  list(conversationId: string): Message[] {
    return this.db
      .prepare<[string], MessageRow>(
        `SELECT * FROM messages
         WHERE conversation_id = ?
         ORDER BY turn_index ASC, created_at ASC, rowid ASC`,
      )
      .all(conversationId)
      .map(mapMessage)
  }

  compactBefore(conversationId: string, keepFromTurnIndex: number, summaryText: string): Message {
    return this.db.transaction((): Message => {
      this.db
        .prepare<[string, number]>(
          'DELETE FROM messages WHERE conversation_id = ? AND turn_index < ?',
        )
        .run(conversationId, keepFromTurnIndex)
      const turnIndex = Math.max(0, keepFromTurnIndex - 1)
      return this.create({
        conversationId,
        turnIndex,
        role: 'system',
        content: { text: summaryText, images: [] },
      })
    })()
  }

  get(id: string): Message | undefined {
    const row = this.db.prepare<[string], MessageRow>('SELECT * FROM messages WHERE id = ?').get(id)
    return row ? mapMessage(row) : undefined
  }

  create(input: CreateMessageInput): Message {
    return this.db.transaction((): Message => {
      const conversationId = required(input.conversationId, 'Conversation id')
      const turnIndex = input.turnIndex ?? this.nextTurnIndex(conversationId)
      if (!Number.isInteger(turnIndex) || turnIndex < 0) {
        throw new Error('Message turn index must be a non-negative integer')
      }
      const content = normalizeMessageContent(input.content)
      const timestamp = now()
      const message: Message = {
        id: randomUUID(),
        conversationId,
        turnIndex,
        role: input.role,
        content,
        thoughtText: input.thoughtText ?? null,
        modelId: input.modelId ?? null,
        rigId: input.rigId ?? null,
        promptTokens: input.promptTokens ?? null,
        completionTokens: input.completionTokens ?? null,
        cachedTokens: input.cachedTokens ?? null,
        prefillTps: input.prefillTps ?? null,
        decodeTps: input.decodeTps ?? null,
        createdAt: timestamp,
      }
      this.db
        .prepare<
          [
            string,
            string,
            number,
            string,
            string,
            string | null,
            string | null,
            string | null,
            number | null,
            number | null,
            number | null,
            number | null,
            number | null,
            string,
          ],
          MessageRow
        >(
          `INSERT INTO messages
            (id, conversation_id, turn_index, role, content_json, thought_text, model_id,
             rig_id, prompt_tokens, completion_tokens, cached_tokens, prefill_tps, decode_tps,
             created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          message.id,
          message.conversationId,
          message.turnIndex,
          message.role,
          JSON.stringify(message.content),
          message.thoughtText,
          message.modelId,
          message.rigId,
          message.promptTokens,
          message.completionTokens,
          message.cachedTokens,
          message.prefillTps,
          message.decodeTps,
          message.createdAt,
        )
      this.db
        .prepare<[string, string]>('UPDATE conversations SET updated_at = ? WHERE id = ?')
        .run(timestamp, conversationId)
      return message
    })()
  }

  update(id: string, input: UpdateMessageInput): Message {
    const current = this.get(id)
    if (!current) throw new Error(`Message not found: ${id}`)
    const content = input.content === undefined ? current.content : normalizeMessageContent(input.content)
    const updated: Message = {
      ...current,
      content,
      thoughtText: input.thoughtText === undefined ? current.thoughtText : input.thoughtText,
      modelId: input.modelId === undefined ? current.modelId : input.modelId,
      rigId: input.rigId === undefined ? current.rigId : input.rigId,
      promptTokens: input.promptTokens === undefined ? current.promptTokens : input.promptTokens,
      completionTokens: input.completionTokens === undefined ? current.completionTokens : input.completionTokens,
      cachedTokens: input.cachedTokens === undefined ? current.cachedTokens : input.cachedTokens,
      prefillTps: input.prefillTps === undefined ? current.prefillTps : input.prefillTps,
      decodeTps: input.decodeTps === undefined ? current.decodeTps : input.decodeTps,
      error: input.error === undefined ? (current.error ?? null) : input.error,
    }
    this.db
      .prepare<
        [
          string,
          string | null,
          string | null,
          string | null,
          number | null,
          number | null,
          number | null,
          number | null,
          number | null,
          string | null,
          string,
        ],
        MessageRow
      >(
        `UPDATE messages SET content_json = ?, thought_text = ?, model_id = ?, rig_id = ?,
          prompt_tokens = ?, completion_tokens = ?, cached_tokens = ?, prefill_tps = ?, decode_tps = ?,
          error_text = ?
         WHERE id = ?`,
      )
      .run(
        JSON.stringify(updated.content),
        updated.thoughtText,
        updated.modelId,
        updated.rigId,
        updated.promptTokens,
        updated.completionTokens,
        updated.cachedTokens,
        updated.prefillTps,
        updated.decodeTps,
        updated.error ?? null,
        id,
      )
    return updated
  }

  private nextTurnIndex(conversationId: string): number {
    const row = this.db
      .prepare<[string], { next_turn: number }>(
        'SELECT COALESCE(MAX(turn_index) + 1, 0) AS next_turn FROM messages WHERE conversation_id = ?',
      )
      .get(conversationId)
    return row?.next_turn ?? 0
  }
}

export class ToolCallRepository {
  constructor(private readonly db: Database.Database) {}

  listForMessage(messageId: string): ToolCall[] {
    return this.db
      .prepare<[string], ToolCallRow>(
        'SELECT * FROM tool_calls WHERE message_id = ? ORDER BY created_at ASC, rowid ASC',
      )
      .all(messageId)
      .map(mapToolCall)
  }

  create(input: CreateToolCallInput): ToolCall {
    const toolCall: ToolCall = {
      id: randomUUID(),
      messageId: required(input.messageId, 'Message id'),
      callId: required(input.callId, 'Tool call id'),
      name: required(input.name, 'Tool name'),
      args: input.args,
      result: input.result === undefined ? null : input.result,
      status: required(input.status, 'Tool call status'),
      durationMs: input.durationMs ?? null,
      createdAt: now(),
    }
    this.db
      .prepare<
        [string, string, string, string, string, string | null, string, number | null, string],
        ToolCallRow
      >(
        `INSERT INTO tool_calls
          (id, message_id, call_id, name, args_json, result_json, status, duration_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        toolCall.id,
        toolCall.messageId,
        toolCall.callId,
        toolCall.name,
        serializeJson(toolCall.args),
        toolCall.result === null ? null : serializeJson(toolCall.result),
        toolCall.status,
        toolCall.durationMs,
        toolCall.createdAt,
      )
    return toolCall
  }

  get(id: string): ToolCall | undefined {
    const row = this.db.prepare<[string], ToolCallRow>('SELECT * FROM tool_calls WHERE id = ?').get(id)
    return row ? mapToolCall(row) : undefined
  }

  update(id: string, input: UpdateToolCallInput): ToolCall {
    const current = this.get(id)
    if (!current) throw new Error(`Tool call not found: ${id}`)
    const result = input.result === undefined ? current.result : input.result
    const status = input.status === undefined ? current.status : required(input.status, 'Tool call status')
    const durationMs = input.durationMs === undefined ? current.durationMs : input.durationMs
    this.db
      .prepare<[string | null, string, number | null, string], ToolCallRow>(
        'UPDATE tool_calls SET result_json = ?, status = ?, duration_ms = ? WHERE id = ?',
      )
      .run(result === null ? null : serializeJson(result), status, durationMs, id)
    return { ...current, result, status, durationMs }
  }
}

export class FileSnapshotRepository {
  constructor(private readonly db: Database.Database) {}

  listForTurn(conversationId: string, turnIndex: number): FileSnapshot[] {
    return this.db
      .prepare<[string, number], FileSnapshotRow>(
        `SELECT * FROM file_snapshots
         WHERE conversation_id = ? AND turn_index = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(conversationId, turnIndex)
      .map(mapFileSnapshot)
  }

  listForConversation(conversationId: string): FileSnapshot[] {
    return this.db
      .prepare<[string], FileSnapshotRow>(
        `SELECT * FROM file_snapshots
         WHERE conversation_id = ?
         ORDER BY turn_index ASC, file_path ASC, created_at ASC, rowid ASC`,
      )
      .all(conversationId)
      .map(mapFileSnapshot)
  }

  get(id: string): FileSnapshot | undefined {
    const row = this.db.prepare<[string], FileSnapshotRow>('SELECT * FROM file_snapshots WHERE id = ?').get(id)
    return row ? mapFileSnapshot(row) : undefined
  }

  updateAfter(id: string, afterContent: Buffer | string | null): FileSnapshot {
    const current = this.get(id)
    if (!current) throw new Error(`File snapshot not found: ${id}`)
    this.db.prepare<[Buffer | string | null, string]>(
      'UPDATE file_snapshots SET after_content = ? WHERE id = ?',
    ).run(afterContent, id)
    return { ...current, afterContent }
  }

  create(input: CreateFileSnapshotInput): FileSnapshot {
    const snapshot: FileSnapshot = {
      id: randomUUID(),
      conversationId: required(input.conversationId, 'Conversation id'),
      turnIndex: input.turnIndex,
      filePath: required(input.filePath, 'File path'),
      existedBefore: input.existedBefore,
      beforeContent: input.beforeContent ?? null,
      afterContent: input.afterContent ?? null,
      createdAt: now(),
    }
    if (!Number.isInteger(snapshot.turnIndex) || snapshot.turnIndex < 0) {
      throw new Error('Snapshot turn index must be a non-negative integer')
    }
    this.db
      .prepare<
        [string, string, number, string, number, Buffer | string | null, Buffer | string | null, string],
        FileSnapshotRow
      >(
        `INSERT INTO file_snapshots
          (id, conversation_id, turn_index, file_path, existed_before, before_content,
           after_content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        snapshot.id,
        snapshot.conversationId,
        snapshot.turnIndex,
        snapshot.filePath,
        snapshot.existedBefore ? 1 : 0,
        snapshot.beforeContent,
        snapshot.afterContent,
        snapshot.createdAt,
      )
    return snapshot
  }
}

export class ArtifactRepository {
  constructor(private readonly db: Database.Database) {}

  listForConversation(conversationId: string): Artifact[] {
    return this.db
      .prepare<[string], ArtifactRow>(
        'SELECT * FROM artifacts WHERE conversation_id = ? ORDER BY updated_at DESC, created_at DESC',
      )
      .all(conversationId)
      .map(mapArtifact)
  }

  get(id: string): Artifact | undefined {
    const row = this.db.prepare<[string], ArtifactRow>('SELECT * FROM artifacts WHERE id = ?').get(id)
    return row ? mapArtifact(row) : undefined
  }

  getOrThrow(id: string): Artifact {
    const artifact = this.get(id)
    if (!artifact) {
      throw new Error(`Artifact not found: ${id}`)
    }
    return artifact
  }

  create(input: CreateArtifactInput): Artifact {
    const timestamp = now()
    const artifact: Artifact = {
      id: randomUUID(),
      conversationId: required(input.conversationId, 'Conversation id'),
      title: required(input.title, 'Artifact title'),
      kind: required(input.kind, 'Artifact kind'),
      content: input.content,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    this.db
      .prepare<[string, string, string, string, string, string, string], ArtifactRow>(
        `INSERT INTO artifacts
          (id, conversation_id, title, kind, content, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        artifact.id,
        artifact.conversationId,
        artifact.title,
        artifact.kind,
        artifact.content,
        artifact.createdAt,
        artifact.updatedAt,
      )
    return artifact
  }

  update(id: string, input: UpdateArtifactInput): Artifact {
    const current = this.getOrThrow(id)
    const artifact: Artifact = {
      ...current,
      title: input.title === undefined ? current.title : required(input.title, 'Artifact title'),
      kind: input.kind === undefined ? current.kind : required(input.kind, 'Artifact kind'),
      content: input.content === undefined ? current.content : input.content,
      updatedAt: now(),
    }
    this.db
      .prepare<[string, string, string, string, string], ArtifactRow>(
        `UPDATE artifacts SET title = ?, kind = ?, content = ?, updated_at = ? WHERE id = ?`,
      )
      .run(artifact.title, artifact.kind, artifact.content, artifact.updatedAt, id)
    return artifact
  }

  remove(id: string): void {
    this.db.prepare<[string]>('DELETE FROM artifacts WHERE id = ?').run(id)
  }
}

export interface Repositories {
  workspaces: WorkspaceRepository
  conversations: ConversationRepository
  messages: MessageRepository
  toolCalls: ToolCallRepository
  fileSnapshots: FileSnapshotRepository
  artifacts: ArtifactRepository
}

export function createRepositories(db: Database.Database): Repositories {
  return {
    workspaces: new WorkspaceRepository(db),
    conversations: new ConversationRepository(db),
    messages: new MessageRepository(db),
    toolCalls: new ToolCallRepository(db),
    fileSnapshots: new FileSnapshotRepository(db),
    artifacts: new ArtifactRepository(db),
  }
}

function isPermissionMode(value: string): value is PermissionMode {
  return value === 'ask' || value === 'auto-edit' || value === 'full-auto'
}

function normalizeMessageContent(content: MessageContent): MessageContent {
  if (!content || typeof content.text !== 'string' || !Array.isArray(content.images)) {
    throw new Error('Message content must contain text and an images array')
  }
  if (!content.images.every((image) => typeof image === 'string')) {
    throw new Error('Message images must be strings')
  }
  return { text: content.text, images: [...content.images] }
}
