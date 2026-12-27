import { randomUUID } from 'node:crypto'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import type {
  AgentEvent,
  AgentStartInput,
  AgentStartResult,
  AgentSteerInput,
  AgentSteerResult,
  ApprovalDecision,
  BtwStartInput,
  BtwStartResult,
  CompactResult,
  Conversation,
  Message,
  PermissionMode,
  PlanStep,
  ToolCall,
  Workspace,
} from '../../shared/types'
import type { Repositories } from '../db/repositories'
import type { McpManager } from '../mcp/mcpManager'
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

const MAX_TOOL_ROUNDS = 200
const MAX_OUTPUT_CHARS = 32 * 1024
const MAX_TOOL_RESULT_CHARS = 24 * 1024
const READ_ONLY_TOOLS = new Set(['read_file', 'glob', 'grep', 'git_status', 'git_diff', 'web_search'])
const STREAM_RETRY_DELAYS_MS = [800, 1800]

interface ActiveTurn {
  conversation: Conversation
  workspace: Workspace
  userMessage: Message
  turnIndex: number
  controller: AbortController
  roundController: AbortController | null
  steeringInterrupt: boolean
  steeringQueue: Array<{ text: string; images: string[] }>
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
  mcpManager?: McpManager
  onEvent: (event: AgentEvent) => void
  llmClient?: LLMClient
}

export class AgentLoop {
  private readonly repositories: Repositories
  private readonly rigManager: RigManager
  private readonly mcpManager?: McpManager
  private readonly onEvent: (event: AgentEvent) => void
  private readonly llm: LLMClient
  private readonly active = new Map<string, ActiveTurn>()
  private readonly btwControllers = new Map<string, AbortController>()
  private readonly registries = new Map<string, ToolRegistry>()
  private readonly sessionApprovals = new Map<string, Set<string>>()
  private readonly prefixes = new Map<string, Promise<{ system: string; tools: Array<Record<string, unknown>> }>>()
  private readonly autoTitled = new Set<string>()

  constructor(options: AgentLoopOptions) {
    this.repositories = options.repositories
    this.rigManager = options.rigManager
    this.mcpManager = options.mcpManager
    this.onEvent = options.onEvent
    this.llm = options.llmClient ?? new LLMClient(options.rigManager)
  }

  invalidatePrefixes(): void {
    this.prefixes.clear()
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
      this.emit({
        type: 'conversation:updated',
        conversationId: conversation.id,
        turnIndex: userMessage.turnIndex,
        conversation,
      })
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
      roundController: null,
      steeringInterrupt: false,
      steeringQueue: [],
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
      turn.steeringInterrupt = false
      turn.steeringQueue.length = 0
      turn.roundController?.abort()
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

  steer(input: AgentSteerInput): AgentSteerResult {
    const turn = this.active.get(input.conversationId)
    const text = input.text.trim()
    if (!turn || turn.finished || (!text && (!input.images || input.images.length === 0))) {
      return { steered: false }
    }
    turn.steeringQueue.push({ text, images: input.images ?? [] })
    if (turn.roundController && !turn.roundController.signal.aborted) {
      turn.steeringInterrupt = true
      turn.roundController.abort()
    }
    return { steered: true }
  }

  stopBtw(btwId?: string): void {
    if (btwId) {
      const controller = this.btwControllers.get(btwId)
      if (controller) {
        controller.abort()
        this.btwControllers.delete(btwId)
      }
      return
    }
    for (const [id, controller] of [...this.btwControllers]) {
      controller.abort()
      this.btwControllers.delete(id)
    }
  }

  async btw(input: BtwStartInput): Promise<BtwStartResult> {
    const question = input.question.trim()
    if (!question) throw new Error('Side question cannot be empty')
    const id = randomUUID()
    const controller = new AbortController()
    // Cancel any previous in-flight /btw so only the latest side question streams cleanly
    this.stopBtw()
    this.btwControllers.set(id, controller)
    void this.runBtw(id, input, question, controller)
    return { id, question }
  }

  private async runBtw(
    id: string,
    input: BtwStartInput,
    question: string,
    controller: AbortController,
  ): Promise<void> {
    const conversationId = input.conversationId ?? ''
    try {
      const conversation = input.conversationId ? this.repositories.conversations.get(input.conversationId) : null
      const workspace = conversation
        ? this.repositories.workspaces.get(conversation.workspaceId)
        : input.workspaceId
          ? this.repositories.workspaces.get(input.workspaceId)
          : null

      // Prefer an idle online rig if the orchestrator is currently busy running a turn
      const snapshot = await this.rigManager.getSnapshot()
      const mainBusy = input.conversationId ? Boolean(this.active.get(input.conversationId) && !this.active.get(input.conversationId)!.finished) : false
      const orchestratorRigId = conversation?.orchestratorRig ?? resolveRoleBinding(snapshot.config, 'orchestrator', snapshot.rigs).rigId
      let target: LLMTarget
      if (mainBusy) {
        const alternate = snapshot.rigs.find((rig) => rig.state === 'running' && rig.rigId !== orchestratorRigId)
        if (alternate) {
          target = await this.llm.resolveTarget('utility', controller.signal, { rigId: alternate.rigId, modelId: null })
        } else {
          target = await this.llm.resolveTarget('orchestrator', controller.signal, { rigId: orchestratorRigId, modelId: null })
        }
      } else {
        target = await this.llm.resolveTarget('orchestrator', controller.signal, { rigId: orchestratorRigId, modelId: null })
      }

      const displayModel = target.telemetry?.activeModel && !/^(ckpt|default|model|local)$/i.test(target.telemetry.activeModel)
        ? target.telemetry.activeModel
        : target.model

      this.emit({
        type: 'btw:started',
        conversationId,
        turnIndex: 0,
        btwId: id,
        question,
        modelId: displayModel,
        rigId: target.rigId,
      })

      // Load global AGENTS.md rules for output style parity
      const rulePaths = instructionPaths(workspace?.rootPath ?? homedir())
      const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
      const gualleraAgentsPath = join(configHome, 'guallera', 'AGENTS.md')
      const opencodeAgentsPath = join(configHome, 'opencode', 'AGENTS.md')
      const loadedRules = await Promise.all(rulePaths.slice(0, 3).map(async (filePath) => ({
        filePath,
        content: await readOptional(filePath),
      })))
      const hasGualleraAgents = loadedRules.some((item) => item.filePath === gualleraAgentsPath && item.content !== null)
      const rulesBlock = loadedRules
        .filter((item) => item.content && !(item.filePath === opencodeAgentsPath && hasGualleraAgents))
        .map((item) => item.content!.trim())
        .filter(Boolean)
        .join('\n\n')

      const systemParts = [
        'You are answering an ephemeral side question (/btw) from the user alongside their active coding conversation.',
        '- Answer directly, concisely, and accurately using the conversation context provided.',
        '- You have NO tools in /btw mode: do not claim to read files, run commands, or edit code. If answering requires inspecting files or running tools, state briefly what you would need to check.',
        '- This exchange is ephemeral and will not be saved to conversation history.',
      ]
      if (workspace) systemParts.push(`Active workspace: ${workspace.rootPath}`)
      if (rulesBlock) systemParts.push(`--- rules ---\n${rulesBlock}`)

      // Include recent read-only conversation context without mutating history
      const messages: ChatMessage[] = [{ role: 'system', content: systemParts.join('\n\n') }]
      if (conversation) {
        const stored = this.repositories.messages.list(conversation.id)
        const recent = stored.slice(-16)
        for (const msg of recent) {
          if (msg.role === 'user' && msg.content.text.trim()) {
            messages.push({ role: 'user', content: msg.content.text.slice(0, 6000) })
          } else if (msg.role === 'assistant') {
            const parts: string[] = []
            const calls = this.repositories.toolCalls.listForMessage(msg.id)
            if (calls.length > 0) {
              const callSummary = calls
                .map((c) => `- ${c.name}(${JSON.stringify(c.args).slice(0, 160)}) -> ${c.status}`)
                .join('\n')
              parts.push(`[Tools used:\n${callSummary}]`)
            }
            if (msg.content.text.trim()) parts.push(msg.content.text.slice(0, 6000))
            if (parts.length > 0) {
              messages.push({ role: 'assistant', content: parts.join('\n\n') })
            }
          }
        }
      }
      messages.push({ role: 'user', content: `[Side question /btw]: ${question}` })

      const response = await this.llm.stream({
        messages,
        target,
        signal: controller.signal,
        maxTokens: 2048,
        onEvent: (event: LLMStreamEvent) => {
          if (event.type === 'content' && event.delta) {
            this.emit({
              type: 'btw:delta',
              conversationId,
              turnIndex: 0,
              btwId: id,
              kind: 'content',
              delta: event.delta,
              elapsedMs: event.elapsedMs,
            })
          } else if (event.type === 'thought' && event.delta) {
            this.emit({
              type: 'btw:delta',
              conversationId,
              turnIndex: 0,
              btwId: id,
              kind: 'thought',
              delta: event.delta,
              elapsedMs: event.elapsedMs,
            })
          }
        },
      })

      this.emit({
        type: 'btw:completed',
        conversationId,
        turnIndex: 0,
        btwId: id,
        content: response.content,
        thoughtText: response.thought || null,
        decodeTps: response.usage?.decodeTps ?? null,
        status: 'done',
      })
    } catch (error) {
      const stopped = controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')
      const message = error instanceof Error ? error.message : String(error)
      this.emit({
        type: 'btw:completed',
        conversationId,
        turnIndex: 0,
        btwId: id,
        status: stopped ? 'stopped' : 'error',
        ...(stopped ? {} : { error: message || 'Side question failed' }),
      })
    } finally {
      if (this.btwControllers.get(id) === controller) {
        this.btwControllers.delete(id)
      }
    }
  }

  updatePermissionMode(conversationId: string, mode: PermissionMode): void {
    const turn = this.active.get(conversationId)
    if (!turn) return
    turn.conversation = { ...turn.conversation, permissionMode: mode }
    turn.permissions.setMode(mode)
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
    const transcriptParts = toCompact
      .map((msg) => `[${msg.role} turn=${msg.turnIndex}]\n${msg.content.text.slice(0, 2000)}`)
    const workspace = workspaceForConversation(this.repositories, conversationId)
    const activeChanges = (await new SnapshotManager(this.repositories, workspace)
      .changes(conversationId))
      .filter((c) => c.changed)
    if (activeChanges.length > 0) {
      const filesList = Array.from(new Set(activeChanges.map((c) => `${c.filePath} (${c.existedBefore ? 'modified' : 'created'})`)))
      transcriptParts.push(`[Modified workspace files]\n${filesList.map((f) => `- ${f}`).join('\n')}`)
    }
    const lastPlanCall = [...toCompact]
      .reverse()
      .flatMap((m) => this.repositories.toolCalls.listForMessage(m.id).reverse())
      .find((c) => c.name === 'update_plan')
    const lastPlanSteps = (lastPlanCall?.result as { data?: { steps?: Array<{ title: string; status: string }> } } | null)?.data?.steps
    if (lastPlanSteps && lastPlanSteps.length > 0) {
      transcriptParts.push(`[Latest plan state]\n${lastPlanSteps.map((s) => `- [${s.status}] ${s.title}`).join('\n')}`)
    }
    const transcript = transcriptParts.join('\n\n')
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
    this.stopBtw()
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
    const [history, prefix, enrichedUser] = await Promise.all([
      this.loadHistory(turn.conversation.id, turn.turnIndex),
      this.stablePrefix(turn.workspace, turn.registry),
      expandMentionedFiles(turn.workspace, turn.userMessage.content.text),
    ])
    const messages: ChatMessage[] = [
      { role: 'system', content: prefix.system },
      ...history,
      { role: 'user', content: { text: enrichedUser, images: turn.userMessage.content.images } },
    ]
    let assistant = this.repositories.messages.get(turn.currentMessageId)
    if (!assistant) throw new Error('Assistant message was not persisted')

    const drainSteering = async (): Promise<boolean> => {
      if (turn.steeringQueue.length === 0) return false
      const items = turn.steeringQueue.splice(0, turn.steeringQueue.length)
      for (const item of items) {
        turn.turnIndex += 1
        const persistedUser = this.repositories.messages.create({
          conversationId: turn.conversation.id,
          turnIndex: turn.turnIndex,
          role: 'user',
          content: { text: item.text, images: item.images },
          modelId: turn.target.model,
          rigId: turn.target.rigId,
        })
        this.emit({
          type: 'message:updated',
          conversationId: turn.conversation.id,
          turnIndex: turn.turnIndex,
          messageId: persistedUser.id,
          message: persistedUser,
        })
        const enriched = await expandMentionedFiles(turn.workspace, item.text)
        messages.push({ role: 'user', content: { text: enriched, images: item.images } })
      }
      return true
    }

    const recentSignatures = new Map<string, { count: number; failures: number }>()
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
      let response: Awaited<ReturnType<AgentLoop['streamWithRetry']>>
      try {
        response = await this.streamWithRetry(turn, assistant.id, messages, prefix.tools)
      } catch (error) {
        if (turn.steeringInterrupt && !turn.controller.signal.aborted) {
          turn.steeringInterrupt = false
          const partial = this.repositories.messages.get(assistant.id)
          if (partial?.content.text.trim()) {
            messages.push({ role: 'assistant', content: partial.content.text })
          }
          await drainSteering()
          continue
        }
        throw error
      }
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
        if (await drainSteering()) {
          continue
        }
        await turn.snapshots.refreshAfter(turn.conversation.id, turn.turnIndex)
        this.emitChanges(turn)
        if (usage.promptTokens != null && turn.target.contextSize > 0 && usage.promptTokens >= turn.target.contextSize * 0.8) {
          void this.compact(turn.conversation.id).catch(() => undefined)
        }
        this.finish(turn, null)
        return
      }

      const executeCall = async (call: ToolCallInit, index: number): Promise<ChatMessage> => {
        turn.controller.signal.throwIfAborted()
        const callId = call.callId || call.id || `call_${index + 1}`
        const name = call.name || 'unknown'
        const args = call.args !== undefined ? call.args : parseRawArguments(call.arguments ?? call.function?.arguments)
        const persisted = this.repositories.toolCalls.create({
          messageId: assistant!.id,
          callId,
          name,
          args,
          status: 'running',
        })
        this.emitTool(turn, assistant!.id, persisted)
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
          this.emitTool(turn, assistant!.id, { ...rejected, approval: authorization.approval })
          return toolToChat(callId, result)
        }

        const commandStr = name === 'run_command' && args && typeof args === 'object' && typeof (args as Record<string, unknown>).command === 'string'
          ? (args as Record<string, unknown>).command as string
          : ''
        const skipSnapshot = name === 'run_command' && isReadOnlyShellCommand(commandStr)
        if (name === 'run_command' && !skipSnapshot) {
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
          onCreateWorkspace: (input) => this.createAndSwitchWorkspace(turn, input),
          onWebSearch: (input) => this.webSearch(turn, input),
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
          result = this.mcpManager?.isMcpTool(name)
            ? await this.mcpManager.callTool(name, args, turn.controller.signal)
            : await turn.registry.execute(name, args, context)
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
        this.emitTool(turn, assistant!.id, completed)
        if ((name === 'write_file' || name === 'edit_file' || (name === 'run_command' && !skipSnapshot) || name === 'spawn_subagent')) {
          await turn.snapshots.refreshAfter(turn.conversation.id, turn.turnIndex)
          this.emitChanges(turn)
        }
        const sig = `${name}:${JSON.stringify(args)}`
        const prev = recentSignatures.get(sig) ?? { count: 0, failures: 0 }
        prev.count += 1
        if (!result.success) prev.failures += 1
        recentSignatures.set(sig, prev)
        let forModel = result
        if (prev.failures >= 2 || prev.count >= 3) {
          const hint = prev.failures >= 2
            ? '\n\n[Harness note: this exact tool call has failed repeatedly. Inspect the error and adjust arguments or try a different approach.]'
            : '\n\n[Harness note: this exact tool call has already run multiple times. Avoid repeating identical calls.]'
          forModel = { ...result, content: `${result.content}${hint}` }
        }
        return toolToChat(callId, forModel)
      }

      const canParallelize = response.toolCalls.length > 1 && canRunBatchInParallel(
        response.toolCalls,
        turn.conversation.permissionMode,
      )
      if (canParallelize) {
        const toolMessages = await Promise.all(
          response.toolCalls.map((call, index) => executeCall(call, index)),
        )
        messages.push(...toolMessages)
      } else {
        for (const [index, call] of response.toolCalls.entries()) {
          messages.push(await executeCall(call, index))
        }
      }
      await drainSteering()
    }
    throw new Error(`Agent stopped after ${MAX_TOOL_ROUNDS} tool rounds`)
  }

  private async streamWithRetry(
    turn: ActiveTurn,
    messageId: string,
    messages: ChatMessage[],
    tools: Array<Record<string, unknown>>,
  ) {
    let lastError: unknown
    for (let attempt = 0; attempt <= STREAM_RETRY_DELAYS_MS.length; attempt += 1) {
      let emittedAny = false
      const roundController = new AbortController()
      turn.roundController = roundController
      const onParentAbort = () => roundController.abort()
      turn.controller.signal.addEventListener('abort', onParentAbort, { once: true })
      if (turn.controller.signal.aborted) roundController.abort()
      try {
        return await this.llm.stream({
          messages,
          target: turn.target,
          signal: roundController.signal,
          tools,
          toolChoice: 'auto',
          onEvent: (event) => {
            if (event.type === 'thought' || event.type === 'content' || event.type === 'tool_call') {
              emittedAny = true
            }
            this.onLLMEvent(turn, messageId, event)
          },
        })
      } catch (error) {
        lastError = error
        if (emittedAny || turn.controller.signal.aborted || turn.steeringInterrupt || attempt >= STREAM_RETRY_DELAYS_MS.length) {
          throw error
        }
        const msg = error instanceof Error ? error.message : String(error)
        const transient = /502|503|504|ECONNRESET|ECONNREFUSED|fetch failed|network|socket/i.test(msg)
        if (!transient) throw error
        await new Promise((resolve) => setTimeout(resolve, STREAM_RETRY_DELAYS_MS[attempt]))
      } finally {
        turn.controller.signal.removeEventListener('abort', onParentAbort)
        if (turn.roundController === roundController) turn.roundController = null
      }
    }
    throw lastError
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

  private async webSearch(
    turn: ActiveTurn,
    input: { query: string; categories?: string; time_range?: string; max_results?: number },
  ): Promise<ToolResult> {
    const snapshot = await this.rigManager.getSnapshot()
    const baseUrl = (snapshot.config.searxngUrl || 'http://192.168.1.142:8080').replace(/\/+$/, '')
    const url = new URL(`${baseUrl}/search`)
    url.searchParams.set('q', input.query)
    url.searchParams.set('format', 'json')
    if (input.categories) url.searchParams.set('categories', input.categories)
    if (input.time_range) url.searchParams.set('time_range', input.time_range)

    const response = await fetch(url.toString(), {
      headers: { Accept: 'application/json' },
      signal: turn.controller.signal,
    })
    if (!response.ok) {
      throw new Error(`SearXNG search failed with HTTP ${response.status}`)
    }
    const data = await response.json() as {
      results?: Array<{ title?: string; url?: string; content?: string; engine?: string }>
    }
    const limit = Math.min(20, Math.max(1, input.max_results ?? 8))
    const results = (data.results ?? []).slice(0, limit)
    if (results.length === 0) {
      return { success: true, content: `No SearXNG results for "${input.query}".`, data: [] }
    }
    const formatted = results
      .map((item, idx) => {
        const title = (item.title || 'Untitled').trim()
        const link = (item.url || '').trim()
        const snippet = (item.content || '').replace(/\s+/g, ' ').trim()
        return `${idx + 1}. ${title}\n   ${link}${snippet ? `\n   ${snippet}` : ''}`
      })
      .join('\n\n')
    return {
      success: true,
      content: formatted,
      data: results,
    }
  }

  private async createAndSwitchWorkspace(
    turn: ActiveTurn,
    input: { name: string; path?: string },
  ): Promise<ToolResult> {
    const slug = input.name.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'project'
    const targetPath = input.path?.trim()
      ? resolve(input.path.trim().replace(/^~(?=\/|$)/, homedir()))
      : join(homedir(), 'projects', slug)
    await mkdir(targetPath, { recursive: true })
    const existing = this.repositories.workspaces.list().find((w) => w.rootPath === targetPath)
    const workspace = existing ?? this.repositories.workspaces.create({
      name: basename(targetPath) || input.name.trim(),
      rootPath: targetPath,
    })
    this.repositories.workspaces.touch(workspace.id)
    const updatedConversation = this.repositories.conversations.setWorkspace(turn.conversation.id, workspace.id)
    turn.workspace = workspace
    turn.conversation = updatedConversation
    turn.snapshots = new SnapshotManager(this.repositories, workspace)
    this.emit({
      type: 'workspace:created',
      conversationId: turn.conversation.id,
      turnIndex: turn.turnIndex,
      workspace,
      conversation: updatedConversation,
    })
    return {
      success: true,
      content: `Created and switched to workspace "${workspace.name}" at ${workspace.rootPath}`,
      data: workspace,
    }
  }

  private async runSubagent(
    turn: ActiveTurn,
    messageId: string,
    callId: string,
    request: { role: string; targetRig?: string; prompt: string; readOnly?: boolean },
  ): Promise<ToolResult> {
    const snapshot = await this.rigManager.getSnapshot()
    const workerBinding = resolveRoleBinding(snapshot.config, 'worker', snapshot.rigs)
    const orchestratorBinding = resolveRoleBinding(snapshot.config, 'orchestrator', snapshot.rigs)
    const utilityBinding = resolveRoleBinding(snapshot.config, 'utility', snapshot.rigs)

    const resolveTargetRigAlias = (raw: string | undefined): string => {
      const normalized = raw?.trim().toLowerCase()
      if (!normalized || normalized === 'worker' || normalized === 'default' || normalized === 'auto') {
        return turn.conversation.workerRig || workerBinding.rigId
      }
      if (normalized === 'orchestrator' || normalized === 'main') {
        return turn.conversation.orchestratorRig || orchestratorBinding.rigId
      }
      if (normalized === 'utility') {
        return utilityBinding.rigId
      }
      if (normalized === 'pc' || normalized === 'basalt' || normalized === 'rig-basalt-01') {
        return 'rig-basalt-01'
      }
      if (normalized === 'mac' || normalized === 'splash' || normalized === 'mac-splash-01') {
        return 'mac-splash-01'
      }
      return raw!.trim()
    }

    const targetRig = resolveTargetRigAlias(request.targetRig)
    const emitSub = (state: 'running' | 'done' | 'error', summary: string) => {
      this.emit({
        type: 'subagent:updated',
        conversationId: turn.conversation.id,
        turnIndex: turn.turnIndex,
        messageId,
        subagent: {
          id: callId,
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
      emitSub('running', `Running on ${target.rigId} (${target.model})...`)
      const readOnlyNames = new Set(['read_file', 'glob', 'grep', 'git_status', 'git_diff'])
      const mcpChildTools = (this.mcpManager?.getToolDefinitions() ?? []).map((tool) => ({
        name: tool.qualifiedName,
        description: tool.description,
        input_schema: tool.inputSchema,
      }))
      const childTools = [
        ...turn.registry.definitions
          .filter((def) => def.name !== 'spawn_subagent' && (!request.readOnly || readOnlyNames.has(def.name)))
          .map((def) => ({
            name: def.name,
            description: def.description,
            input_schema: def.inputSchema as Record<string, unknown>,
          })),
        ...mcpChildTools,
      ]
      const messages: ChatMessage[] = [
        {
          role: 'system',
          content: [
            `You are a scoped Guallera subagent (role: ${request.role}) running on rig ${target.rigId} with model ${target.model}, working inside ${turn.workspace.rootPath}.`,
            request.readOnly ? 'Read-only mode: do not modify files.' : 'Complete the delegated task accurately and report concrete results.',
          ].join(' '),
        },
        { role: 'user', content: request.prompt },
      ]
      let finalText = ''
      for (let round = 0; round < 16; round += 1) {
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
          if (request.readOnly && !readOnlyNames.has(name) && !this.mcpManager?.isMcpTool(name)) {
            messages.push(toolToChat(subCallId, { content: 'Blocked: subagent is read-only', success: false }))
            continue
          }
          const result = this.mcpManager?.isMcpTool(name)
            ? await this.mcpManager.callTool(name, args, turn.controller.signal)
            : await turn.registry.execute(name, args, {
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
        content: `[Subagent ${request.role} · rig=${target.rigId} · model=${target.model}]\n${summary}`,
        success: true,
        data: { targetRig: target.rigId, role: request.role, model: target.model },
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
    if (error && !stopped) {
      const errorText = message || 'Agent turn failed'
      try {
        const updated = this.repositories.messages.update(turn.currentMessageId, { error: errorText })
        this.emit({
          type: 'message:updated',
          conversationId: turn.conversation.id,
          turnIndex: turn.turnIndex,
          messageId: updated.id,
          message: updated,
        })
      } catch {
        // Message update failure must not block turn completion.
      }
    }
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
    } else if (!error && !stopped && !this.autoTitled.has(turn.conversation.id) && turn.turnIndex <= 3) {
      void this.maybeRetitleConversation(turn).catch(() => undefined)
    }
    this.active.delete(turn.conversation.id)
  }

  private async maybeRetitleConversation(turn: ActiveTurn): Promise<void> {
    const messages = this.repositories.messages.list(turn.conversation.id)
    const userMessages = messages.filter((m) => m.role === 'user' && m.content.text.trim().length > 0)
    if (userMessages.length === 0) return
    const latestUserText = userMessages[userMessages.length - 1]!.content.text.trim().replace(/\s+/g, ' ')
    if (userMessages.length < 2 && latestUserText.length < 24) return

    const transcript = messages
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.text.trim().length > 0)
      .slice(0, 6)
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.text.trim().slice(0, 240)}`)
      .join('\n')

    let nextTitle = ''
    try {
      // Protect single-slot Basalt KV cache: only run LLM auto-titling when utility routes to a different rig.
      const utilityTarget = await this.llm.resolveTarget('utility')
      if (utilityTarget.rigId === turn.target.rigId) {
        this.autoTitled.add(turn.conversation.id)
        return
      }
      const response = await this.llm.stream({
        target: utilityTarget,
        maxTokens: 28,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content: 'Generate a concise 3 to 5 word title for this chat in Title Case. Output only the title — no quotes, no markdown, no trailing punctuation.',
          },
          { role: 'user', content: transcript },
        ],
      })
      nextTitle = response.content
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/^["'`#\s]+|["'`.\s]+$/g, '')
        .replace(/\s+/g, ' ')
        .slice(0, 52)
    } catch {
      if (turn.conversation.title.length < 18 && latestUserText.length >= 15) {
        nextTitle = latestUserText.slice(0, 48)
      }
    }

    if (!nextTitle || nextTitle === turn.conversation.title) return
    this.autoTitled.add(turn.conversation.id)
    const renamed = this.repositories.conversations.rename(turn.conversation.id, nextTitle)
    this.emit({
      type: 'conversation:updated',
      conversationId: renamed.id,
      turnIndex: turn.turnIndex,
      conversation: renamed,
    })
  }

  private async loadHistory(conversationId: string, turnIndex: number): Promise<ChatMessage[]> {
    const stored = this.repositories.messages.list(conversationId)
      .filter((message) => message.turnIndex < turnIndex)
    const distinctTurns = Array.from(new Set(stored.map((m) => m.turnIndex))).sort((a, b) => a - b)
    const pruneBeforeTurn = distinctTurns.length > 4 ? distinctTurns[distinctTurns.length - 4]! : -1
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
        content: message.content.text,
        thoughtText: message.thoughtText,
        toolCalls,
      })
      for (const call of calls) {
        const result = call.result ?? {
          content: 'Tool call did not return a result',
          success: false,
          error: 'Tool call did not return a result',
        }
        const pruned = message.turnIndex < pruneBeforeTurn
          ? pruneOldToolResult(call, result as ToolResult)
          : (result as ToolResult)
        history.push(toolToChat(call.callId, pruned))
      }
    }
    return history
  }

  private async stablePrefix(
    workspace: Workspace,
    registry: ToolRegistry,
  ): Promise<{ system: string; tools: Array<Record<string, unknown>> }> {
    const rulePaths = instructionPaths(workspace.rootPath)
    const mtimeSig = await computeMtimeSignature(rulePaths)
    const cacheKey = `${workspace.rootPath}::${mtimeSig}`
    const cached = this.prefixes.get(cacheKey)
    if (cached) return cached
    for (const key of [...this.prefixes.keys()]) {
      if (key.startsWith(`${workspace.rootPath}::`)) this.prefixes.delete(key)
    }
    const pending = this.makePrefix(workspace, registry, rulePaths)
    this.prefixes.set(cacheKey, pending)
    pending.catch(() => this.prefixes.delete(cacheKey))
    return pending
  }

  private async makePrefix(
    workspace: Workspace,
    registry: ToolRegistry,
    rulePaths: string[],
  ): Promise<{ system: string; tools: Array<Record<string, unknown>> }> {
    if (this.mcpManager) {
      await this.mcpManager.start().catch(() => undefined)
    }
    const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
    const gualleraAgentsPath = join(configHome, 'guallera', 'AGENTS.md')
    const opencodeAgentsPath = join(configHome, 'opencode', 'AGENTS.md')
    const loaded = await Promise.all(rulePaths.map(async (filePath) => ({
      filePath,
      content: await readOptional(filePath),
    })))
    const hasGualleraAgents = loaded.some((item) => item.filePath === gualleraAgentsPath && item.content !== null)
    const seenContent = new Set<string>()
    const ruleSections: string[] = []
    for (const item of loaded) {
      if (!item.content) continue
      // Only fall back to ~/.config/opencode/AGENTS.md when ~/.config/guallera/AGENTS.md does not exist.
      if (item.filePath === opencodeAgentsPath && hasGualleraAgents) continue
      const trimmed = item.content.trim()
      if (!trimmed || seenContent.has(trimmed)) continue
      seenContent.add(trimmed)
      ruleSections.push(`--- ${item.filePath} ---\n${trimmed}`)
    }
    const mcpTools = this.mcpManager?.getToolDefinitions() ?? []
    const tools = [
      ...registry.definitions.map((definition) => ({
        name: definition.name,
        description: definition.description,
        input_schema: definition.inputSchema as Record<string, unknown>,
      })),
      ...mcpTools.map((tool) => ({
        name: tool.qualifiedName,
        description: tool.description,
        input_schema: tool.inputSchema,
      })),
    ]
    const mcpNote = mcpTools.length > 0
      ? `Connected MCP tools: ${mcpTools.map((t) => t.qualifiedName).join(', ')}`
      : null
    const system = [
      [
        'You are Guallera, a local coding agent. Use the available tools to read, search, edit, and verify code directly.',
        '- Read relevant files before editing; make minimal, targeted changes matching existing codebase conventions.',
        '- Locate before reading (`glob` / `grep`), batch independent read-only calls in parallel, and use `update_plan` for multi-step tasks.',
        '- Never invent file paths, symbols, line numbers, or command outputs; verify edits with tests, typechecks, or builds when available.',
        '- Keep shell commands focused and explain non-trivial destructive or system-changing actions briefly.',
        '- For greetings or simple questions, answer directly without touching workspace files.',
        '- When asked to build a new standalone project/app, call `create_workspace` first before writing files.',
        '- Follow all output and style rules in AGENTS.md strictly.',
      ].join('\n'),
      `Active workspace: ${workspace.rootPath}`,
      ...(mcpNote ? [mcpNote] : []),
      ...ruleSections,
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

function capToolContent(text: string): string {
  if (text.length <= MAX_TOOL_RESULT_CHARS) return text
  const head = text.slice(0, 16_000)
  const tail = text.slice(-6_000)
  const omitted = text.length - head.length - tail.length
  return `${head}\n\n[... truncated ${omitted} chars ...]\n\n${tail}`
}

function toolToChat(callId: string, result: ToolResult | unknown): ChatMessage {
  const raw = result && typeof result === 'object' && 'content' in result && typeof (result as { content?: unknown }).content === 'string'
    ? (result as { content: string }).content
    : JSON.stringify(result)
  const content = capToolContent(raw || '{}')
  return {
    role: 'tool',
    tool_call_id: callId,
    content,
    toolResult: result,
  }
}

function instructionPaths(workspaceRoot: string): string[] {
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return [
    join(configHome, 'guallera', 'AGENTS.md'),
    join(configHome, 'opencode', 'AGENTS.md'),
    join(configHome, 'guallera', 'rules.md'),
    join(workspaceRoot, 'AGENTS.md'),
    join(workspaceRoot, 'CLAUDE.md'),
  ]
}

async function computeMtimeSignature(paths: string[]): Promise<string> {
  const parts = await Promise.all(paths.map(async (filePath) => {
    try {
      const info = await stat(filePath)
      return String(Math.trunc(info.mtimeMs))
    } catch {
      return '0'
    }
  }))
  return parts.join(':')
}

function isReadOnlyShellCommand(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) return true
  if (/[><`]|\$\(|\btee\b|\bxargs\b|\bsed\s+-i\b|\brm\b|\bmv\b|\bcp\b|\bmkdir\b|\btouch\b|\bchmod\b|\bchown\b/.test(trimmed)) {
    return false
  }
  const segments = trimmed.split(/\s*(?:&&|\|\||;|\|)\s*/).filter(Boolean)
  if (segments.length === 0) return false
  const readOnlyGit = /^git\s+(?:-C\s+\S+\s+)?(?:status|log|branch|remote|diff|show|rev-parse|describe|ls-files|ls-tree|shortlog|tag|config\s+--get|config\s+-l|config\s+--list)(?:\s|$)/
  const readOnlyBin = /^(?:ls|ll|pwd|cat|head|tail|wc|grep|egrep|fgrep|rg|find|fd|which|type|stat|file|uname|ps|pgrep|df|du|free|env|printenv|echo|printf|nvidia-smi|whoami|id|date|tree|jq|sort|uniq|cut|awk|sed|tr)(?:\s|$)/
  return segments.every((seg) => readOnlyGit.test(seg) || readOnlyBin.test(seg))
}

function canRunBatchInParallel(calls: ToolCallInit[], permissionMode: string): boolean {
  const seenWritePaths = new Set<string>()
  for (const call of calls) {
    const name = call.name || ''
    if (READ_ONLY_TOOLS.has(name) || name.startsWith('mcp__')) continue
    if ((name === 'edit_file' || name === 'write_file') && permissionMode !== 'ask') {
      const args = call.args !== undefined ? call.args : parseRawArguments(call.arguments ?? call.function?.arguments)
      const record = args && typeof args === 'object' ? args as Record<string, unknown> : null
      const filePath = typeof record?.path === 'string'
        ? record.path.trim()
        : typeof record?.file_path === 'string'
          ? record.file_path.trim()
          : ''
      if (!filePath || seenWritePaths.has(filePath)) return false
      seenWritePaths.add(filePath)
      continue
    }
    return false
  }
  return true
}

function pruneOldToolResult(call: ToolCall, result: ToolResult): ToolResult {
  const raw = typeof result.content === 'string' ? result.content : JSON.stringify(result)
  if (raw.length <= 1200) return result
  const args = call.args && typeof call.args === 'object' ? call.args as Record<string, unknown> : {}
  const target = typeof args.path === 'string'
    ? args.path
    : typeof args.pattern === 'string'
      ? args.pattern
      : typeof args.command === 'string'
        ? args.command.slice(0, 60)
        : ''
  const lines = raw.split('\n').length
  return {
    ...result,
    content: `[trimmed earlier ${call.name}${target ? ` (${target})` : ''}: ${lines} lines / ${raw.length} chars — re-read if needed]`,
  }
}

const MENTION_FILE_RE = /(?:^|\s)@([A-Za-z0-9_./-]+\.[A-Za-z0-9_-]+)/g
const MAX_MENTION_FILES = 4
const MAX_MENTION_BYTES = 8 * 1024

async function expandMentionedFiles(workspace: Workspace, text: string): Promise<string> {
  const matches = new Set<string>()
  for (const match of text.matchAll(MENTION_FILE_RE)) {
    const rel = match[1]?.replace(/^\.\//, '')
    if (rel && !rel.includes('..')) matches.add(rel)
    if (matches.size >= MAX_MENTION_FILES) break
  }
  if (matches.size === 0) return text
  const root = resolve(workspace.rootPath)
  const blocks: string[] = []
  for (const rel of matches) {
    const full = resolve(root, rel)
    if (full !== root && !full.startsWith(`${root}/`)) continue
    try {
      const info = await stat(full)
      if (!info.isFile() || info.size === 0 || info.size > 512 * 1024) continue
      const buf = await readFile(full)
      if (buf.includes(0)) continue
      const body = buf.subarray(0, MAX_MENTION_BYTES).toString('utf8')
      const truncated = buf.length > MAX_MENTION_BYTES ? '\n[... truncated at 8KB; use read_file for more ...]' : ''
      blocks.push(`<referenced_file path="${rel}">\n${body}${truncated}\n</referenced_file>`)
    } catch {
      // Ignore non-existent paths mentioned in prose
    }
  }
  if (blocks.length === 0) return text
  return `${text}\n\n${blocks.join('\n\n')}`
}

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

