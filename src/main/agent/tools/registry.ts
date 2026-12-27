import { editFileTool, readFileTool, writeFileTool } from './files'
import { gitDiffTool, gitStatusTool } from './git'
import { ProcessRegistry, runCommandTool } from './process'
import { globTool, grepTool } from './search'
import type {
  ToolContext,
  ToolDefinition,
  ToolJsonSchema,
  ToolPlanStep,
  ToolPlanStatus,
  ToolProcessInfo,
  ToolResult,
} from './types'
import {
  failureResult,
  isRecord,
  optionalArray,
  requiredString,
  throwIfAborted,
} from './utils'

const PLAN_STATUSES: readonly ToolPlanStatus[] = ['pending', 'active', 'done', 'error', 'running']

const objectSchema = (
  properties: Record<string, ToolJsonSchema> = {},
  required: readonly string[] = [],
): ToolJsonSchema => ({ type: 'object', properties, required, additionalProperties: false })

/** Stable schemas are also used for runtime argument validation. */
export const TOOL_DEFINITIONS = [
  {
    name: 'read_file',
    description: 'Read a workspace file with one-based line numbers and bounded line ranges.',
    inputSchema: objectSchema({
      path: { type: 'string', minLength: 1 },
      start_line: { type: 'integer', minimum: 1, default: 1 },
      end_line: { type: 'integer', minimum: 1 },
      offset: { type: 'integer', minimum: 1 },
      limit: { type: 'integer', minimum: 1, maximum: 800 },
    }, ['path']),
  },
  {
    name: 'write_file',
    description: 'Atomically write a UTF-8 file with an overwrite guard.',
    inputSchema: objectSchema({
      path: { type: 'string', minLength: 1 },
      content: { type: 'string' },
      overwrite: { type: 'boolean', default: false },
      expectedContent: { type: 'string' },
    }, ['path', 'content']),
  },
  {
    name: 'edit_file',
    description: 'Apply exact, unique, non-overlapping edits atomically.',
    inputSchema: objectSchema({
      path: { type: 'string', minLength: 1 },
      edits: {
        type: 'array',
        minItems: 1,
        maxItems: 100,
        items: {
          ...objectSchema({
            target: { type: 'string', minLength: 1 },
            replacement: { type: 'string' },
            oldString: { type: 'string', minLength: 1 },
            newString: { type: 'string' },
          }),
          anyOf: [
            { type: 'object', required: ['target', 'replacement'], additionalProperties: true },
            { type: 'object', required: ['oldString', 'newString'], additionalProperties: true },
          ],
        },
      },
    }, ['path', 'edits']),
  },
  {
    name: 'glob',
    description: 'Find workspace files matching a glob, ignoring .git and node_modules.',
    inputSchema: objectSchema({
      pattern: { type: 'string', minLength: 1 },
      path: { type: 'string' },
      cwd: { type: 'string' },
      maxResults: { type: 'integer', minimum: 1, maximum: 500, default: 200 },
      max_results: { type: 'integer', minimum: 1, maximum: 500, default: 200 },
    }, ['pattern']),
  },
  {
    name: 'grep',
    description: 'Search files with ripgrep JSON output and a JavaScript fallback.',
    inputSchema: objectSchema({
      pattern: { type: 'string' },
      path: { type: 'string' },
      glob: { type: 'string' },
      maxResults: { type: 'integer', minimum: 1, maximum: 500, default: 200 },
      max_results: { type: 'integer', minimum: 1, maximum: 500, default: 200 },
      caseSensitive: { type: 'boolean', default: true },
      fixedStrings: { type: 'boolean', default: false },
    }, ['pattern']),
  },
  {
    name: 'run_command',
    description: 'Run a shell command with streaming output, timeout, abort, and background support.',
    inputSchema: objectSchema({
      command: { type: 'string', minLength: 1 },
      cwd: { type: 'string' },
      timeout: { type: 'integer', minimum: 0, maximum: 3_600_000, default: 120_000 },
      timeout_ms: { type: 'integer', minimum: 0, maximum: 3_600_000, default: 120_000 },
      background: { type: 'boolean', default: false },
    }, ['command']),
  },
  {
    name: 'git_status',
    description: 'Return bounded porcelain git status for the workspace.',
    inputSchema: objectSchema(),
  },
  {
    name: 'git_diff',
    description: 'Return a bounded git diff, optionally staged or path-limited.',
    inputSchema: objectSchema({
      path: { type: 'string' },
      staged: { type: 'boolean', default: false },
      context: { type: 'integer', minimum: 0, maximum: 20, default: 3 },
    }),
  },
  {
    name: 'update_plan',
    description: 'Replace the current plan and notify the loop callback.',
    inputSchema: objectSchema({
      steps: {
        type: 'array',
        maxItems: 100,
        items: objectSchema({
          title: { type: 'string', minLength: 1, maxLength: 500 },
          status: { type: 'string', enum: PLAN_STATUSES, default: 'pending' },
        }, ['title']),
      },
    }, ['steps']),
  },
  {
    name: 'spawn_subagent',
    description: 'Delegate a scoped subtask to a child agent. Omit target_rig to use the default worker rig, or pass "worker", "orchestrator", "rig-basalt-01", or "mac-splash-01".',
    inputSchema: objectSchema({
      role: { type: 'string', minLength: 1, maxLength: 120 },
      target_rig: { type: 'string', minLength: 1, maxLength: 120 },
      prompt: { type: 'string', minLength: 1 },
      read_only: { type: 'boolean', default: false },
    }, ['role', 'prompt']),
  },
  {
    name: 'create_workspace',
    description: 'Create and switch to a new dedicated workspace folder (default ~/projects/<slug>) for a new project, app, or game.',
    inputSchema: objectSchema({
      name: { type: 'string', minLength: 1, maxLength: 120 },
      path: { type: 'string', minLength: 1, maxLength: 500 },
    }, ['name']),
  },
  {
    name: 'web_search',
    description: 'Search the web using the local SearXNG instance and return titles, URLs, and snippets.',
    inputSchema: objectSchema({
      query: { type: 'string', minLength: 1, maxLength: 500 },
      categories: { type: 'string', maxLength: 100 },
      time_range: { type: 'string', enum: ['day', 'month', 'year'] },
      max_results: { type: 'integer', minimum: 1, maximum: 20, default: 8 },
    }, ['query']),
  },
] as const satisfies readonly ToolDefinition[]

export interface PlanData {
  steps: ToolPlanStep[]
}

export class ToolRegistry {
  private readonly processes = new ProcessRegistry()

  readonly definitions: ToolDefinition[] = [...TOOL_DEFINITIONS]

  async execute<T = unknown>(
    name: string,
    args: unknown,
    context: ToolContext,
  ): Promise<ToolResult<T>> {
    const definition = TOOL_DEFINITIONS.find((candidate) => candidate.name === name)
    if (!definition) {
      return failureResult<T>(`Unknown tool: ${name}`)
    }
    try {
      throwIfAborted(context.signal)
      const normalized = normalizeArgs(args, definition.name)
      validateSchema(definition.inputSchema, normalized, 'args')
      let result: ToolResult<unknown>
      switch (definition.name) {
        case 'read_file':
          result = await readFileTool(normalized, context)
          break
        case 'write_file':
          result = await writeFileTool(normalized, context)
          break
        case 'edit_file':
          result = await editFileTool(normalized, context)
          break
        case 'glob':
          result = await globTool(normalized, context)
          break
        case 'grep':
          result = await grepTool(normalized, context)
          break
        case 'run_command':
          result = await runCommandTool(normalized, context, this.processes)
          break
        case 'git_status':
          result = await gitStatusTool(normalized, context)
          break
        case 'git_diff':
          result = await gitDiffTool(normalized, context)
          break
        case 'update_plan':
          result = await updatePlanTool(normalized, context)
          break
        case 'spawn_subagent':
          result = await spawnSubagentTool(normalized, context)
          break
        case 'create_workspace':
          if (!context.onCreateWorkspace) {
            result = failureResult('create_workspace is unavailable in this context')
            break
          }
          result = await context.onCreateWorkspace({
            name: requiredString(normalized, 'name'),
            path: typeof normalized.path === 'string' ? normalized.path : undefined,
          })
          break
        case 'web_search':
          if (!context.onWebSearch) {
            result = failureResult('web_search is unavailable in this context')
            break
          }
          result = await context.onWebSearch({
            query: requiredString(normalized, 'query'),
            categories: typeof normalized.categories === 'string' ? normalized.categories : undefined,
            time_range: typeof normalized.time_range === 'string' ? normalized.time_range : undefined,
            max_results: typeof normalized.max_results === 'number' ? normalized.max_results : undefined,
          })
          break
      }
      return result as ToolResult<T>
    } catch (error) {
      return failureResult<T>(error)
    }
  }

  listProcesses(): ToolProcessInfo[] {
    return this.processes.list()
  }

  getProcess(id: string): ToolProcessInfo | null {
    return this.processes.get(id)
  }

  killProcess(id: string, signal: NodeJS.Signals = 'SIGTERM'): boolean {
    return this.processes.kill(id, signal)
  }

  killAllProcesses(signal: NodeJS.Signals = 'SIGTERM'): number {
    return this.processes.killAll(signal)
  }
}

export async function updatePlanTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult<PlanData>> {
  const rawSteps = optionalArray(args, 'steps', [], 100)
  const steps: ToolPlanStep[] = rawSteps.map((value, index) => {
    if (!isRecord(value)) {
      throw new Error(`steps[${index}] must be an object`)
    }
    const title = requiredString(value, 'title')
    const status = value.status === undefined ? 'pending' : value.status
    if (typeof status !== 'string' || !PLAN_STATUSES.includes(status as ToolPlanStatus)) {
      throw new Error(`steps[${index}].status is invalid`)
    }
    return { title, status: status as ToolPlanStatus }
  })
  if (context.onPlan) {
    await context.onPlan(steps.map((step) => ({ ...step })))
  }
  const data: PlanData = { steps }
  const content = steps.length === 0
    ? 'Plan cleared'
    : steps.map((step, index) => `${index + 1}. [${step.status}] ${step.title}`).join('\n')
  return { content, success: true, data }
}

async function spawnSubagentTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult> {
  if (!context.onSubagent) {
    return failureResult('Subagent execution is not available in this context')
  }
  const role = requiredString(args, 'role')
  const prompt = requiredString(args, 'prompt')
  const targetRig = typeof args.target_rig === 'string' && args.target_rig.trim()
    ? args.target_rig.trim()
    : undefined
  const readOnly = args.read_only === true
  return context.onSubagent({ role, targetRig, prompt, readOnly })
}

function normalizeArgs(args: unknown, name: string): Record<string, unknown> {
  if (args === undefined || args === null) return {}
  if (!isRecord(args)) throw new Error('Tool arguments must be an object')
  const normalized: Record<string, unknown> = { ...args }
  const alias = (from: string, to: string): void => {
    if (normalized[from] !== undefined && normalized[to] === undefined) normalized[to] = normalized[from]
    delete normalized[from]
  }
  if (name === 'read_file' || name === 'write_file' || name === 'edit_file') {
    alias('file_path', 'path')
    alias('filePath', 'path')
    alias('filepath', 'path')
  }
  if (name === 'read_file') {
    alias('start_line', 'offset')
    alias('startLine', 'offset')
    alias('endLine', 'end_line')
    if (normalized.end_line !== undefined) {
      const end = normalized.end_line
      const start = typeof normalized.offset === 'number' ? normalized.offset : 1
      if (typeof end !== 'number' || !Number.isInteger(end) || end < start) {
        throw new Error('end_line must be an integer greater than or equal to start_line')
      }
      normalized.limit = Math.min(800, end - start + 1)
      delete normalized.end_line
    }
  }
  if (name === 'edit_file') {
    // Allow flat single-edit calls ({ path, target, replacement } or { path, old_string, new_string })
    if (!Array.isArray(normalized.edits)) {
      const target = normalized.target ?? normalized.oldString ?? normalized.old_string
      const replacement = normalized.replacement ?? normalized.newString ?? normalized.new_string
      if (typeof target === 'string' && typeof replacement === 'string') {
        normalized.edits = [{ oldString: target, newString: replacement }]
        delete normalized.target
        delete normalized.replacement
        delete normalized.oldString
        delete normalized.newString
        delete normalized.old_string
        delete normalized.new_string
      }
    }
    if (Array.isArray(normalized.edits)) {
      normalized.edits = normalized.edits.map((value) => {
        if (!isRecord(value)) return value
        const edit = { ...value }
        if (edit.target !== undefined && edit.oldString === undefined) edit.oldString = edit.target
        if (edit.old_string !== undefined && edit.oldString === undefined) edit.oldString = edit.old_string
        if (edit.replacement !== undefined && edit.newString === undefined) edit.newString = edit.replacement
        if (edit.new_string !== undefined && edit.newString === undefined) edit.newString = edit.new_string
        delete edit.target
        delete edit.replacement
        delete edit.old_string
        delete edit.new_string
        return edit
      })
    }
  }
  if (name === 'glob') {
    alias('cwd', 'path')
    alias('directory', 'path')
    alias('max_results', 'maxResults')
  }
  if (name === 'grep') {
    alias('query', 'pattern')
    alias('max_results', 'maxResults')
    alias('case_sensitive', 'caseSensitive')
    alias('fixed_strings', 'fixedStrings')
  }
  if (name === 'run_command') {
    alias('cmd', 'command')
    alias('timeout_ms', 'timeout')
  }
  if (name === 'update_plan' && Array.isArray(normalized.steps)) {
    normalized.steps = normalized.steps.map((value) => {
      if (!isRecord(value)) return value
      const step = { ...value }
      if (step.status === 'in_progress') step.status = 'active'
      else if (step.status === 'completed') step.status = 'done'
      else if (step.status === 'failed') step.status = 'error'
      else if (step.status === 'skipped') step.status = 'done'
      return step
    })
  }
  // Strip harmless unknown extra keys (e.g. explanation/reason emitted by local models)
  const def = TOOL_DEFINITIONS.find((candidate) => candidate.name === name)
  if (def && def.inputSchema.properties) {
    const allowed = new Set(Object.keys(def.inputSchema.properties))
    for (const key of Object.keys(normalized)) {
      if (!allowed.has(key)) delete normalized[key]
    }
  }
  return normalized
}

function validateSchema(schema: ToolJsonSchema, value: unknown, path: string): void {
  if (schema.anyOf) {
    let matched = false
    for (const candidate of schema.anyOf) {
      try {
        validateSchema(candidate, value, path)
        matched = true
        break
      } catch {
        // Try the next alternative.
      }
    }
    if (!matched) {
      throw new Error(`${path} does not match any allowed shape`)
    }
  }
  if (schema.enum && !schema.enum.some((candidate) => candidate === value)) {
    throw new Error(`${path} must be one of the allowed values`)
  }
  if (schema.type === 'object') {
    if (!isRecord(value)) {
      throw new Error(`${path} must be an object`)
    }
    for (const required of schema.required ?? []) {
      if (!(required in value)) {
        throw new Error(`${path}.${required} is required`)
      }
    }
    const properties = schema.properties ?? {}
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in properties)) {
          throw new Error(`${path}.${key} is not allowed`)
        }
      }
    }
    for (const [key, child] of Object.entries(properties)) {
      if (key in value) {
        validateSchema(child, value[key], `${path}.${key}`)
      }
    }
    return
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) {
      throw new Error(`${path} must be an array`)
    }
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      throw new Error(`${path} must contain at least ${schema.minItems} items`)
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      throw new Error(`${path} must contain at most ${schema.maxItems} items`)
    }
    if (schema.items) {
      value.forEach((item, index) => validateSchema(schema.items!, item, `${path}[${index}]`))
    }
    return
  }
  if (schema.type === 'string') {
    if (typeof value !== 'string') {
      throw new Error(`${path} must be a string`)
    }
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      throw new Error(`${path} must contain at least ${schema.minLength} characters`)
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      throw new Error(`${path} must contain at most ${schema.maxLength} characters`)
    }
    return
  }
  if (schema.type === 'integer' || schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) ||
      (schema.type === 'integer' && !Number.isInteger(value))) {
      throw new Error(`${path} must be ${schema.type === 'integer' ? 'an integer' : 'a number'}`)
    }
    if (schema.minimum !== undefined && value < schema.minimum) {
      throw new Error(`${path} must be at least ${schema.minimum}`)
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      throw new Error(`${path} must be at most ${schema.maximum}`)
    }
    return
  }
  if (schema.type === 'boolean' && typeof value !== 'boolean') {
    throw new Error(`${path} must be a boolean`)
  }
  if (schema.type === 'null' && value !== null) {
    throw new Error(`${path} must be null`)
  }
}
