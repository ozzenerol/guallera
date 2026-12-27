import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const DATABASE_BUSY_TIMEOUT_MS = 5_000

export function getDatabasePath(): string {
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(configHome, 'guallera', 'guallera.db')
}

export const schemaSql = `
  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root_path TEXT NOT NULL,
    last_opened_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'New conversation',
    pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    orchestrator_rig TEXT NOT NULL DEFAULT 'rig-basalt-01',
    worker_rig TEXT NOT NULL DEFAULT 'mac-splash-01',
    permission_mode TEXT NOT NULL DEFAULT 'full-auto'
      CHECK (permission_mode IN ('ask', 'auto-edit', 'full-auto')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    turn_index INTEGER NOT NULL CHECK (turn_index >= 0),
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
    content_json TEXT NOT NULL,
    thought_text TEXT,
    model_id TEXT,
    rig_id TEXT,
    prompt_tokens INTEGER,
    completion_tokens INTEGER,
    cached_tokens INTEGER,
    prefill_tps REAL,
    decode_tps REAL,
    error_text TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS tool_calls (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    call_id TEXT NOT NULL,
    name TEXT NOT NULL,
    args_json TEXT NOT NULL,
    result_json TEXT,
    status TEXT NOT NULL,
    duration_ms REAL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS file_snapshots (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    turn_index INTEGER NOT NULL CHECK (turn_index >= 0),
    file_path TEXT NOT NULL,
    existed_before INTEGER NOT NULL DEFAULT 1 CHECK (existed_before IN (0, 1)),
    before_content BLOB,
    after_content BLOB,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE INDEX IF NOT EXISTS idx_conversations_workspace
    ON conversations(workspace_id, pinned, updated_at);
  CREATE INDEX IF NOT EXISTS idx_messages_conversation_turn
    ON messages(conversation_id, turn_index, created_at);
  CREATE INDEX IF NOT EXISTS idx_tool_calls_message
    ON tool_calls(message_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_file_snapshots_turn
    ON file_snapshots(conversation_id, turn_index, file_path);
  CREATE INDEX IF NOT EXISTS idx_artifacts_conversation
    ON artifacts(conversation_id, updated_at);
`

export function openDatabase(filename = getDatabasePath()): Database.Database {
  if (filename !== ':memory:') {
    mkdirSync(dirname(filename), { recursive: true })
  }

  const db = new Database(filename, { timeout: DATABASE_BUSY_TIMEOUT_MS })
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma(`busy_timeout = ${DATABASE_BUSY_TIMEOUT_MS}`)
  db.pragma('synchronous = NORMAL')
  db.exec(schemaSql)
  const messageCols = db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>
  if (!messageCols.some((col) => col.name === 'error_text')) {
    db.exec('ALTER TABLE messages ADD COLUMN error_text TEXT')
  }
  return db
}
