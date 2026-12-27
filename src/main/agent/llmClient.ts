import type {
  CustomEndpoint,
  RoleBinding,
  RoleName,
  RigSnapshot,
  RigTelemetry,
} from '../../shared/types'
import { resolveRoleBinding } from '../rigs/rigConfig'
import type { RigManager } from '../rigs/rigManager'
import { normalizeHttpUrl } from '../rigs/rigUtils'
import type { FetchLike } from '../rigs/rigUtils'

export type LLMProtocol = 'openai' | 'anthropic'
export type ChatRole = 'system' | 'user' | 'assistant' | 'tool'

export interface ChatTextPart {
  type: 'text'
  text: string
}

export interface ChatImagePart {
  type: 'image' | 'image_url'
  data?: string
  mimeType?: string
  mediaType?: string
  url?: string
  image_url?: { url: string }
  source?: {
    type?: 'base64' | 'url' | 'string'
    media_type?: string
    data?: string
    url?: string
  }
}

export interface ChatMessageContentObject {
  text: string
  images?: string[]
}

export type ChatContentPart = ChatTextPart | ChatImagePart
export type ChatMessageContent = string | ChatContentPart[] | ChatMessageContentObject | null

export interface ToolCallInit {
  id: string
  name?: string
  args?: unknown
  arguments?: string
  type?: 'function'
  function?: { name: string; arguments: string }
  callId?: string
  error?: string
}

export interface ChatMessage {
  role: ChatRole
  content?: ChatMessageContent
  images?: string[]
  tool_call_id?: string
  callId?: string
  tool_calls?: ToolCallInit[]
  toolCalls?: ToolCallInit[]
  assistantToolCalls?: ToolCallInit[]
  reasoning_content?: string
  thought?: string
  thoughtText?: string | null
  thinkingSignature?: string
  toolResult?: unknown
}

export interface UsageMetrics {
  promptTokens: number | null
  completionTokens: number | null
  cachedTokens: number | null
  totalTokens: number | null
  ttftMs: number | null
  prefillTps: number | null
  decodeTps: number | null
  prompt_tokens?: number | null
  completion_tokens?: number | null
  cached_tokens?: number | null
  total_tokens?: number | null
  ttft_ms?: number | null
  prefill_tps?: number | null
  decode_tps?: number | null
}

export interface LLMTarget {
  role: RoleName
  rigId: string
  binding: RoleBinding
  protocol: LLMProtocol
  model: string
  modelId: string
  endpoint: string
  url: string
  requestUrl: string
  apiKey?: string
  headers: Record<string, string>
  telemetry?: RigTelemetry
  contextSize: number
  supportsVision: boolean
  customEndpoint?: CustomEndpoint
}

export interface ToolDefinition {
  name?: string
  description?: string
  parameters?: object
  input_schema?: object
  inputSchema?: object
  schema?: object
  type?: 'function'
  function?: {
    name: string
    description?: string
    parameters?: object
  }
}

export type ToolChoice = string | Record<string, unknown>

export interface StreamOptions {
  role?: RoleName
  target?: LLMTarget
  model?: string
  tools?: readonly ToolDefinition[]
  toolChoice?: ToolChoice
  signal?: AbortSignal
  onEvent?: (event: LLMStreamEvent) => void
  temperature?: number
  maxTokens?: number
  max_tokens?: number
  topP?: number
  top_p?: number
  stop?: string | string[]
  headers?: Record<string, string>
  apiKey?: string
  extra?: Record<string, unknown>
  params?: Record<string, unknown>
  thinking?: Record<string, unknown>
  thinkingBudget?: number
  reasoningEffort?: string
}

export interface StreamRequest extends StreamOptions {
  messages: ChatMessage[]
}

export interface ThoughtDeltaEvent {
  type: 'thought'
  kind: 'thought'
  delta: string
  elapsedMs: number
  thoughtDurationMs: number
}

export interface ContentDeltaEvent {
  type: 'content'
  kind: 'content'
  delta: string
  elapsedMs: number
}

export interface ToolCallStreamEvent {
  type: 'tool_call'
  kind: 'tool_call'
  phase: 'start' | 'delta' | 'done'
  index: number
  call: ToolCallInit
  argumentsDelta?: string
  elapsedMs: number
}

export interface UsageStreamEvent {
  type: 'usage'
  kind: 'usage'
  usage: UsageMetrics
  elapsedMs: number
}

export interface DoneStreamEvent {
  type: 'done'
  kind: 'done'
  response: AssistantResponse
  elapsedMs: number
}

export interface ErrorStreamEvent {
  type: 'error'
  kind: 'error'
  error: Error
  message: string
  elapsedMs: number
}

export type LLMStreamEvent =
  | ThoughtDeltaEvent
  | ContentDeltaEvent
  | ToolCallStreamEvent
  | UsageStreamEvent
  | DoneStreamEvent
  | ErrorStreamEvent

export type StreamEvent = LLMStreamEvent

export interface AssistantResponse {
  content: string
  thought: string
  thoughtText: string | null
  reasoning: string
  reasoning_content: string
  thinking: string
  thoughtDurationMs: number | null
  toolCalls: ToolCallInit[]
  tool_calls: ToolCallInit[]
  usage: UsageMetrics
  finishReason: string | null
  finish_reason: string | null
  model: string
  target: LLMTarget
  elapsedMs: number
}

export interface LLMClientOptions {
  fetch?: FetchLike
  apiKey?: string
  openaiApiKey?: string
  anthropicApiKey?: string
  headers?: Record<string, string>
  role?: RoleName
  model?: string
  now?: () => number
  supportsVision?: boolean | ((target: LLMTarget) => boolean)
}

export class LLMClientError extends Error {
  readonly status: number
  readonly body: string
  readonly protocol: LLMProtocol

  constructor(message: string, status: number, body: string, protocol: LLMProtocol) {
    super(message)
    this.name = 'LLMClientError'
    this.status = status
    this.body = body
    this.protocol = protocol
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    const parsed = asNumber(value)
    if (parsed != null) return parsed
  }
  return null
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    const parsed = asString(value)
    if (parsed != null) return parsed
  }
  return null
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'Unknown error'
}

function abortError(signal: AbortSignal | undefined): Error {
  if (signal?.reason instanceof Error) return signal.reason
  return new DOMException('The operation was aborted', 'AbortError')
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError(signal)
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError(signal))
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortError(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function normalizeBaseUrl(value: string): string {
  return normalizeHttpUrl(value).replace(/\/+$/, '')
}

function requestUrl(endpoint: string, protocol: LLMProtocol): string {
  const base = normalizeBaseUrl(endpoint)
  if (base.endsWith('/chat/completions') || base.endsWith('/messages')) return base
  const suffix = protocol === 'anthropic' ? '/messages' : '/chat/completions'
  return base.endsWith('/v1') ? `${base}${suffix}` : `${base}/v1${suffix}`
}

function normalizeMimeType(value: string | undefined): string {
  const mime = value?.trim().toLowerCase() ?? 'image/png'
  return mime === 'image/jpg' ? 'image/jpeg' : mime
}

function imageDataUrl(part: ChatImagePart | string): string | null {
  if (typeof part === 'string') {
    if (!part) return null
    if (part.startsWith('data:') || /^https?:\/\//i.test(part)) return part
    return `data:image/png;base64,${part}`
  }
  const raw = part.data ?? part.url ?? part.image_url?.url ?? part.source?.data ?? part.source?.url
  if (!raw) return null
  if (raw.startsWith('data:') || /^https?:\/\//i.test(raw)) return raw
  const mime = part.mimeType ?? part.mediaType ?? part.source?.media_type
  return `data:${normalizeMimeType(mime)};base64,${raw}`
}

function imageSourceFromUrl(dataUrl: string): Record<string, unknown> | null {
  if (/^https?:\/\//i.test(dataUrl)) return { type: 'url', url: dataUrl }
  const match = /^data:([^;,]+)(?:;base64)?,(.*)$/s.exec(dataUrl)
  if (!match) return null
  return {
    type: 'base64',
    media_type: normalizeMimeType(match[1]),
    data: match[2] ?? '',
  }
}

function imageSource(part: ChatImagePart | string): Record<string, unknown> | null {
  if (typeof part === 'string') {
    const dataUrl = imageDataUrl(part)
    return dataUrl == null ? null : imageSourceFromUrl(dataUrl)
  }
  const source = part.source
  if (source?.type === 'url' && source.url) return { type: 'url', url: source.url }
  const raw = part.data ?? part.url ?? part.image_url?.url ?? source?.data ?? source?.url
  if (!raw) return null
  if (/^https?:\/\//i.test(raw)) return { type: 'url', url: raw }
  const dataUrl = imageDataUrl(part)
  return dataUrl == null ? null : imageSourceFromUrl(dataUrl)
}

function contentObject(value: unknown): ChatMessageContentObject | null {
  const record = asRecord(value)
  if (!record || typeof record.text !== 'string') return null
  return {
    text: record.text,
    images: Array.isArray(record.images)
      ? record.images.filter((image): image is string => typeof image === 'string')
      : undefined,
  }
}

function contentToText(value: ChatMessageContent | undefined, toolResult?: unknown): string {
  if (typeof value === 'string') return value
  if (value == null && toolResult != null) {
    return typeof toolResult === 'string' ? toolResult : JSON.stringify(toolResult) ?? String(toolResult)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const object = contentObject(value)
    if (object) return object.text
  }
  if (Array.isArray(value)) {
    return value.map((part) => part.type === 'text' ? part.text : '').join('')
  }
  return ''
}

function imagePartsFromMessage(message: ChatMessage): ChatImagePart[] {
  const parts: ChatImagePart[] = []
  const content = message.content
  if (Array.isArray(content)) {
    for (const part of content) {
      if (part.type === 'image' || part.type === 'image_url') parts.push(part)
    }
  } else if (content && typeof content === 'object') {
    const object = contentObject(content)
    if (object?.images) {
      for (const image of object.images) parts.push({ type: 'image', data: image })
    }
  }
  for (const image of message.images ?? []) parts.push({ type: 'image', data: image })
  return parts
}

function withoutThinkBlocks(value: string): string {
  return value.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/gi, '')
}

function openAIContent(message: ChatMessage, stripThink = false): string | Array<Record<string, unknown>> | null {
  const images = imagePartsFromMessage(message)
  const clean = (value: string): string => stripThink ? withoutThinkBlocks(value) : value
  if (Array.isArray(message.content) || images.length > 0) {
    const parts: Array<Record<string, unknown>> = []
    if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part.type === 'text') parts.push({ type: 'text', text: clean(part.text) })
      }
    } else {
      const text = clean(contentToText(message.content, message.toolResult))
      if (text) parts.push({ type: 'text', text })
    }
    for (const image of images) {
      const url = imageDataUrl(image)
      if (url) parts.push({ type: 'image_url', image_url: { url } })
    }
    return parts
  }
  const text = clean(contentToText(message.content, message.toolResult))
  return text || (message.role === 'assistant' ? null : '')
}

function rawToolArguments(call: ToolCallInit): string {
  return call.arguments
    ?? call.function?.arguments
    ?? (call.args === undefined ? '{}' : JSON.stringify(call.args) ?? '{}')
}

function openAIToolCall(call: ToolCallInit): Record<string, unknown> {
  const name = call.name || call.function?.name || 'unknown'
  return {
    id: call.id || call.callId || `call_${name}`,
    type: 'function',
    function: { name, arguments: rawToolArguments(call) },
  }
}

function anthropicToolUse(call: ToolCallInit): Record<string, unknown> {
  const name = call.name || call.function?.name || 'unknown'
  const rawArguments = rawToolArguments(call)
  let input: unknown = {}
  if (rawArguments.trim()) {
    try {
      input = JSON.parse(rawArguments) as unknown
    } catch {
      input = rawArguments
    }
  }
  return { type: 'tool_use', id: call.id || call.callId || `tool_${name}`, name, input }
}

interface ToolDefinitionParts {
  name: string
  description?: string
  parameters: object
}

function toolDefinitionParts(tool: ToolDefinition): ToolDefinitionParts | null {
  const nested = tool.function
  const name = tool.name ?? nested?.name
  if (!name) return null
  return {
    name,
    description: tool.description ?? nested?.description,
    parameters: tool.input_schema ?? tool.inputSchema ?? tool.parameters ?? tool.schema ?? nested?.parameters ?? { type: 'object', properties: {} },
  }
}

function convertedTools(tools: readonly ToolDefinition[] | undefined): ToolDefinitionParts[] {
  return (tools ?? []).map(toolDefinitionParts).filter((tool): tool is ToolDefinitionParts => tool != null)
}

function openAITools(tools: readonly ToolDefinition[] | undefined): Array<Record<string, unknown>> | undefined {
  const converted = convertedTools(tools).map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }))
  return converted.length > 0 ? converted : undefined
}

function anthropicTools(tools: readonly ToolDefinition[] | undefined): Array<Record<string, unknown>> | undefined {
  const converted = convertedTools(tools).map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }))
  return converted.length > 0 ? converted : undefined
}

function messagesToAnthropic(messages: ChatMessage[]): { messages: Array<Record<string, unknown>>; system: string | undefined } {
  const systemParts: string[] = []
  const output: Array<Record<string, unknown>> = []
  for (const message of messages) {
    if (message.role === 'system') {
      const text = contentToText(message.content, message.toolResult)
      if (text) systemParts.push(text)
      continue
    }
    if (message.role === 'tool') {
      const text = contentToText(message.content, message.toolResult)
      const result: Record<string, unknown> = {
        type: 'tool_result',
        tool_use_id: message.tool_call_id ?? message.callId ?? '',
        content: text || '{}',
      }
      const images = imagePartsFromMessage(message)
      if (images.length > 0) {
        const resultParts: Array<Record<string, unknown>> = [{ type: 'text', text: text || '{}' }]
        for (const image of images) {
          const source = imageSource(image)
          if (source) resultParts.push({ type: 'image', source })
        }
        result.content = resultParts
      }
      const previous = output[output.length - 1]
      if (previous?.role === 'user' && Array.isArray(previous.content)
        && previous.content.every((part) => asRecord(part)?.type === 'tool_result')) {
        ;(previous.content as Array<Record<string, unknown>>).push(result)
      } else {
        output.push({ role: 'user', content: [result] })
      }
      continue
    }
    if (message.role === 'assistant') {
      const content: Array<Record<string, unknown>> = []
      const text = withoutThinkBlocks(contentToText(message.content))
      if (text) content.push({ type: 'text', text })
      const thought = message.reasoning_content ?? message.thought ?? message.thoughtText ?? undefined
      if (thought && message.thinkingSignature) {
        content.push({ type: 'thinking', thinking: thought, signature: message.thinkingSignature })
      }
      const calls = message.tool_calls ?? message.toolCalls ?? message.assistantToolCalls ?? []
      for (const call of calls) content.push(anthropicToolUse(call))
      output.push({ role: 'assistant', content })
      continue
    }
    const content: Array<Record<string, unknown>> = []
    const text = contentToText(message.content, message.toolResult)
    if (text) content.push({ type: 'text', text })
    for (const image of imagePartsFromMessage(message)) {
      const source = imageSource(image)
      if (source) content.push({ type: 'image', source })
    }
    if (content.length === 0) content.push({ type: 'text', text: '' })
    output.push({ role: 'user', content })
  }
  return { messages: output, system: systemParts.length > 0 ? systemParts.join('\n') : undefined }
}

interface ThinkDelta {
  kind: 'thought' | 'content'
  text: string
}

function longestTagPrefix(value: string, tag: string): number {
  const maximum = Math.min(value.length, tag.length - 1)
  for (let length = maximum; length > 0; length -= 1) {
    if (value.endsWith(tag.slice(0, length))) return length
  }
  return 0
}

class ThinkStreamParser {
  private buffer = ''
  private inThink = false

  push(value: string): ThinkDelta[] {
    if (!value) return []
    this.buffer += value
    const output: ThinkDelta[] = []
    while (this.buffer) {
      const tag = this.inThink ? '</think>' : '<think>'
      const index = this.buffer.indexOf(tag)
      if (index >= 0) {
        const before = this.buffer.slice(0, index)
        if (before) output.push({ kind: this.inThink ? 'thought' : 'content', text: before })
        this.buffer = this.buffer.slice(index + tag.length)
        this.inThink = !this.inThink
        continue
      }
      const hold = longestTagPrefix(this.buffer, tag)
      const length = this.buffer.length - hold
      if (length <= 0) break
      const text = this.buffer.slice(0, length)
      this.buffer = this.buffer.slice(length)
      output.push({ kind: this.inThink ? 'thought' : 'content', text })
    }
    return output
  }

  finish(): ThinkDelta[] {
    if (!this.buffer) return []
    const text = this.buffer
    this.buffer = ''
    return [{ kind: this.inThink ? 'thought' : 'content', text }]
  }
}

class SseParser {
  private buffer = ''
  private dataLines: string[] = []
  private done = false

  constructor(
    private readonly onData: (data: string) => void,
    private readonly onDone: () => void,
  ) {}

  feed(chunk: string, final = false): void {
    if (this.done) return
    this.buffer += chunk
    while (!this.done) {
      const match = /[\r\n]/.exec(this.buffer)
      if (!match) break
      const index = match.index
      if (this.buffer[index] === '\r' && index + 1 === this.buffer.length && !final) break
      const line = this.buffer.slice(0, index)
      const separatorLength = this.buffer[index] === '\r' && this.buffer[index + 1] === '\n' ? 2 : 1
      this.buffer = this.buffer.slice(index + separatorLength)
      this.processLine(line)
    }
    if (final && !this.done) {
      if (this.buffer) {
        const line = this.buffer
        this.buffer = ''
        this.processLine(line)
      }
      this.dispatch()
    }
  }

  private processLine(line: string): void {
    if (line === '') {
      this.dispatch()
      return
    }
    if (line.startsWith(':')) return
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    let value = colon < 0 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') this.dataLines.push(value)
  }

  private dispatch(): void {
    if (this.dataLines.length === 0) return
    const data = this.dataLines.join('\n')
    this.dataLines = []
    if (!data.trim()) return
    if (data.trim() === '[DONE]') {
      this.done = true
      this.onDone()
      return
    }
    this.onData(data)
  }
}

function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown
}

interface ToolCallState {
  index: number
  id: string
  name: string
  arguments: string
  started: boolean
  finalized: boolean
}

function parseToolArguments(raw: string): { args: unknown; error?: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { args: {} }
  try {
    return { args: JSON.parse(trimmed) as unknown }
  } catch (firstError) {
    // Attempt lightweight recovery for common local-model JSON quirks (fences, trailing commas)
    const unfenced = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .replace(/,\s*([}\]])/g, '$1')
      .trim()
    try {
      return { args: JSON.parse(unfenced) as unknown }
    } catch {
      // Try extracting the first balanced JSON object
      const start = unfenced.indexOf('{')
      const end = unfenced.lastIndexOf('}')
      if (start >= 0 && end > start) {
        try {
          return { args: JSON.parse(unfenced.slice(start, end + 1)) as unknown }
        } catch {
          // Fall through to error
        }
      }
      return { args: raw, error: `Invalid tool arguments JSON: ${errorMessage(firstError)}` }
    }
  }
}

function toolCallSnapshot(state: ToolCallState): ToolCallInit {
  const parsed = parseToolArguments(state.arguments)
  const id = state.id || `call_${state.index + 1}`
  const name = state.name || 'unknown'
  return {
    id,
    callId: id,
    name,
    args: parsed.args,
    arguments: state.arguments,
    type: 'function',
    function: { name, arguments: state.arguments },
    ...(parsed.error ? { error: parsed.error } : {}),
  }
}

function emptyUsage(): UsageMetrics {
  return {
    promptTokens: null,
    completionTokens: null,
    cachedTokens: null,
    totalTokens: null,
    ttftMs: null,
    prefillTps: null,
    decodeTps: null,
  }
}

function usageSnapshot(usage: UsageMetrics): UsageMetrics {
  return {
    ...usage,
    prompt_tokens: usage.promptTokens,
    completion_tokens: usage.completionTokens,
    cached_tokens: usage.cachedTokens,
    total_tokens: usage.totalTokens,
    ttft_ms: usage.ttftMs,
    prefill_tps: usage.prefillTps,
    decode_tps: usage.decodeTps,
  }
}

class StreamAccumulator {
  private readonly target: LLMTarget
  private readonly emit: (event: LLMStreamEvent) => void
  private readonly now: () => number
  private readonly startedAt: number
  private content = ''
  private thought = ''
  private readonly thinkParser = new ThinkStreamParser()
  private thoughtStartedAt: number | null = null
  private thoughtLastAt: number | null = null
  private firstOutputAt: number | null = null
  private lastOutputAt: number | null = null
  private readonly toolStates = new Map<number, ToolCallState>()
  private nextToolIndex = 0
  private usage: UsageMetrics = emptyUsage()
  private finishReason: string | null = null
  private responseModel: string | null = null

  constructor(target: LLMTarget, emit: (event: LLMStreamEvent) => void, now: () => number) {
    this.target = target
    this.emit = emit
    this.now = now
    this.startedAt = now()
  }

  processPayload(payload: unknown): void {
    const root = asRecord(payload)
    if (!root) return
    const model = asString(root.model)
    if (model) this.responseModel = model
    const modelFromMessage = asRecord(root.message)
    const nestedModel = asString(modelFromMessage?.model)
    if (nestedModel) this.responseModel = nestedModel
    if (this.readUsage(root)) this.emitUsage()
    const error = asRecord(root.error)
    if (error) {
      const message = asString(error.message) ?? 'LLM request failed'
      throw new Error(message)
    }
    if (typeof root.error === 'string') throw new Error(root.error)
    if (this.target.protocol === 'openai') this.processOpenAI(root)
    else this.processAnthropic(root)
  }

  private processOpenAI(root: Record<string, unknown>): void {
    const choices = asArray(root.choices)
    if (choices.length === 0) return
    for (const value of choices) {
      const choice = asRecord(value)
      if (!choice) continue
      const finish = asString(choice.finish_reason)
      if (finish) this.finishReason = finish
      const delta = asRecord(choice.delta) ?? asRecord(choice.message) ?? {}
      const reasoning = firstString(delta.reasoning_content, delta.reasoning)
      if (reasoning) this.emitThought(reasoning)
      const content = delta.content
      if (typeof content === 'string') this.processText(content)
      else if (Array.isArray(content)) {
        for (const part of content) {
          const record = asRecord(part)
          if (record?.type === 'text' && typeof record.text === 'string') this.processText(record.text)
        }
      } else if (content && typeof content === 'object') {
        const object = contentObject(content)
        if (object) this.processText(object.text)
      }
      this.processOpenAIToolCalls(asArray(delta.tool_calls ?? delta.toolCalls))
    }
  }

  private processOpenAIToolCalls(calls: unknown[]): void {
    for (let position = 0; position < calls.length; position += 1) {
      const value = calls[position]
      const call = asRecord(value)
      if (!call) continue
      const fn = asRecord(call.function)
      const id = firstString(call.id, call.callId)
      const name = firstString(call.name, fn?.name)
      const rawArguments = firstString(fn?.arguments, call.arguments)
        ?? (call.args !== undefined ? JSON.stringify(call.args) : undefined)
        ?? (fn?.arguments !== undefined && typeof fn.arguments !== 'string' ? JSON.stringify(fn.arguments) : undefined)
      const explicitIndex = asNumber(call.index)
      let index = explicitIndex
      if (index == null && id) {
        index = [...this.toolStates.values()].find((state) => state.id === id && !state.finalized)?.index ?? null
      }
      if (index == null && name) {
        index = [...this.toolStates.values()].find((state) => state.name === name && !state.finalized)?.index ?? null
      }
      if (index == null) index = position < this.nextToolIndex ? position : this.nextToolIndex
      const state = this.toolState(index, id, name)
      if (rawArguments) this.appendToolArguments(state, rawArguments)
      else if (id || name) this.emitToolUpdate(state, 'delta')
    }
  }

  private processAnthropic(root: Record<string, unknown>): void {
    const type = asString(root.type)
    if (type === 'message_start') {
      const message = asRecord(root.message)
      if (message) {
        const model = asString(message.model)
        if (model) this.responseModel = model
        this.readUsage(message)
      }
      return
    }
    if (type === 'message_delta') {
      const delta = asRecord(root.delta)
      const stop = firstString(delta?.stop_reason, root.stop_reason)
      if (stop) this.finishReason = stop
      this.readUsage(root)
      return
    }
    if (type === 'message_stop') {
      if (!this.finishReason) this.finishReason = 'stop'
      return
    }
    if (type === 'content_block_start') {
      const index = asNumber(root.index) ?? 0
      const block = asRecord(root.content_block)
      if (!block) return
      if (block.type === 'thinking' || block.type === 'redacted_thinking') {
        const thinking = firstString(block.thinking, block.data)
        if (thinking) this.emitThought(thinking)
      } else if (block.type === 'text') {
        const text = asString(block.text)
        if (text) this.processText(text)
      } else if (block.type === 'tool_use') {
        const input = block.input
        const raw = input && typeof input === 'object' && Object.keys(input).length === 0
          ? ''
          : input === undefined ? '' : JSON.stringify(input) ?? ''
        const state = this.toolState(index, asString(block.id), asString(block.name))
        if (raw) this.appendToolArguments(state, raw)
      }
      return
    }
    if (type === 'content_block_delta') {
      const index = asNumber(root.index) ?? 0
      const delta = asRecord(root.delta)
      if (!delta) return
      const deltaType = asString(delta.type)
      if (deltaType === 'thinking_delta' || deltaType === 'redacted_thinking') {
        const text = firstString(delta.thinking, delta.text)
        if (text) this.emitThought(text)
      } else if (deltaType === 'text_delta') {
        const text = asString(delta.text)
        if (text) this.processText(text)
      } else if (deltaType === 'input_json_delta') {
        const text = firstString(delta.partial_json, delta.input_json)
        if (text) this.appendToolArguments(this.toolState(index), text)
      }
      return
    }
    if (type === 'content_block_stop') {
      const index = asNumber(root.index) ?? 0
      const state = this.toolStates.get(index)
      if (state) this.finalizeTool(state)
      return
    }
    const message = asRecord(root.message)
    const source = message ?? root
    const content = source.content
    if (typeof content === 'string') this.processText(content)
    else if (Array.isArray(content)) {
      for (const value of content) {
        const block = asRecord(value)
        if (!block) continue
        if (block.type === 'thinking' || block.type === 'redacted_thinking') {
          const thinking = firstString(block.thinking, block.data)
          if (thinking) this.emitThought(thinking)
        } else if (block.type === 'text') {
          const text = asString(block.text)
          if (text) this.processText(text)
        } else if (block.type === 'tool_use') {
          const state = this.toolState(this.nextToolIndex, asString(block.id), asString(block.name))
          const input = block.input
          const raw = input === undefined ? '' : JSON.stringify(input) ?? ''
          if (raw) this.appendToolArguments(state, raw)
        }
      }
    }
    const stop = firstString(source.stop_reason, root.stop_reason)
    if (stop) this.finishReason = stop
  }

  private processText(value: string): void {
    for (const delta of this.thinkParser.push(value)) {
      if (delta.kind === 'thought') this.emitThought(delta.text)
      else this.emitContent(delta.text)
    }
  }

  private toolState(index: number, id?: string | null, name?: string | null): ToolCallState {
    let state = this.toolStates.get(index)
    if (!state) {
      state = {
        index,
        id: id ?? `call_${index + 1}`,
        name: name ?? '',
        arguments: '',
        started: false,
        finalized: false,
      }
      this.toolStates.set(index, state)
      this.nextToolIndex = Math.max(this.nextToolIndex, index + 1)
    } else {
      if (id) state.id = id
      if (name) state.name = name
    }
    if (!state.started) {
      state.started = true
      this.markOutput()
      this.emitToolUpdate(state, 'start')
    }
    return state
  }

  private appendToolArguments(state: ToolCallState, delta: string): void {
    if (!delta) return
    state.arguments += delta
    this.markOutput()
    this.emitToolUpdate(state, 'delta', delta)
  }

  private emitToolUpdate(state: ToolCallState, phase: 'start' | 'delta' | 'done', argumentsDelta?: string): void {
    this.markOutput()
    this.emit({
      type: 'tool_call',
      kind: 'tool_call',
      phase,
      index: state.index,
      call: toolCallSnapshot(state),
      ...(argumentsDelta ? { argumentsDelta } : {}),
      elapsedMs: Math.max(0, this.now() - this.startedAt),
    })
  }

  private finalizeTool(state: ToolCallState): void {
    if (state.finalized) return
    state.finalized = true
    this.emitToolUpdate(state, 'done')
  }

  private emitThought(value: string): void {
    if (!value) return
    const at = this.now()
    if (this.thoughtStartedAt == null) this.thoughtStartedAt = at
    this.thoughtLastAt = at
    this.thought += value
    this.markOutput(at)
    const duration = this.thoughtStartedAt == null ? 0 : Math.max(0, at - this.thoughtStartedAt)
    this.emit({
      type: 'thought',
      kind: 'thought',
      delta: value,
      elapsedMs: Math.max(0, at - this.startedAt),
      thoughtDurationMs: duration,
    })
  }

  private emitContent(value: string): void {
    if (!value) return
    const at = this.now()
    this.content += value
    this.markOutput(at)
    this.emit({
      type: 'content',
      kind: 'content',
      delta: value,
      elapsedMs: Math.max(0, at - this.startedAt),
    })
  }

  private markOutput(at = this.now()): void {
    if (this.firstOutputAt == null) this.firstOutputAt = at
    this.lastOutputAt = at
  }

  private readUsage(root: Record<string, unknown>): boolean {
    const usage = asRecord(root.usage)
    const message = asRecord(root.message)
    const messageUsage = asRecord(message?.usage)
    const metrics = asRecord(root.metrics)
    const sources = [usage, messageUsage, metrics, root].filter((source): source is Record<string, unknown> => source != null)
    let changed = false
    const prompt = firstNumber(...sources.flatMap((source) => [source.prompt_tokens, source.input_tokens]))
    const completion = firstNumber(...sources.flatMap((source) => [source.completion_tokens, source.output_tokens]))
    const details = asRecord(usage?.prompt_tokens_details ?? messageUsage?.prompt_tokens_details)
    const cached = firstNumber(
      details?.cached_tokens,
      ...sources.flatMap((source) => [
        source.cached_tokens,
        source.cache_read_input_tokens,
        source.cache_creation_input_tokens,
        source.prompt_cache_tokens,
      ]),
    )
    const total = firstNumber(...sources.flatMap((source) => [source.total_tokens]))
    const ttft = firstNumber(...sources.flatMap((source) => [source.ttft_ms, source.ttftMs, source.time_to_first_token_ms]))
    const prefill = firstNumber(...sources.flatMap((source) => [source.prefill_tps, source.prefillTps, source.prefill_tokens_per_second]))
    const decode = firstNumber(...sources.flatMap((source) => [source.decode_tps, source.decodeTps, source.decode_tokens_per_second]))
    if (prompt != null) {
      this.usage.promptTokens = prompt
      changed = true
    }
    if (completion != null) {
      this.usage.completionTokens = completion
      changed = true
    }
    if (cached != null) {
      this.usage.cachedTokens = cached
      changed = true
    }
    if (total != null) {
      this.usage.totalTokens = total
      changed = true
    }
    if (ttft != null) {
      this.usage.ttftMs = ttft
      changed = true
    }
    if (prefill != null) {
      this.usage.prefillTps = prefill
      changed = true
    }
    if (decode != null) {
      this.usage.decodeTps = decode
      changed = true
    }
    return changed
  }

  private emitUsage(): void {
    this.emit({
      type: 'usage',
      kind: 'usage',
      usage: usageSnapshot(this.usage),
      elapsedMs: Math.max(0, this.now() - this.startedAt),
    })
  }

  private extractXmlToolCalls(): void {
    const pattern = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi
    let match: RegExpExecArray | null
    let extracted = false
    while ((match = pattern.exec(this.content)) !== null) {
      const inner = match[1]?.trim()
      if (!inner) continue
      const parsed = parseToolArguments(inner)
      const record = asRecord(parsed.args)
      const name = firstString(record?.name, asRecord(record?.function)?.name)
      if (!name) continue
      const rawArgs = record?.arguments ?? record?.args ?? asRecord(record?.function)?.arguments ?? {}
      const argsJson = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs) ?? '{}'
      const state = this.toolState(this.nextToolIndex, `call_xml_${this.nextToolIndex + 1}`, name)
      this.appendToolArguments(state, argsJson)
      extracted = true
    }
    if (extracted) {
      this.content = this.content.replace(pattern, '').trim()
    }
  }

  private finishedResponse: AssistantResponse | null = null

  finish(): AssistantResponse {
    if (this.finishedResponse) return this.finishedResponse
    for (const delta of this.thinkParser.finish()) {
      if (delta.kind === 'thought') this.emitThought(delta.text)
      else this.emitContent(delta.text)
    }
    if (this.toolStates.size === 0 && this.content.includes('<tool_call>')) {
      this.extractXmlToolCalls()
    }
    for (const state of [...this.toolStates.values()].sort((a, b) => a.index - b.index)) this.finalizeTool(state)
    const endedAt = this.now()
    if (this.usage.ttftMs == null && this.firstOutputAt != null) {
      this.usage.ttftMs = Math.max(0, this.firstOutputAt - this.startedAt)
    }
    if (this.usage.totalTokens == null
      && this.usage.promptTokens != null && this.usage.completionTokens != null) {
      this.usage.totalTokens = this.usage.promptTokens + this.usage.completionTokens
    }
    if (this.usage.prefillTps == null
      && this.usage.promptTokens != null && this.usage.promptTokens > 0
      && this.usage.ttftMs != null && this.usage.ttftMs > 0) {
      this.usage.prefillTps = this.usage.promptTokens / (this.usage.ttftMs / 1000)
    }
    const decodeStart = this.firstOutputAt ?? this.startedAt
    const decodeEnd = this.lastOutputAt ?? endedAt
    let decodeMs = decodeEnd - decodeStart
    if (decodeMs <= 0) decodeMs = endedAt - this.startedAt
    if (this.usage.decodeTps == null
      && this.usage.completionTokens != null && this.usage.completionTokens > 0 && decodeMs > 0) {
      this.usage.decodeTps = this.usage.completionTokens / (decodeMs / 1000)
    }
    if (this.usage.cachedTokens == null && this.target.telemetry?.promptCacheReusedTokens != null) {
      this.usage.cachedTokens = this.target.telemetry.promptCacheReusedTokens
    }
    if (this.usage.prefillTps == null && this.target.telemetry?.prefillTps) {
      this.usage.prefillTps = this.target.telemetry.prefillTps
    }
    if (this.usage.decodeTps == null && this.target.telemetry?.decodeTps) {
      this.usage.decodeTps = this.target.telemetry.decodeTps
    }
    const toolCalls = [...this.toolStates.values()]
      .sort((a, b) => a.index - b.index)
      .map(toolCallSnapshot)
    const thoughtDurationMs = this.thoughtStartedAt == null
      ? null
      : Math.max(0, (this.thoughtLastAt ?? this.thoughtStartedAt) - this.thoughtStartedAt)
    const response: AssistantResponse = {
      content: this.content,
      thought: this.thought,
      thoughtText: this.thought || null,
      reasoning: this.thought,
      reasoning_content: this.thought,
      thinking: this.thought,
      thoughtDurationMs,
      toolCalls,
      tool_calls: toolCalls,
      usage: usageSnapshot(this.usage),
      finishReason: this.finishReason,
      finish_reason: this.finishReason,
      model: this.responseModel ?? this.target.model,
      target: this.target,
      elapsedMs: Math.max(0, endedAt - this.startedAt),
    }
    this.finishedResponse = response
    this.emitUsage()
    this.emit({ type: 'done', kind: 'done', response, elapsedMs: response.elapsedMs })
    return response
  }
}

function messagesToOpenAI(messages: ChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((message) => {
    const result: Record<string, unknown> = {
      role: message.role,
      content: openAIContent(message, message.role === 'assistant'),
    }
    if (message.role === 'tool') {
      result.tool_call_id = message.tool_call_id ?? message.callId ?? ''
    }
    if (message.role === 'assistant') {
      const calls = message.tool_calls ?? message.toolCalls ?? message.assistantToolCalls ?? []
      if (calls.length > 0) result.tool_calls = calls.map(openAIToolCall)
      const reasoning = message.reasoning_content ?? message.thought ?? message.thoughtText ?? undefined
      if (reasoning) result.reasoning_content = reasoning
    }
    return result
  })
}

export class LLMClient {
  private readonly rigManager: RigManager
  private readonly fetcher: FetchLike
  private readonly options: LLMClientOptions
  private readonly now: () => number

  constructor(rigManager: RigManager, options?: LLMClientOptions)
  constructor(options: LLMClientOptions & { rigManager: RigManager })
  constructor(
    managerOrOptions: RigManager | (LLMClientOptions & { rigManager: RigManager }),
    options: LLMClientOptions = {},
  ) {
    const candidate = managerOrOptions as RigManager
    if (typeof candidate.getSnapshot === 'function') {
      this.rigManager = candidate
      this.options = { ...options }
    } else {
      const managerOptions = managerOrOptions as LLMClientOptions & { rigManager: RigManager }
      if (!managerOptions.rigManager) throw new Error('LLMClient requires a RigManager')
      const { rigManager: _rigManager, ...clientOptions } = managerOptions
      this.rigManager = managerOptions.rigManager
      this.options = clientOptions
    }
    this.fetcher = this.options.fetch ?? ((input, init) => fetch(input, init))
    this.now = this.options.now ?? (() => Date.now())
  }

  async resolveTarget(
    role: RoleName = this.options.role ?? 'orchestrator',
    signal?: AbortSignal,
    bindingOverride?: RoleBinding,
  ): Promise<LLMTarget> {
    throwIfAborted(signal)
    const snapshot: RigSnapshot = await this.rigManager.getSnapshot()
    throwIfAborted(signal)
    const binding = bindingOverride ?? resolveRoleBinding(snapshot.config, role, snapshot.rigs)
    const telemetry = snapshot.rigs.find((rig) => rig.rigId === binding.rigId)
    const customEndpoint = snapshot.config.endpoints.find((endpoint) => endpoint.id === binding.rigId)
    let rawEndpoint: string | null = null
    let protocol: LLMProtocol = 'openai'
    if (customEndpoint) {
      rawEndpoint = customEndpoint.url
      protocol = customEndpoint.protocol
    } else if (binding.rigId === 'rig-basalt-01') {
      rawEndpoint = snapshot.config.pc.endpoint
    } else if (binding.rigId === 'mac-splash-01') {
      rawEndpoint = snapshot.config.mac.endpoint
    } else if (telemetry?.endpoint) {
      rawEndpoint = telemetry.endpoint
    }
    if (!rawEndpoint) throw new Error(`No endpoint configured for rig ${binding.rigId}`)
    const endpoint = normalizeBaseUrl(rawEndpoint)
    let model = firstString(binding.modelId, this.options.model, telemetry?.activeModelId, telemetry?.activeModel)
    // Validate configured model against live /v1/models on local OpenAI-compatible rigs so stale aliases (e.g. "q8") never 404.
    if (protocol === 'openai' && (binding.rigId === 'mac-splash-01' || binding.rigId === 'rig-basalt-01')) {
      const served = await this.listServedModelIds(endpoint, signal)
      if (served.length > 0 && (!model || !served.includes(model))) {
        const preferredLive = firstString(telemetry?.activeModelId, telemetry?.activeModel)
        model = (preferredLive && served.includes(preferredLive)) ? preferredLive : served[0]!
      }
    }
    if (!model) model = await this.fallbackModel(binding.rigId, signal)
    if (!model) throw new Error(`No model available for rig ${binding.rigId}`)
    const apiKey = protocol === 'anthropic'
      ? this.options.anthropicApiKey ?? this.options.apiKey ?? process.env.ANTHROPIC_API_KEY ?? process.env.LLM_API_KEY
      : this.options.openaiApiKey ?? this.options.apiKey ?? process.env.OPENAI_API_KEY ?? process.env.LLM_API_KEY
    const headers = { ...this.options.headers }
    const target: LLMTarget = {
      role,
      rigId: binding.rigId,
      binding: { ...binding },
      protocol,
      model,
      modelId: model,
      endpoint,
      url: endpoint,
      requestUrl: requestUrl(endpoint, protocol),
      apiKey,
      headers,
      telemetry,
      contextSize: telemetry?.contextSize ?? 0,
      supportsVision: typeof this.options.supportsVision === 'boolean'
        ? this.options.supportsVision
        : /vision|multimodal|qwen|glm/i.test(model),
      customEndpoint,
    }
    if (typeof this.options.supportsVision === 'function') {
      target.supportsVision = this.options.supportsVision(target)
    }
    return target
  }

  private async listServedModelIds(endpoint: string, signal?: AbortSignal): Promise<string[]> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 1800)
    const onParentAbort = () => controller.abort()
    signal?.addEventListener('abort', onParentAbort, { once: true })
    try {
      const modelsUrl = endpoint.endsWith('/v1') ? `${endpoint}/models` : `${endpoint}/v1/models`
      const response = await this.fetcher(modelsUrl, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: controller.signal,
      })
      if (!response.ok) return []
      const payload = asRecord(parseJson(await response.text()))
      const dataList = asArray(payload?.data)
      const ids: string[] = []
      for (const entry of dataList) {
        const id = firstString(asRecord(entry)?.id)
        if (id) ids.push(id)
      }
      return ids
    } catch {
      return []
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onParentAbort)
    }
  }

  private async fallbackModel(rigId: string, signal?: AbortSignal): Promise<string | null> {
    try {
      const params = await this.rigManager.getParams(rigId)
      throwIfAborted(signal)
      if (params) {
        if ('modelPath' in params) {
          const model = firstString(params.modelPath)
          if (model) return model
        }
        if ('model' in params) {
          const model = firstString(params.model)
          if (model) return model
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error
      // Telemetry and model discovery are best-effort fallbacks.
    }
    try {
      const models = await this.rigManager.listModels(rigId)
      throwIfAborted(signal)
      for (const model of models) {
        const id = firstString(model.id, model.pathOrRepo)
        if (id) return id
      }
    } catch (error) {
      if (signal?.aborted) throw error
    }
    return null
  }

  private normalizeRequest(input: StreamRequest | ChatMessage[], options: StreamOptions): StreamRequest {
    if (Array.isArray(input)) return { ...options, messages: input }
    return { ...options, ...input }
  }

  private makeBody(request: StreamRequest, target: LLMTarget): Record<string, unknown> {
    const extra = { ...(request.params ?? {}), ...(request.extra ?? {}) }
    if (target.protocol === 'openai') {
      const body: Record<string, unknown> = {
        ...extra,
        model: target.model,
        messages: messagesToOpenAI(request.messages),
        stream: true,
      }
      const tools = openAITools(request.tools)
      if (tools) body.tools = tools
      if (request.toolChoice !== undefined) body.tool_choice = request.toolChoice
      if (request.temperature !== undefined) body.temperature = request.temperature
      if (request.maxTokens !== undefined || request.max_tokens !== undefined) {
        body.max_tokens = request.maxTokens ?? request.max_tokens
      }
      if (request.topP !== undefined || request.top_p !== undefined) body.top_p = request.topP ?? request.top_p
      if (request.stop !== undefined) body.stop = request.stop
      if (request.thinking) body.thinking = request.thinking
      if (request.reasoningEffort) body.reasoning_effort = request.reasoningEffort
      return body
    }
    const converted = messagesToAnthropic(request.messages)
    const body: Record<string, unknown> = {
      ...extra,
      model: target.model,
      messages: converted.messages,
      max_tokens: request.maxTokens ?? request.max_tokens ?? 4096,
      stream: true,
    }
    if (converted.system) body.system = converted.system
    const tools = anthropicTools(request.tools)
    if (tools) body.tools = tools
    if (request.toolChoice !== undefined) body.tool_choice = this.anthropicToolChoice(request.toolChoice)
    if (request.temperature !== undefined) body.temperature = request.temperature
    if (request.topP !== undefined || request.top_p !== undefined) body.top_p = request.topP ?? request.top_p
    if (request.stop !== undefined) body.stop_sequences = request.stop
    if (request.thinking) body.thinking = request.thinking
    else if (request.thinkingBudget !== undefined) {
      body.thinking = { type: 'enabled', budget_tokens: request.thinkingBudget }
    }
    if (request.reasoningEffort) body.reasoning_effort = request.reasoningEffort
    return body
  }

  private anthropicToolChoice(choice: ToolChoice): Record<string, unknown> | string {
    if (typeof choice === 'string') {
      if (choice === 'auto' || choice === 'none' || choice === 'required') return { type: choice }
      return { type: 'tool', name: choice }
    }
    if (choice.type === 'function') {
      const fn = asRecord(choice.function)
      const name = firstString(fn?.name, choice.name)
      if (name) return { type: 'tool', name }
    }
    return choice
  }

  private makeHeaders(request: StreamRequest, target: LLMTarget): Record<string, string> {
    const headers: Record<string, string> = {
      ...this.options.headers,
      ...target.headers,
      ...request.headers,
    }
    headers['content-type'] = 'application/json'
    headers.accept = 'text/event-stream'
    const apiKey = request.apiKey ?? target.apiKey
    if (target.protocol === 'anthropic') {
      headers['x-api-key'] = apiKey ?? ''
      headers['anthropic-version'] = '2023-06-01'
    } else if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`
    }
    if (target.protocol === 'anthropic' && !apiKey) delete headers['x-api-key']
    return headers
  }

  stream(request: StreamRequest, options?: StreamOptions): Promise<AssistantResponse>
  stream(messages: ChatMessage[], options?: StreamOptions): Promise<AssistantResponse>
  async stream(input: StreamRequest | ChatMessage[], options: StreamOptions = {}): Promise<AssistantResponse> {
    const request = this.normalizeRequest(input, options)
    const signal = request.signal
    const requestStartedAt = this.now()
    let accumulator: StreamAccumulator | null = null
    let activeTarget: LLMTarget | null = null
    const emit = (event: LLMStreamEvent): void => request.onEvent?.(event)
    try {
      throwIfAborted(signal)
      const role = request.role ?? this.options.role ?? 'orchestrator'
      const resolved = request.target ?? await this.resolveTarget(role, signal)
      const target = request.model
        ? { ...resolved, model: request.model, modelId: request.model }
        : resolved
      activeTarget = target
      accumulator = new StreamAccumulator(target, emit, this.now)
      const response = await raceWithAbort(this.fetcher(target.requestUrl, {
        method: 'POST',
        headers: this.makeHeaders(request, target),
        body: JSON.stringify(this.makeBody(request, target)),
        signal,
      }), signal)
      if (!response.ok) {
        const body = await raceWithAbort(response.text(), signal)
        let detail = body.trim()
        try {
          const parsed = asRecord(parseJson(body))
          const apiError = asRecord(parsed?.error)
          detail = firstString(apiError?.message, parsed?.message) ?? detail
        } catch {
          // Keep the original response body when it is not JSON.
        }
        throw new LLMClientError(
          `LLM request failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
          response.status,
          body,
          target.protocol,
        )
      }
      await this.consumeResponse(response, accumulator, signal)
      return accumulator.finish()
    } catch (error) {
      let normalized: Error
      if (signal?.aborted) {
        normalized = abortError(signal)
      } else {
        const raw = error instanceof Error ? error : new Error(errorMessage(error))
        const cause = (raw as { cause?: { code?: string; message?: string } }).cause
        const code = cause?.code
        if (raw.message === 'fetch failed' || code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'ENOTFOUND') {
          const detail = code ?? cause?.message ?? raw.message
          const where = activeTarget ? ` (${activeTarget.rigId} at ${activeTarget.endpoint})` : ''
          normalized = new Error(`Model endpoint unreachable${where}: ${detail}. Make sure the model server is running.`)
        } else {
          normalized = raw
        }
      }
      try {
        emit({
          type: 'error',
          kind: 'error',
          error: normalized,
          message: normalized.message,
          elapsedMs: Math.max(0, this.now() - requestStartedAt),
        })
      } catch {
        // An event consumer must not hide the request failure.
      }
      throw normalized
    }
  }

  chat(request: StreamRequest, options?: StreamOptions): Promise<AssistantResponse>
  chat(messages: ChatMessage[], options?: StreamOptions): Promise<AssistantResponse>
  chat(input: StreamRequest | ChatMessage[], options: StreamOptions = {}): Promise<AssistantResponse> {
    if (Array.isArray(input)) return this.stream(input, options)
    return this.stream(input as StreamRequest, options)
  }

  complete(request: StreamRequest, options?: StreamOptions): Promise<AssistantResponse>
  complete(messages: ChatMessage[], options?: StreamOptions): Promise<AssistantResponse>
  complete(input: StreamRequest | ChatMessage[], options: StreamOptions = {}): Promise<AssistantResponse> {
    if (Array.isArray(input)) return this.stream(input, options)
    return this.stream(input as StreamRequest, options)
  }

  streamChat(request: StreamRequest, options?: StreamOptions): Promise<AssistantResponse>
  streamChat(messages: ChatMessage[], options?: StreamOptions): Promise<AssistantResponse>
  streamChat(input: StreamRequest | ChatMessage[], options: StreamOptions = {}): Promise<AssistantResponse> {
    if (Array.isArray(input)) return this.stream(input, options)
    return this.stream(input as StreamRequest, options)
  }

  events(request: StreamRequest, options?: StreamOptions): AsyncGenerator<LLMStreamEvent, AssistantResponse>
  events(messages: ChatMessage[], options?: StreamOptions): AsyncGenerator<LLMStreamEvent, AssistantResponse>
  async *events(input: StreamRequest | ChatMessage[], options: StreamOptions = {}): AsyncGenerator<LLMStreamEvent, AssistantResponse> {
    const request = this.normalizeRequest(input, options)
    const queue: LLMStreamEvent[] = []
    let wake: (() => void) | null = null
    let settled = false
    let failure: unknown = null
    let response: AssistantResponse | null = null
    const original = request.onEvent
    request.onEvent = (event) => {
      queue.push(event)
      wake?.()
      original?.(event)
    }
    const pending = this.stream(request)
    void pending.then(
      (value) => {
        response = value
        settled = true
        wake?.()
      },
      (error: unknown) => {
        failure = error
        settled = true
        wake?.()
      },
    )
    while (true) {
      while (queue.length > 0) yield queue.shift() as LLMStreamEvent
      if (settled) {
        if (failure) throw failure
        if (response) return response
        throw new Error('LLM stream ended without a response')
      }
      await new Promise<void>((resolve) => {
        wake = resolve
      })
      wake = null
    }
  }

  streamEvents(request: StreamRequest, options?: StreamOptions): AsyncGenerator<LLMStreamEvent, AssistantResponse>
  streamEvents(messages: ChatMessage[], options?: StreamOptions): AsyncGenerator<LLMStreamEvent, AssistantResponse>
  streamEvents(input: StreamRequest | ChatMessage[], options: StreamOptions = {}): AsyncGenerator<LLMStreamEvent, AssistantResponse> {
    if (Array.isArray(input)) return this.events(input, options)
    return this.events(input as StreamRequest, options)
  }

  private consumeResponse(
    response: Response,
    accumulator: StreamAccumulator,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('text/event-stream')) {
      return raceWithAbort(response.text(), signal).then((text) => this.consumeFallback(text, accumulator))
    }
    if (!response.body) {
      return raceWithAbort(response.text(), signal).then((text) => this.consumeFallback(text, accumulator))
    }
    return this.consumeSse(response, accumulator, signal)
  }

  private consumeFallback(text: string, accumulator: StreamAccumulator): void {
    const trimmed = text.trim()
    if (!trimmed) return
    let jsonError: unknown = null
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        accumulator.processPayload(parseJson(trimmed))
        return
      } catch (error) {
        jsonError = error
      }
    }
    let sawPayload = false
    let sawDone = false
    const parser = new SseParser(
      (data) => {
        sawPayload = true
        accumulator.processPayload(parseJson(data))
      },
      () => {
        sawDone = true
      },
    )
    parser.feed(text, true)
    if (!sawPayload && !sawDone) {
      if (jsonError) throw jsonError
      throw new Error(`Could not parse LLM response as JSON or SSE: ${trimmed.slice(0, 200)}`)
    }
  }

  private async consumeSse(
    response: Response,
    accumulator: StreamAccumulator,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    const body = response.body
    if (!body) {
      this.consumeFallback(await raceWithAbort(response.text(), signal), accumulator)
      return
    }
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let raw = ''
    let sawPayload = false
    let sawDone = false
    const parser = new SseParser(
      (data) => {
        sawPayload = true
        accumulator.processPayload(parseJson(data))
      },
      () => {
        sawDone = true
      },
    )
    try {
      while (true) {
        throwIfAborted(signal)
        const result = await raceWithAbort(reader.read(), signal)
        if (result.done) break
        if (result.value) {
          const text = decoder.decode(result.value, { stream: true })
          raw += text
          parser.feed(text)
        }
      }
      raw += decoder.decode()
      parser.feed('', true)
    } catch (error) {
      try {
        await reader.cancel()
      } catch {
        // The original stream error is more useful than a cancellation error.
      }
      throw error
    } finally {
      reader.releaseLock()
    }
    if (!sawPayload && !sawDone && raw.trim()) this.consumeFallback(raw, accumulator)
  }

}
