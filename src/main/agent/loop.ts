import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  AgentEvent,
  AgentStartInput,
  AgentStartResult,
  ApprovalDecision,
  CompactResult,
  Conversation,
  Message,
  PlanStep,
  ToolCall,
  Workspace,
} from '../../shared/types'
import type { Repositories } from '../db/repositories'
import type { RigManager } from '../rigs/rigManager'
import { resolveRoleBinding } from '../rigs/rigConfig'
import { LLMClient } from './llmClient'
import type {
  ChatMessage,
  LLMTarget,
  LLMStreamEvent,
  ToolCallInit,
} from './llmClient'
import { PermissionManager } from './permissions'
import type { ToolApproval } from '../../shared/types'
import { SnapshotManager, workspaceForConversation } from './snapshots'
import { ToolRegistry } from './tools'
import type { ToolContext, ToolPlanStep, ToolResult } from './tools'

const MAX_TOOL_ROUNDS = 12
const MAX_OUTPUT_CHARS = 32 * 1024

interface ActiveTurn {
  conversation: Conversation
  workspace: Workspace
  userMessage: Message
  turnIndex: number
  controller: AbortController
  permissions: PermissionManager
  snapshots: SnapshotManager
  registry: ToolRegistry
  target: LLMTarget
  currentMessageId: string
  finished: boolean
}

export interface AgentLoopOptions {
  repositories: Repositories
  rigManager: RigManager
  onEvent: (event: AgentEvent) => void
  llmClient?: LLMClient
}

export class AgentLoop {
  private readonly repositories: Repositories
  private readonly rigManager: RigManager
  private readonly onEvent: (event: AgentEvent) => void
  private readonly llm: LLMClient
  private readonly active = new Map<string, ActiveTurn>()
  private readonly registries = new Map<string, ToolRegistry>()
  private readonly sessionApprovals = new Map<string, Set<string>>()
  private readonly prefixes = new Map<string, Promise<{ system: string; tools: Array<Record<string, unknown>> }>>()

  constructor(options: AgentLoopOptions) {
    this.repositories = options.repositories
    this.rigManager = options.rigManager
    this.onEvent = options.onEvent
    this.llm = options.llmClient ?? new LLMClient(options.rigManager)
  }

  async start(input: AgentStartInput): Promise<AgentStartResult> {
    const existing = this.active.get(input.conversationId)
    if (existing && !existing.finished) throw new Error('This conversation already has a running turn')
    let conversation = this.repositories.conversations.getOrThrow(input.conversationId)
    const workspace = workspaceForConversation(this.repositories, input.conversationId)
    const userMessage = this.repositories.messages.get(input.userMessageId)
    if (!userMessage || userMessage.conversationId !== input.conversationId || userMessage.role !== 'user') {
      throw new Error('User message not found for this conversation')
    }
    if (conversation.title === 'New conversation' && userMessage.content.text.trim()) {
      const autoTitle = userMessage.content.text.trim().replace(/\s+/g, ' ').slice(0, 48)
      conversation = this.repositories.conversations.rename(conversation.id, autoTitle)
    }
    const controller = new AbortController()
    const rigId = userMessage.rigId ?? conversation.orchestratorRig
    const registry = new ToolRegistry()
    let sessionApprovals = this.sessionApprovals.get(input.conversationId)
    if (!sessionApprovals) {
      sessionApprovals = new Set<string>()
      this.sessionApprovals.set(input.conversationId, sessionApprovals)
    }
    const snapshots = new SnapshotManager(this.repositories, workspace)
    const assistantMessage = this.repositories.messages.create({
      conversationId: input.conversationId,
      turnIndex: userMessage.turnIndex,
      role: 'assistant',
      content: { text: '', images: [] },
      modelId: userMessage.modelId ?? null,
      rigId,
    })
    const turn: ActiveTurn = {
      conversation,
      workspace,
      userMessage,
      turnIndex: userMessage.turnIndex,
      controller,
      permissions: undefined as unknown as PermissionManager,
      snapshots,
      registry,
      target: undefined as unknown as LLMTarget,
      currentMessageId: assistantMessage.id,
      finished: false,
    }
    turn.permissions = new PermissionManager({
      mode: conversation.permissionMode,
      sessionApprovals,
      onRequest: (approval) => {
        const toolCall = this.repositories.toolCalls.get(approval.toolCallId)
        this.emit({
          type: 'approval:requested',
          conversationId: turn.conversation.id,
          turnIndex: turn.turnIndex,
          messageId: assistantMessage.id,
          toolCall: toolCall ? { ...toolCall, approval } : undefined,
          approval,
        })
      },
      onResolved: (approval) => this.resolveApprovalEvent(turn, approval),
    })
    this.active.set(turn.conversation.id, turn)
    this.registries.set(turn.conversation.id, registry)
    this.emit({
      type: 'turn:started',
      conversationId: turn.conversation.id,
      turnIndex: turn.turnIndex,
      userMessage,
      assistantMessage,
    })
    void this.run(turn).catch((error: unknown) => this.finish(turn, error))
    return {
      conversationId: turn.conversation.id,
      turnIndex: turn.turnIndex,
      conversation: turn.conversation,
      userMessage,
      assistantMessage,
    }
  }

  stop(conversationId?: string): void {
    const turns = conversationId
      ? [this.active.get(conversationId)].filter((turn): turn is ActiveTurn => turn !== undefined)
      : [...this.active.values()]
    for (const turn of turns) {
      turn.controller.abort()
      turn.permissions.cancelAll()
      turn.registry.killAllProcesses()
    }
    if (!conversationId) {
      for (const registry of this.registries.values()) registry.killAllProcesses()
    } else {
      this.registries.get(conversationId)?.killAllProcesses()
    }
  }

  respondApproval(approvalId: string, decision: ApprovalDecision, note?: string): ToolApproval | null {
    for (const turn of this.active.values()) {
      const approval = turn.permissions.resolve(approvalId, decision, note)
      if (approval) return approval
    }
    return null
  }

  changes(conversationId: string) {
    return new SnapshotManager(
      this.repositories,
      workspaceForConversation(this.repositories, conversationId),
    ).changes(conversationId)
  }

  revertFile(conversationId: string, snapshotId: string) {
    return new SnapshotManager(
      this.repositories,
      workspaceForConversation(this.repositories, conversationId),
    ).revertFile(conversationId, snapshotId)
  }

  revertTurn(conversationId: string, turnIndex: number) {
    return new SnapshotManager(
      this.repositories,
      workspaceForConversation(this.repositories, conversationId),
    ).revertTurn(conversationId, turnIndex)
  }

  async compact(conversationId: string): Promise<CompactResult> {
    const conversation = this.repositories.conversations.getOrThrow(conversationId)
    const allMessages = this.repositories.messages.list(conversationId)
    if (allMessages.length <= 4) {
      const existing = allMessages[0] ?? this.repositories.messages.create({
        conversationId,
        turnIndex: 0,
        role: 'system',
        content: { text: 'Nothing older to compact.', images: [] },
      })
      return {
        conversationId,
        compactedCount: 0,
        summary: existing.content.text,
        message: existing,
      }
    }
    const keepCount = 4
    const cutoff = allMessages[allMessages.length - keepCount]!
    const toCompact = allMessages.filter((msg) => msg.turnIndex < cutoff.turnIndex)
    if (toCompact.length === 0) {
      const existing = this.repositories.messages.create({
        conversationId,
        turnIndex: Math.max(0, cutoff.turnIndex - 1),
        role: 'system',
        content: { text: 'Conversation already compact.', images: [] },
      })
      return { conversationId, compactedCount: 0, summary: existing.content.text, message: existing }
    }
    const transcript = toCompact
      .map((msg) => `[${msg.role} turn=${msg.turnIndex}]\n${msg.content.text.slice(0, 2000)}`)
      .join('\n\n')
    const controller = new AbortController()
    let target: LLMTarget
    try {
      target = await this.llm.resolveTarget('utility', controller.signal)
    } catch {
      target = await this.llm.resolveTarget('orchestrator', controller.signal, {
        rigId: conversation.orchestratorRig,
        modelId: null,
      })
    }
    const response = await this.llm.stream({
      target,
      signal: controller.signal,
      messages: [
        {
          role: 'system',
          content: 'Summarize the prior conversation into a concise, factual engineering handoff preserving decisions, modified file paths, open errors, and active plan steps.',
        },
        { role: 'user', content: transcript },
      ],
    })
    const summaryText = `[Compacted context summary — ${toCompact.length} earlier messages]\n\n${response.content.trim()}`
    const summaryMessage = this.repositories.messages.compactBefore(conversationId, cutoff.turnIndex, summaryText)
    this.emit({
      type: 'conversation:compacted',
      conversationId,
      turnIndex: summaryMessage.turnIndex,
      message: summaryMessage,
    })
    return {
      conversationId,
      compactedCount: toCompact.length,
      summary: summaryText,
      message: summaryMessage,
    }
  }

  dispose(): void {
    this.stop()
    this.active.clear()
    this.registries.clear()
  }

  private emit(event: AgentEvent): void {
    this.onEvent(event)
  }

  private resolveApprovalEvent(turn: ActiveTurn, approval: ToolApproval): void {
    const toolCall = this.repositories.toolCalls.get(approval.toolCallId)
    this.emit({
      type: 'approval:resolved',
      conversationId: turn.conversation.id,
      turnIndex: turn.turnIndex,
      approvalId: approval.id,
      decision: approval.status === 'pending' ? undefined : approval.status,
      note: approval.note,
      approval,
      toolCall: toolCall ? { ...toolCall, approval } : undefined,
    })
  }

  private async run(turn: ActiveTurn): Promise<void> {
    const rigId = turn.userMessage.rigId ?? turn.conversation.orchestratorRig
    const snapshot = await this.rigManager.getSnapshot()
    const roleBinding = resolveRoleBinding(snapshot.config, 'orchestrator', snapshot.rigs)
    const binding = rigId === roleBinding.rigId
      ? { ...roleBinding, modelId: turn.userMessage.modelId ?? roleBinding.modelId }
      : { rigId, modelId: turn.userMessage.modelId }
    const target = await this.llm.resolveTarget('orchestrator', turn.controller.signal, binding)
    if (turn.userMessage.modelId) {
      target.model = turn.userMessage.modelId
      target.modelId = turn.userMessage.modelId
    }
    turn.target = target
    const [history, prefix] = await Promise.all([
      this.loadHistory(turn.conversation.id, turn.turnIndex),
      this.stablePrefix(turn.workspace, turn.registry),
    ])
    const messages: ChatMessage[] = [
      { role: 'system', content: prefix.system },
      ...history,
      userToChat(turn.userMessage),
    ]
    let assistant = this.repositories.messages.get(turn.currentMessageId)
    if (!assistant) throw new Error('Assistant message was not persisted')

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      turn.controller.signal.throwIfAborted()
      if (round > 0) {
        assistant = this.repositories.messages.create({
          conversationId: turn.conversation.id,
          turnIndex: turn.turnIndex,
          role: 'assistant',
          content: { text: '', images: [] },
          modelId: turn.target.model,
          rigId: turn.target.rigId,
        })
        turn.currentMessageId = assistant.id
        this.emit({
          type: 'message:updated',
          conversationId: turn.conversation.id,
          turnIndex: turn.turnIndex,
          messageId: assistant.id,
          message: assistant,
        })
      }
      const response = await this.llm.stream({
        messages,
        target: turn.target,
        signal: turn.controller.signal,
        tools: prefix.tools,
        toolChoice: 'auto',
        onEvent: (event) => this.onLLMEvent(turn, assistant!.id, event),
      })
      turn.controller.signal.throwIfAborted()
      const usage = response.usage
      const updated = this.repositories.messages.update(assistant.id, {
        content: { text: response.content, images: [] },
        thoughtText: response.thought || null,
        modelId: response.model || turn.target.model,
        rigId: turn.target.rigId,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        cachedTokens: usage.cachedTokens,
        prefillTps: usage.prefillTps,
        decodeTps: usage.decodeTps,
      })
      assistant = updated
      this.emit({
        type: 'message:updated',
        conversationId: turn.conversation.id,
        turnIndex: turn.turnIndex,
        messageId: assistant.id,
        message: {
          ...updated,
          thoughtDurationMs: response.thoughtDurationMs ?? undefined,
        },
      })
      const assistantCall: ChatMessage = {
        role: 'assistant',
        content: response.content,
        thoughtText: response.thought || null,
        toolCalls: response.toolCalls,
      }
      messages.push(assistantCall)
      if (response.toolCalls.length === 0) {
        await turn.snapshots.refreshAfter(turn.conversation.id, turn.turnIndex)
        this.emitChanges(turn)
        if (usage.promptTokens != null && turn.target.contextSize > 0 && usage.promptTokens >= turn.target.contextSize * 0.8) {
          void this.compact(turn.conversation.id).catch(() => undefined)
        }
        this.finish(turn, null)
        return
      }

      for (const [index, call] of response.toolCalls.entries()) {
        turn.controller.signal.throwIfAborted()
        const callId = call.callId || call.id || `call_${index + 1}`
        const name = call.name || 'unknown'
        const args = call.args !== undefined ? call.args : parseRawArguments(call.arguments ?? call.function?.arguments)
        const persisted = this.repositories.toolCalls.create({
          messageId: assistant.id,
          callId,
          name,
          args,
          status: 'running',
        })
        this.emitTool(turn, assistant.id, persisted)
        const authorization = await turn.permissions.authorize({
          conversationId: turn.conversation.id,
          turnIndex: turn.turnIndex,
          toolCallId: persisted.id,
          name,
          args,
        })
        if (authorization.decision === 'rejected') {
          const note = authorization.approval?.note || 'Rejected by user'
          const result: ToolResult = {
            content: `Rejected: ${note}`,
            success: false,
            error: note,
          }
          const rejected = this.repositories.toolCalls.update(persisted.id, {
            status: 'rejected',
            result,
            durationMs: 0,
          })
          this.emitTool(turn, assistant.id, { ...rejected, approval: authorization.approval })
          messages.push(toolToChat(callId, result))
          continue
        }

        if (name === 'run_command') {
          await turn.snapshots.captureWorkspace(turn.conversation.id, turn.turnIndex)
        }
        const startedAt = Date.now()
        const liveOutput = { stdout: '', stderr: '', truncated: false }
        let lastOutputEmit = 0
        const context: ToolContext = {
          workspace: turn.workspace,
          conversationId: turn.conversation.id,
          turnIndex: turn.turnIndex,
          signal: turn.controller.signal,
          onSnapshot: (path) => turn.snapshots.capture(turn.conversation.id, turn.turnIndex, path).then(() => undefined),
          onPlan: (steps) => {
            this.emit({
              type: 'plan:updated',
              conversationId: turn.conversation.id,
              turnIndex: turn.turnIndex,
              messageId: assistant!.id,
              steps: steps as PlanStep[],
            })
          },
          onSubagent: (request) => this.runSubagent(turn, assistant!.id, callId, request),
          onOutput: (chunk) => {
            if (chunk.stream === 'stdout') liveOutput.stdout += chunk.data
            else liveOutput.stderr += chunk.data
            liveOutput.stdout = liveOutput.stdout.slice(-MAX_OUTPUT_CHARS)
            liveOutput.stderr = liveOutput.stderr.slice(-MAX_OUTPUT_CHARS)
            const nowMs = Date.now()
            if (nowMs - lastOutputEmit < 50) return
            lastOutputEmit = nowMs
            const outputResult = {
              content: [liveOutput.stdout, liveOutput.stderr].filter(Boolean).join('\n'),
              stdout: liveOutput.stdout,
              stderr: liveOutput.stderr,
              success: true,
            }
            this.emit({
              type: 'tool:output',
              conversationId: turn.conversation.id,
              turnIndex: turn.turnIndex,
              messageId: assistant!.id,
              toolCall: { ...persisted, result: outputResult, status: 'running' },
            })
          },
        }
        let result: ToolResult
        try {
          result = await turn.registry.execute(name, args, context)
        } catch (error) {
          result = {
            content: error instanceof Error ? error.message : String(error),
            success: false,
            error: error instanceof Error ? error.message : String(error),
          }
        }
        turn.controller.signal.throwIfAborted()
        const durationMs = Date.now() - startedAt
        const status = result.success ? 'done' : 'error'
        const completed = this.repositories.toolCalls.update(persisted.id, {
          result,
          status,
          durationMs,
        })
        this.emitTool(turn, assistant.id, completed)
        if (name === 'write_file' || name === 'edit_file' || name === 'run_command' || name === 'spawn_subagent') {
          await turn.snapshots.refreshAfter(turn.conversation.id, turn.turnIndex)
          this.emitChanges(turn)
        }
        messages.push(toolToChat(callId, result))
      }
    }
    throw new Error(`Agent stopped after ${MAX_TOOL_ROUNDS} tool rounds`)
  }

  private onLLMEvent(turn: ActiveTurn, messageId: string, event: LLMStreamEvent): void {
    if (event.type === 'thought' || event.type === 'content') {
      this.emit({
        type: 'message:delta',
        conversationId: turn.conversation.id,
        turnIndex: turn.turnIndex,
        messageId,
        kind: event.kind,
        delta: event.delta,
        elapsedMs: event.elapsedMs,
      })
      return
    }
    if (event.type === 'tool_call') {
      const call = event.call
      const callId = call.callId || call.id || `call_${event.index + 1}`
      const args = call.args !== undefined ? call.args : parseRawArguments(call.arguments ?? call.function?.arguments)
      const toolCall: ToolCall = {
        id: `stream-${messageId}-${callId}`,
        messageId,
        callId,
        name: call.name || 'unknown',
        args,
        result: null,
        status: event.phase === 'done' ? 'ready' : 'streaming',
        durationMs: null,
        createdAt: new Date().toISOString(),
      }
      this.emit({
        type: 'tool:updated',
        conversationId: turn.conversation.id,
        turnIndex: turn.turnIndex,
        messageId,
        toolCall,
      })
    }
  }

  private emitTool(turn: ActiveTurn, messageId: string, toolCall: ToolCall): void {
    this.emit({
      type: 'tool:updated',
      conversationId: turn.conversation.id,
      turnIndex: turn.turnIndex,
      messageId,
      toolCall,
    })
  }

  private emitChanges(turn: ActiveTurn): void {
    this.emit({
      type: 'changes:updated',
      conversationId: turn.conversation.id,
      turnIndex: turn.turnIndex,
    })
  }

  private async runSubagent(
    turn: ActiveTurn,
    messageId: string,
    callId: string,
    request: { role: string; targetRig?: string; prompt: string; readOnly?: boolean },
  ): Promise<ToolResult> {
    const snapshot = await this.rigManager.getSnapshot()
    const workerBinding = resolveRoleBinding(snapshot.config, 'worker', snapshot.rigs)
    const targetRig = request.targetRig || turn.conversation.workerRig || workerBinding.rigId
    const emitSub = (state: 'running' | 'done' | 'error', summary: string) => {
      this.emit({
        type: 'subagent:updated',
        conversationId: turn.conversation.id,
        turnIndex: turn.turnIndex,
        messageId,
        subagent: {
          callId,
          targetRig,
          role: request.role,
          state,
          summary,
        },
      })
    }
    emitSub('running', `Running on ${targetRig}...`)
    try {
      const target = await this.llm.resolveTarget('worker', turn.controller.signal, {
        rigId: targetRig,
        modelId: targetRig === workerBinding.rigId ? workerBinding.modelId : null,
      })
      const readOnlyNames = new Set(['read_file', 'glob', 'grep', 'git_status', 'git_diff'])
      const childTools = turn.registry.definitions
        .filter((def) => def.name !== 'spawn_subagent' && (!request.readOnly || readOnlyNames.has(def.name)))
        .map((def) => ({
          name: def.name,
          description: def.description,
          input_schema: def.inputSchema as Record<string, unknown>,
        }))
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: [
            `You are a scoped subagent (${request.role}) working inside ${turn.workspace.rootPath}.`,
            request.readOnly ? 'Read-only mode: do not modify files.' : 'Complete the delegated task accurately and report concrete results.',
          ].join(' '),
        },
        { role: 'user', content: request.prompt },
      ]
      let finalText = ''
      for (let round = 0; round < 8; round += 1) {
        turn.controller.signal.throwIfAborted()
        const response = await this.llm.stream({
          messages,
          target,
          signal: turn.controller.signal,
          tools: childTools,
          toolChoice: 'auto',
        })
        finalText = response.content
        messages.push({
          role: 'assistant',
          content: response.content,
          thoughtText: response.thought || null,
          toolCalls: response.toolCalls,
        })
        if (response.toolCalls.length === 0) break
        for (const [index, call] of response.toolCalls.entries()) {
          turn.controller.signal.throwIfAborted()
          const subCallId = call.callId || call.id || `sub_${round}_${index}`
          const name = call.name || 'unknown'
          const args = call.args !== undefined ? call.args : parseRawArguments(call.arguments ?? call.function?.arguments)
          if (request.readOnly && !readOnlyNames.has(name)) {
            messages.push(toolToChat(subCallId, { content: 'Blocked: subagent is read-only', success: false }))
            continue
          }
          const result = await turn.registry.execute(name, args, {
            workspace: turn.workspace,
            conversationId: turn.conversation.id,
            turnIndex: turn.turnIndex,
            signal: turn.controller.signal,
            onSnapshot: (path) => turn.snapshots.capture(turn.conversation.id, turn.turnIndex, path).then(() => undefined),
          })
          messages.push(toolToChat(subCallId, result))
        }
      }
      const summary = finalText.trim() || 'Subagent completed with empty output.'
      emitSub('done', summary)
      return {
        content: summary,
        success: true,
        data: { targetRig, role: request.role, model: target.model },
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      emitSub('error', msg)
      return {
        content: `Subagent (${targetRig}) failed: ${msg}`,
        success: false,
        error: msg,
      }
    }
  }

  private finish(turn: ActiveTurn, error: unknown): void {
    if (turn.finished) return
    turn.finished = true
    const stopped = turn.controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')
    const message = error == null
      ? null
      : error instanceof Error ? error.message : String(error)
    void turn.snapshots.refreshAfter(turn.conversation.id, turn.turnIndex)
      .then(() => this.emitChanges(turn))
      .catch(() => undefined)
    this.emit({
      type: 'turn:completed',
      conversationId: turn.conversation.id,
      turnIndex: turn.turnIndex,
      status: stopped ? 'stopped' : error ? 'error' : 'done',
      ...(message ? { error: message } : {}),
    })
    if (error && !stopped) {
      this.emit({
        type: 'turn:error',
        conversationId: turn.conversation.id,
        turnIndex: turn.turnIndex,
        error: message || 'Agent turn failed',
      })
    }
    this.active.delete(turn.conversation.id)
  }

  private async loadHistory(conversationId: string, turnIndex: number): Promise<ChatMessage[]> {
    const stored = this.repositories.messages.list(conversationId)
      .filter((message) => message.turnIndex < turnIndex)
    const history: ChatMessage[] = []
    for (const message of stored) {
      if (message.role === 'user') {
        history.push(userToChat(message))
        continue
      }
      if (message.role === 'system') {
        history.push({ role: 'system', content: message.content.text })
        continue
      }
      if (message.role === 'tool') {
        history.push({ role: 'tool', content: message.content.text, tool_call_id: message.id })
        continue
      }
      const calls = this.repositories.toolCalls.listForMessage(message.id)
      const toolCalls = calls.map((call) => ({
        id: call.callId,
        callId: call.callId,
        name: call.name,
        args: call.args,
        arguments: JSON.stringify(call.args),
      }))
      history.push({
        role: 'assistant',
        content: message.thoughtText ? `<think>${message.thoughtText}</think>${message.content.text}` : message.content.text,
        thoughtText: message.thoughtText,
        toolCalls,
      })
      for (const call of calls) {
        const result = call.result ?? {
          content: 'Tool call did not return a result',
          success: false,
          error: 'Tool call did not return a result',
        }
        history.push(toolToChat(call.callId, result as ToolResult))
      }
    }
    return history
  }

  private stablePrefix(
    workspace: Workspace,
    registry: ToolRegistry,
  ): Promise<{ system: string; tools: Array<Record<string, unknown>> }> {
    const cached = this.prefixes.get(workspace.rootPath)
    if (cached) return cached
    const pending = this.makePrefix(workspace, registry)
    this.prefixes.set(workspace.rootPath, pending)
    pending.catch(() => this.prefixes.delete(workspace.rootPath))
    return pending
  }

  private async makePrefix(
    workspace: Workspace,
    registry: ToolRegistry,
  ): Promise<{ system: string; tools: Array<Record<string, unknown>> }> {
    const rules = await Promise.all([
      readOptional(join(workspace.rootPath, 'AGENTS.md')),
      readOptional(join(workspace.rootPath, 'CLAUDE.md')),
      readOptional(join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'guallera', 'rules.md')),
    ])
    const tools = registry.definitions.map((definition) => ({
      name: definition.name,
      description: definition.description,
      input_schema: definition.inputSchema as Record<string, unknown>,
    }))
    const system = [
      'You are the Guallera coding agent. Use the available tools to inspect and change the workspace.',
      'Work deterministically: inspect before editing, use exact edits, and report the final result when no more tools are needed.',
      `Workspace root: ${workspace.rootPath}`,
      'Workspace and user rules:',
      ...rules.filter((rule): rule is string => rule !== null).map((rule) => `--- rules ---\n${rule}`),
      'Stable tool schemas:',
      JSON.stringify(tools),
    ].join('\n\n')
    return { system, tools }
  }
}

function userToChat(message: Message): ChatMessage {
  return {
    role: 'user',
    content: { text: message.content.text, images: message.content.images },
  }
}

function parseRawArguments(raw: string | undefined): unknown {
  if (!raw) return {}
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return raw
  }
}

function toolToChat(callId: string, result: ToolResult | unknown): ChatMessage {
  const content = result && typeof result === 'object' && 'content' in result && typeof (result as { content?: unknown }).content === 'string'
    ? (result as { content: string }).content
    : JSON.stringify(result)
  return {
    role: 'tool',
    tool_call_id: callId,
    content: content || '{}',
    toolResult: result,
  }
}

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

