import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { McpConfig, McpServerConfig, McpServerStatus, McpToolSummary } from '../../shared/types'
import type { ToolResult } from '../agent/tools/types'

const PROTOCOL_VERSION = '2024-11-05'
const REQUEST_TIMEOUT_MS = 45_000
const INIT_TIMEOUT_MS = 25_000

export interface McpRegisteredTool {
  qualifiedName: string
  serverId: string
  toolName: string
  description: string
  inputSchema: Record<string, unknown>
}

interface PendingRpc {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

interface JsonRpcResponse {
  jsonrpc?: string
  id?: number | string | null
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

function defaultConfigPath(): string {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'guallera', 'mcp.json')
}

export function defaultMcpConfig(): McpConfig {
  const isMac = process.platform === 'darwin'
  const pcSsh = process.env.LLM_DECK_PC_SSH || 'dev@192.168.1.169'
  return {
    servers: {
      'iris-rag': {
        command: isMac
          ? ['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', pcSsh, '/usr/bin/python3', '/home/dev/projects/iris-ft/rag/mcp_server.py']
          : ['/usr/bin/python3', '/home/dev/projects/iris-ft/rag/mcp_server.py'],
        enabled: true,
      },
      searxng: {
        command: ['npx', '-y', 'mcp-searxng@2.12.0'],
        env: {
          SEARXNG_URL: 'http://192.168.1.142:8080',
        },
        enabled: true,
      },
    },
  }
}

function sanitizeIdent(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'tool'
}

class StdioMcpClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private nextId = 1
  private buffer = ''
  private stderrTail = ''
  private readonly pending = new Map<number, PendingRpc>()
  private tools: McpRegisteredTool[] = []
  private connected = false
  private lastError: string | null = null

  constructor(
    readonly serverId: string,
    private readonly config: McpServerConfig,
  ) {}

  get isConnected(): boolean {
    return this.connected && this.child !== null && this.child.exitCode === null
  }

  get error(): string | null {
    return this.lastError
  }

  getTools(): McpRegisteredTool[] {
    return this.tools
  }

  async connect(): Promise<void> {
    this.close()
    this.lastError = null
    const [exe, ...args] = this.config.command
    if (!exe) {
      this.lastError = 'Empty command'
      throw new Error(`MCP server "${this.serverId}" has no command`)
    }
    const extraPath = ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin')]
    const currentPath = process.env.PATH || ''
    const mergedPath = [...extraPath, ...currentPath.split(':').filter(Boolean)]
      .filter((entry, idx, arr) => arr.indexOf(entry) === idx)
      .join(':')
    const child = spawn(exe, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PATH: mergedPath,
        ...(this.config.env ?? {}),
      },
    })
    this.child = child
    this.buffer = ''
    this.stderrTail = ''

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.onStdout(chunk))

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000)
    })

    child.on('error', (error) => {
      this.connected = false
      this.lastError = error.message
      this.rejectAll(new Error(`MCP server "${this.serverId}" spawn error: ${error.message}`))
    })

    child.on('exit', (code, signal) => {
      this.connected = false
      if (this.child === child) this.child = null
      const detail = this.stderrTail.trim() ? ` (${this.stderrTail.trim().slice(-240)})` : ''
      const reason = `MCP server "${this.serverId}" exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})${detail}`
      if (!this.lastError && code !== 0) this.lastError = reason
      this.rejectAll(new Error(reason))
    })

    try {
      await this.request(
        'initialize',
        {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: 'guallera', version: '0.1.0' },
        },
        INIT_TIMEOUT_MS,
      )
      this.notify('notifications/initialized', {})
      const listed = (await this.request('tools/list', {}, INIT_TIMEOUT_MS)) as {
        tools?: Array<{
          name?: string
          description?: string
          inputSchema?: Record<string, unknown>
        }>
      }
      const serverSlug = sanitizeIdent(this.serverId)
      this.tools = (listed?.tools ?? [])
        .filter((tool): tool is { name: string; description?: string; inputSchema?: Record<string, unknown> } =>
          typeof tool?.name === 'string' && tool.name.length > 0,
        )
        .map((tool) => ({
          qualifiedName: `mcp__${serverSlug}__${sanitizeIdent(tool.name)}`,
          serverId: this.serverId,
          toolName: tool.name,
          description: `[MCP ${this.serverId}] ${tool.description || tool.name}`,
          inputSchema:
            tool.inputSchema && typeof tool.inputSchema === 'object'
              ? tool.inputSchema
              : { type: 'object', properties: {} },
        }))
      this.connected = true
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.close()
      throw error
    }
  }

  async callTool(
    toolName: string,
    args: unknown,
    signal?: AbortSignal,
  ): Promise<ToolResult> {
    if (!this.isConnected) {
      await this.connect()
    }
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    const result = (await this.request(
      'tools/call',
      { name: toolName, arguments: safeArgs },
      REQUEST_TIMEOUT_MS,
      signal,
    )) as {
      content?: Array<{ type?: string; text?: string; data?: string; mimeType?: string; resource?: { text?: string; uri?: string } }>
      isError?: boolean
    }
    const parts: string[] = []
    for (const block of result?.content ?? []) {
      if (block.type === 'text' && typeof block.text === 'string') {
        parts.push(block.text)
      } else if (block.type === 'resource' && block.resource?.text) {
        parts.push(block.resource.text)
      } else if (block.type === 'image') {
        parts.push(`[image ${block.mimeType ?? 'binary'}]`)
      } else {
        parts.push(JSON.stringify(block))
      }
    }
    const text = parts.join('\n').trim() || JSON.stringify(result)
    const isError = result?.isError === true
    return {
      success: !isError,
      content: text,
      ...(isError ? { error: text } : {}),
      data: result,
    }
  }

  close(): void {
    this.connected = false
    this.rejectAll(new Error(`MCP server "${this.serverId}" closed`))
    if (this.child) {
      const proc = this.child
      this.child = null
      try {
        proc.stdin.end()
        proc.kill('SIGTERM')
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  private notify(method: string, params?: Record<string, unknown>): void {
    if (!this.child || this.child.exitCode !== null) return
    const payload = JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) })
    this.child.stdin.write(`${payload}\n`)
  }

  private request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!this.child || this.child.exitCode !== null) {
      return Promise.reject(new Error(`MCP server "${this.serverId}" is not running`))
    }
    if (signal?.aborted) {
      return Promise.reject(new DOMException('The operation was aborted', 'AbortError'))
    }
    const id = this.nextId++
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params })
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      }
      const timer = setTimeout(() => {
        this.pending.delete(id)
        cleanup()
        reject(new Error(`MCP "${this.serverId}" request "${method}" timed out after ${timeoutMs}ms`))
      }, timeoutMs)

      const onAbort = () => {
        const entry = this.pending.get(id)
        if (!entry) return
        this.pending.delete(id)
        clearTimeout(entry.timer)
        reject(new DOMException('The operation was aborted', 'AbortError'))
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true })

      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          cleanup()
          resolve(value)
        },
        reject: (err) => {
          clearTimeout(timer)
          cleanup()
          reject(err)
        },
        timer,
      })

      try {
        this.child!.stdin.write(`${payload}\n`)
      } catch (error) {
        this.pending.delete(id)
        clearTimeout(timer)
        cleanup()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk
    while (this.buffer.length > 0) {
      // Handle optional LSP-style Content-Length framing if a server uses it
      if (this.buffer.startsWith('Content-Length:')) {
        const headerEnd = this.buffer.indexOf('\r\n\r\n')
        if (headerEnd < 0) break
        const header = this.buffer.slice(0, headerEnd)
        const match = /Content-Length:\s*(\d+)/i.exec(header)
        const length = match ? Number(match[1]) : 0
        const bodyStart = headerEnd + 4
        if (Buffer.byteLength(this.buffer.slice(bodyStart), 'utf8') < length) break
        const body = this.buffer.slice(bodyStart, bodyStart + length)
        this.buffer = this.buffer.slice(bodyStart + length)
        this.handleLine(body)
        continue
      }
      const newline = this.buffer.indexOf('\n')
      if (newline < 0) break
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line) this.handleLine(line)
    }
  }

  private handleLine(line: string): void {
    let parsed: JsonRpcResponse
    try {
      parsed = JSON.parse(line) as JsonRpcResponse
    } catch {
      return
    }
    if (parsed.id == null) return
    const id = typeof parsed.id === 'number' ? parsed.id : Number(parsed.id)
    const entry = this.pending.get(id)
    if (!entry) return
    this.pending.delete(id)
    if (parsed.error) {
      entry.reject(new Error(parsed.error.message || `MCP error ${parsed.error.code ?? ''}`.trim()))
    } else {
      entry.resolve(parsed.result)
    }
  }

  private rejectAll(error: Error): void {
    for (const [id, entry] of [...this.pending]) {
      this.pending.delete(id)
      entry.reject(error)
    }
  }
}

export class McpManager {
  private readonly configPath: string
  private config: McpConfig = defaultMcpConfig()
  private readonly clients = new Map<string, StdioMcpClient>()
  private readonly onChange?: () => void
  private initPromise: Promise<void> | null = null

  constructor(options: { configPath?: string; onChange?: () => void } = {}) {
    this.configPath = options.configPath ?? defaultConfigPath()
    this.onChange = options.onChange
  }

  async start(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.reload()
    }
    return this.initPromise
  }

  async reload(): Promise<void> {
    await this.loadConfig()
    for (const client of this.clients.values()) client.close()
    this.clients.clear()

    const entries = Object.entries(this.config.servers)
    await Promise.all(
      entries.map(async ([id, cfg]) => {
        const client = new StdioMcpClient(id, cfg)
        this.clients.set(id, client)
        if (!cfg.enabled) return
        try {
          await client.connect()
        } catch {
          // Error is recorded on client.error; do not block other servers
        }
      }),
    )
    this.onChange?.()
  }

  async toggleServer(serverId: string, enabled: boolean): Promise<McpServerStatus[]> {
    const existing = this.config.servers[serverId]
    if (!existing) throw new Error(`Unknown MCP server: ${serverId}`)
    existing.enabled = enabled
    await this.saveConfig()
    const client = this.clients.get(serverId)
    if (enabled) {
      const target = client ?? new StdioMcpClient(serverId, existing)
      this.clients.set(serverId, target)
      try {
        await target.connect()
      } catch {
        // Error captured on client
      }
    } else {
      client?.close()
    }
    this.onChange?.()
    return this.listServers()
  }

  listServers(): McpServerStatus[] {
    return Object.entries(this.config.servers).map(([id, cfg]) => {
      const client = this.clients.get(id)
      const tools: McpToolSummary[] = (client?.getTools() ?? []).map((tool) => ({
        name: tool.toolName,
        qualifiedName: tool.qualifiedName,
        description: tool.description,
      }))
      const status: McpServerStatus['status'] = !cfg.enabled
        ? 'disabled'
        : client?.isConnected
          ? 'connected'
          : client?.error
            ? 'error'
            : 'disconnected'
      return {
        id,
        command: cfg.command,
        enabled: cfg.enabled,
        status,
        error: client?.error ?? null,
        tools,
      }
    })
  }

  getToolDefinitions(): McpRegisteredTool[] {
    const tools: McpRegisteredTool[] = []
    for (const [id, cfg] of Object.entries(this.config.servers)) {
      if (!cfg.enabled) continue
      const client = this.clients.get(id)
      if (!client?.isConnected) continue
      tools.push(...client.getTools())
    }
    return tools
  }

  isMcpTool(name: string): boolean {
    return name.startsWith('mcp__')
  }

  async callTool(qualifiedName: string, args: unknown, signal?: AbortSignal): Promise<ToolResult> {
    await this.start()
    for (const [id, cfg] of Object.entries(this.config.servers)) {
      if (!cfg.enabled) continue
      const client = this.clients.get(id)
      if (!client) continue
      const tool = client.getTools().find((candidate) => candidate.qualifiedName === qualifiedName)
      if (tool) {
        return client.callTool(tool.toolName, args, signal)
      }
    }
    return {
      success: false,
      content: `MCP tool not available: ${qualifiedName}`,
      error: `MCP tool not available: ${qualifiedName}`,
    }
  }

  dispose(): void {
    for (const client of this.clients.values()) client.close()
    this.clients.clear()
  }

  private async loadConfig(): Promise<void> {
    try {
      const raw = await readFile(this.configPath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<McpConfig>
      if (parsed && typeof parsed === 'object' && parsed.servers && typeof parsed.servers === 'object') {
        this.config = { servers: parsed.servers }
        return
      }
    } catch {
      // First run or unreadable — write default OpenCode-parity config
    }
    this.config = defaultMcpConfig()
    await this.saveConfig()
  }

  private async saveConfig(): Promise<void> {
    await mkdir(dirname(this.configPath), { recursive: true })
    await writeFile(this.configPath, `${JSON.stringify(this.config, null, 2)}\n`, 'utf8')
  }
}
