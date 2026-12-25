export interface ToolWorkspace {
  id?: string
  name?: string
  rootPath: string
}

export type ToolPlanStatus = 'pending' | 'active' | 'done' | 'error' | 'running'

export interface ToolPlanStep {
  title: string
  status: ToolPlanStatus
}

export interface ToolOutputChunk {
  processId: string
  stream: 'stdout' | 'stderr'
  data: string
}

export interface ToolProcessInfo {
  id: string
  pid: number | null
  command: string
  cwd: string
  background: boolean
  status: 'running' | 'exited'
  startedAt: string
  exitCode: number | null
  signal: string | null
  timedOut: boolean
  aborted: boolean
}

export interface SubagentRequest {
  role: string
  targetRig?: string
  prompt: string
  readOnly?: boolean
}

export interface ToolContextBase {
  conversationId: string
  turnIndex: number
  signal: AbortSignal
  onSnapshot?: (absolutePath: string) => void | Promise<void>
  onPlan?: (steps: ToolPlanStep[]) => void | Promise<void>
  onOutput?: (chunk: ToolOutputChunk) => void | Promise<void>
  onProcessRegistered?: (process: ToolProcessInfo) => void | Promise<void>
  onProcessExited?: (process: ToolProcessInfo) => void | Promise<void>
  onSubagent?: (request: SubagentRequest) => Promise<ToolResult>
  onCreateWorkspace?: (input: { name: string; path?: string }) => Promise<ToolResult>
  onWebSearch?: (input: { query: string; categories?: string; time_range?: string; max_results?: number }) => Promise<ToolResult>
}

/**
 * A context can be built from either a workspace object or a root path. The
 * optional root override is useful for callers that keep workspace metadata
 * separately from the agent loop.
 */
export type ToolContext = ToolContextBase &
  (
    | { workspace: ToolWorkspace; workspaceRoot?: string }
    | { workspace?: ToolWorkspace; workspaceRoot: string }
  )

export interface ToolResult<T = unknown> {
  content: string
  success: boolean
  data?: T
  error?: string
  truncated?: boolean
}

export type ToolName =
  | 'read_file'
  | 'write_file'
  | 'edit_file'
  | 'glob'
  | 'grep'
  | 'run_command'
  | 'git_status'
  | 'git_diff'
  | 'update_plan'
  | 'spawn_subagent'
  | 'create_workspace'
  | 'web_search'

export interface ToolJsonSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null'
  description?: string
  properties?: Record<string, ToolJsonSchema>
  required?: readonly string[]
  additionalProperties?: boolean
  items?: ToolJsonSchema
  anyOf?: readonly ToolJsonSchema[]
  enum?: readonly (string | number | boolean | null)[]
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  minLength?: number
  maxLength?: number
  default?: unknown
}

export interface ToolDefinition {
  name: ToolName
  description: string
  inputSchema: ToolJsonSchema
}
