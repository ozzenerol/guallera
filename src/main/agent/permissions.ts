import { randomUUID } from 'node:crypto'
import type { ApprovalDecision, PermissionMode, ToolApproval } from '../../shared/types'

export interface PermissionRequest {
  conversationId: string
  turnIndex: number
  toolCallId: string
  name: string
  args: unknown
}

export interface Authorization {
  decision: ApprovalDecision
  approval?: ToolApproval
}

export interface PermissionManagerOptions {
  mode: PermissionMode
  onRequest: (approval: ToolApproval) => void
  onResolved?: (approval: ToolApproval) => void
  sessionApprovals?: Set<string>
}

interface PendingApproval {
  approval: ToolApproval
  resolve: (approval: ToolApproval) => void
}

const DESTRUCTIVE_PATTERNS: Array<RegExp> = [
  /(^|[\s;&|])sudo(?:\s|$)/,
  /\brm\s+-[^\s]*r[^\s]*f[^\s]*\s+\/(?:\s|$)/,
  /\brm\s+-[^\s]*f[^\s]*r[^\s]*\s+\/(?:\s|$)/,
  /\bgit\s+push\s+[^;&|]*--force(?:\s|$)/,
  /\bgit\s+reset\s+--hard(?:\s|$)/,
  /\bgit\s+clean\s+-[^\s]*f[^\s]*d[^\s]*(?:\s|$)/,
  /\bmkfs(?:\.[a-z0-9]+)?\s/,
  /\bdd\s+if=/,
  /\bchmod\s+-[^\s]*R[^\s]*\s+\/(?:\s|$)/,
]

export function isDestructiveCommand(command: string): boolean {
  return DESTRUCTIVE_PATTERNS.some((pattern) => pattern.test(command))
}

export function requiresApproval(mode: PermissionMode, name: string, args: unknown): boolean {
  if (name === 'write_file' || name === 'edit_file') return mode === 'ask'
  if (name !== 'run_command') return false
  if (mode === 'ask' || mode === 'auto-edit') return true
  const command = args && typeof args === 'object' && typeof (args as Record<string, unknown>).command === 'string'
    ? (args as Record<string, unknown>).command as string
    : ''
  return isDestructiveCommand(command)
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? String(value)
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`
}

export function sessionKey(request: Pick<PermissionRequest, 'name' | 'args'>): string {
  return `${request.name}:${stableJson(request.args)}`
}

export function approvalPreview(request: Pick<PermissionRequest, 'name' | 'args'>): string {
  const args = request.args && typeof request.args === 'object'
    ? request.args as Record<string, unknown>
    : {}
  if (request.name === 'run_command' && typeof args.command === 'string') return args.command
  if (request.name === 'write_file' && typeof args.content === 'string') {
    return `Write ${String(args.path ?? '')}\n${args.content.slice(0, 1_200)}`
  }
  if (request.name === 'edit_file') {
    const edits = Array.isArray(args.edits) ? args.edits : []
    return `Edit ${String(args.path ?? '')}\n${edits.map((edit) => {
      const value = edit && typeof edit === 'object' ? edit as Record<string, unknown> : {}
      return `TARGET: ${String(value.target ?? value.oldString ?? '').slice(0, 400)}\nREPLACEMENT: ${String(value.replacement ?? value.newString ?? '').slice(0, 400)}`
    }).join('\n')}`
  }
  return stableJson(request.args).slice(0, 1_600)
}

export class PermissionManager {
  private mode: PermissionMode
  private readonly onRequest: (approval: ToolApproval) => void
  private readonly onResolved?: (approval: ToolApproval) => void
  private readonly pending = new Map<string, PendingApproval>()
  private readonly sessionApprovals: Set<string>

  constructor(options: PermissionManagerOptions) {
    this.mode = options.mode
    this.onRequest = options.onRequest
    this.onResolved = options.onResolved
    this.sessionApprovals = options.sessionApprovals ?? new Set<string>()
  }

  async authorize(request: PermissionRequest): Promise<Authorization> {
    if (!requiresApproval(this.mode, request.name, request.args)) return { decision: 'approved' }
    const key = sessionKey(request)
    if (this.sessionApprovals.has(key)) return { decision: 'approved-session' }
    const approval: ToolApproval = {
      id: randomUUID(),
      conversationId: request.conversationId,
      turnIndex: request.turnIndex,
      toolCallId: request.toolCallId,
      name: request.name,
      args: request.args,
      preview: approvalPreview(request),
      status: 'pending',
      note: null,
    }
    return new Promise<Authorization>((resolve) => {
      this.pending.set(approval.id, {
        approval,
        resolve: (resolvedApproval) => resolve({
          decision: resolvedApproval.status === 'pending' ? 'rejected' : resolvedApproval.status,
          approval: resolvedApproval,
        }),
      })
      this.onRequest(approval)
    })
  }

  setMode(mode: PermissionMode): void {
    this.mode = mode
    for (const [id, pending] of [...this.pending]) {
      if (!requiresApproval(this.mode, pending.approval.name, pending.approval.args)) {
        this.resolve(id, 'approved')
      }
    }
  }

  resolve(approvalId: string, decision: ApprovalDecision, note?: string): ToolApproval | null {
    const pending = this.pending.get(approvalId)
    if (!pending) return null
    const approval: ToolApproval = {
      ...pending.approval,
      status: decision,
      note: decision === 'rejected' ? note?.trim() || 'Rejected by user' : note?.trim() || null,
    }
    if (decision === 'approved-session') this.sessionApprovals.add(sessionKey(pending.approval))
    this.pending.delete(approvalId)
    pending.resolve(approval)
    this.onResolved?.(approval)
    return approval
  }

  cancelAll(): void {
    for (const [id, pending] of [...this.pending]) {
      this.resolve(id, 'rejected', 'Stopped')
      void pending
    }
  }

  getPending(): ToolApproval[] {
    return [...this.pending.values()].map((pending) => pending.approval)
  }
}
