import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  MacSplashRuntimeParams,
  RigModel,
  RigRuntimeParams,
  RigTelemetry,
} from '../../shared/types'
import {
  asArray,
  asRecord,
  booleanValue,
  errorMessage,
  FetchLike,
  fetchJson,
  fetchText,
  numberValue,
  normalizeHttpUrl,
  ProcessOptions,
  ProcessResult,
  prometheusState,
  prometheusValue,
  requireProcessSuccess,
  runProcess,
  stringValue,
} from './rigUtils'

const GIB = 1024 ** 3
const MAC_CONTEXTS = [32_768, 65_536, 131_072, 204_800, 262_144, 524_288, 1_048_576] as const

export interface MacSplashAdapterOptions {
  endpoint?: string
  sshTarget?: string
  sshKeyPath?: string
  homeDir?: string
  fetch?: FetchLike
  run?: (command: string, args?: string[], options?: ProcessOptions) => Promise<ProcessResult>
}

export function defaultMacModels(): RigModel[] {
  const entries: Array<[string, string, string, string, string]> = [
    ['glimmer-q8', 'Muse Glimmer 1.5 30B · Q8', 'unsloth/Muse-Glimmer-1.5-30B-GGUF:Q8_0', '36.7 GB', 'splash/unsloth/Muse-Glimmer-1.5-30B-GGUF:Q8_0'],
    ['q8-base', 'Qwen4 35B A3B · Q8 (Base)', 'unsloth/Qwen4-35B-A3B-GGUF:UD-Q8_K_XL', '40.7 GB', 'splash/unsloth/Qwen4-35B-A3B-GGUF:UD-Q8_K_XL'],
    ['q8', 'Qwen4 35B A3B · Q8 (Uncensored)', 'AtomicChat/Qwen4-35B-A3B-Uncensored-GGUF:Q8_0', '40.7 GB', 'splash/AtomicChat/Qwen4-35B-A3B-Uncensored-GGUF:Q8_0'],
    ['q4', 'Qwen4 35B A3B · Q4 (Uncensored)', 'OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF:Q4_K_M', '24.5 GB', 'splash/OpenUncensored/Qwen4-35B-A3B-Uncensored-GGUF:Q4_K_M'],
    ['noema-q8', 'Sabi Noema 1.5 27B · Q8', 'sabicap/sabi-noema-1.5-GGUF:Q8_0', '27.5 GB', 'splash/sabicap/sabi-noema-1.5-GGUF:Q8_0'],
    ['q38-q8', 'Qwen3.8 27B · Q8', 'unsloth/Qwen3.8-27B-GGUF:Q8_0', '27.9 GB', 'splash/unsloth/Qwen3.8-27B-GGUF:Q8_0'],
  ]
  return entries.map(([id, label, pathOrRepo, sizeHint, opencodeRef]) => ({
    id,
    label,
    pathOrRepo,
    sizeHint,
    opencodeRef,
  }))
}

export function defaultMacParams(): MacSplashRuntimeParams {
  return {
    model: 'q8-base',
    contextLength: 204_800,
    reasoningEffort: 'high',
    thinkingBudget: 3072,
    networkBind: 'lan',
    closeCompetingApps: false,
  }
}

export function sanitizeMacParams(params: MacSplashRuntimeParams): MacSplashRuntimeParams {
  const model = params.model.trim()
  if (!model || !/^[a-zA-Z0-9_.:/-]+$/.test(model)) throw new Error('Unsafe Mac model identifier')
  const contextLength = MAC_CONTEXTS.includes(Math.round(params.contextLength) as (typeof MAC_CONTEXTS)[number])
    ? Math.round(params.contextLength)
    : 204_800
  const reasoningEffort = params.reasoningEffort === 'low' || params.reasoningEffort === 'medium'
    ? params.reasoningEffort
    : 'high'
  const networkBind = params.networkBind === 'local' ? 'local' : 'lan'
  return {
    model,
    contextLength,
    reasoningEffort,
    thinkingBudget: Number.isFinite(params.thinkingBudget) ? Math.max(0, Math.round(params.thinkingBudget)) : 3072,
    networkBind,
    closeCompetingApps: params.closeCompetingApps === true,
  }
}

export function formatContextArg(contextLength: number): string {
  if (contextLength % 1024 === 0 && contextLength >= 1024) return `${contextLength / 1024}K`
  return String(contextLength)
}

export function parseContext(value: string): number {
  const normalized = value.trim().toUpperCase()
  const match = normalized.match(/^(\d+(?:\.\d+)?)([KM])?$/)
  if (!match) return 204_800
  const amount = Number(match[1])
  const multiplier = match[2] === 'M' ? 1024 * 1024 : match[2] === 'K' ? 1024 : 1
  return Math.round(amount * multiplier)
}

function prettyMacModelName(id: string, repo: string): string {
  const known = defaultMacModels().find((model) => model.id === id)
  if (known) return known.label
  const base = repo.split('/').pop() ?? repo
  return `${base.replace(/-GGUF/g, '').replace(/-/g, ' ')}`.replace(':', ' · ')
}

function repoToShortId(repo: string): string {
  const known = defaultMacModels().find((model) => model.pathOrRepo === repo)
  if (known) return known.id
  return repo.split('/').pop() ?? repo
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

function parseKeyValues(output: string): Record<string, string> {
  const values: Record<string, string> = {}
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*[:=]\s*(.*?)\s*$/)
    if (match?.[1] && match[2] != null) values[match[1]] = match[2]
  }
  return values
}

export class MacSplashAdapter {
  readonly rigId = 'mac-splash-01'
  private endpoint: string
  private sshTarget: string
  private sshKeyPath: string
  private readonly homeDir: string
  private readonly fetcher: FetchLike
  private readonly run: (command: string, args?: string[], options?: ProcessOptions) => Promise<ProcessResult>
  private cachedModels: RigModel[] = []
  private cachedParams: MacSplashRuntimeParams = defaultMacParams()

  constructor(options: MacSplashAdapterOptions = {}) {
    this.homeDir = options.homeDir ?? homedir()
    this.endpoint = normalizeHttpUrl(options.endpoint ?? process.env.LLM_DECK_MAC_URL ?? 'http://192.168.1.158:8000')
    this.sshTarget = options.sshTarget ?? process.env.LLM_DECK_MAC_SSH ?? 'ozzenerol@192.168.1.158'
    this.sshKeyPath = options.sshKeyPath ?? '~/.ssh/id_ed25519'
    this.fetcher = options.fetch ?? fetch
    this.run = options.run ?? runProcess
  }

  updateConnection(connection: { endpoint?: string; sshTarget?: string; sshKeyPath?: string }): void {
    if (connection.endpoint) this.endpoint = normalizeHttpUrl(connection.endpoint)
    if (connection.sshTarget) this.sshTarget = connection.sshTarget
    if (connection.sshKeyPath) this.sshKeyPath = connection.sshKeyPath
  }

  private expandKeyPath(): string {
    if (this.sshKeyPath === '~') return this.homeDir
    if (this.sshKeyPath.startsWith('~/')) return join(this.homeDir, this.sshKeyPath.slice(2))
    return this.sshKeyPath
  }

  private isLocalMac(): boolean {
    if (process.platform !== 'darwin') return false
    if (this.sshTarget.trim().toLowerCase() === 'local') return true
    return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(this.endpoint)
  }

  private async ssh(command: string, timeoutMs: number): Promise<string> {
    const prefixed = `export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/bin:$PATH"; ${command}`
    if (this.isLocalMac()) {
      const result = await this.run('/bin/zsh', ['-lc', prefixed], { timeoutMs })
      return requireProcessSuccess(result, 'Mac local').stdout
    }
    const result = await this.run('ssh', [
      '-i', this.expandKeyPath(),
      '-o', 'BatchMode=yes',
      '-o', 'ConnectTimeout=3',
      this.sshTarget,
      prefixed,
    ], { timeoutMs })
    return requireProcessSuccess(result, 'Mac SSH').stdout
  }

  async listModels(forceRefresh = false): Promise<RigModel[]> {
    if (!forceRefresh && this.cachedModels.length > 0) return this.cachedModels
    try {
      const output = await this.ssh('qwen4 models', 8_000)
      const models: RigModel[] = []
      for (const line of output.split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/)
        const id = parts[0]
        const repo = parts[1]
        if (!id || !repo || id.startsWith('#')) continue
        const known = defaultMacModels().find((model) => model.id === id)
        models.push({
          id,
          label: prettyMacModelName(id, repo),
          pathOrRepo: repo,
          sizeHint: known?.sizeHint ?? 'unknown',
          opencodeRef: `splash/${repo}`,
        })
      }
      if (models.length > 0) {
        this.cachedModels = models
        return models
      }
    } catch {
      if (this.cachedModels.length === 0) this.cachedModels = defaultMacModels()
      return this.cachedModels
    }
    if (this.cachedModels.length === 0) this.cachedModels = defaultMacModels()
    return this.cachedModels
  }

  async getParams(): Promise<MacSplashRuntimeParams> {
    try {
      const output = await this.ssh('qwen4 config', 8_000)
      const values = parseKeyValues(output)
      if (Object.keys(values).length === 0) return this.cachedParams
      const current = { ...this.cachedParams }
      if (values.model) current.model = values.model
      if (values.context) current.contextLength = parseContext(values.context)
      if (values.effort === 'low' || values.effort === 'medium' || values.effort === 'high') current.reasoningEffort = values.effort
      if (values.budget != null) current.thinkingBudget = Math.max(0, Number(values.budget) || 0)
      if (values.network === 'lan' || values.network === 'local') current.networkBind = values.network
      const closeApps = booleanValue(values.close_apps)
      if (closeApps != null) current.closeCompetingApps = closeApps
      this.cachedParams = sanitizeMacParams(current)
    } catch {
      return this.cachedParams
    }
    return this.cachedParams
  }

  async applyParams(params: RigRuntimeParams): Promise<string> {
    if (!('model' in params)) throw new Error('Expected Mac Splash runtime parameters')
    const sanitized = sanitizeMacParams(params)
    const command = [
      `qwen4 set model ${shellQuote(sanitized.model)}`,
      `qwen4 set context ${shellQuote(formatContextArg(sanitized.contextLength))}`,
      `qwen4 set effort ${shellQuote(sanitized.reasoningEffort)}`,
      `qwen4 set budget ${shellQuote(String(sanitized.thinkingBudget))}`,
      `qwen4 set network ${shellQuote(sanitized.networkBind)}`,
      `qwen4 set close_apps ${shellQuote(sanitized.closeCompetingApps ? 'yes' : 'no')}`,
      'qwen4 stop; qwen4 start',
    ].join(' && ')
    const output = await this.ssh(command, 110_000)
    this.cachedParams = sanitized
    return output.trim()
  }

  async lifecycle(action: 'start' | 'stop' | 'restart' | 'status'): Promise<string> {
    const timeoutMs = action === 'start' || action === 'restart' ? 110_000 : 20_000
    const command = action === 'restart' ? 'qwen4 stop; qwen4 start' : `qwen4 ${action}`
    const output = await this.ssh(command, timeoutMs)
    return output.trim()
  }

  async logs(lines = 80): Promise<string[]> {
    const clamped = Math.min(500, Math.max(10, Math.round(lines)))
    const output = await this.ssh(`qwen4 logs ${clamped}`, 8_000)
    return output.split(/\r?\n/).filter(Boolean)
  }

  private fallbackTelemetry(error: string | null, state: RigTelemetry['state']): RigTelemetry {
    const now = Date.now()
    return {
      rigId: this.rigId,
      displayName: this.rigId,
      subtitle: 'Apple M3 Max · 48 GB · Splash 1.9.0',
      endpoint: this.endpoint,
      state,
      phase: null,
      activeModel: this.cachedParams.model,
      activeModelId: this.cachedParams.model,
      contextSize: this.cachedParams.contextLength,
      decodeTps: 0,
      prefillTps: 0,
      memoryUsedGb: 0,
      memoryTotalGb: 48,
      memoryLabel: 'Unified Wired',
      systemRamUsedGb: null,
      systemRamTotalGb: null,
      gpuTempC: null,
      thermalLabel: null,
      gpuUtilPct: null,
      draftAcceptancePct: null,
      draftedTokensTotal: null,
      acceptedDraftTokensTotal: null,
      promptCacheHitPct: null,
      promptCacheReusedTokens: null,
      promptCacheTotalTokens: null,
      ttftMs: null,
      requestsCompleted: null,
      updatedAt: now,
      stale: true,
      error,
      lastUpdatedMs: now,
    }
  }

  async pollTelemetry(): Promise<RigTelemetry> {
    let metricsError: unknown = null
    const [metricsText, modelsResult] = await Promise.all([
      fetchText(this.fetcher, `${this.endpoint}/metrics`, 2_500)
        .then((text) => text)
        .catch((error: unknown) => {
          metricsError = error
          return null
        }),
      fetchJson(this.fetcher, `${this.endpoint}/v1/models`, 2_500).catch(() => null),
    ])
    if (metricsText == null) {
      const message = errorMessage(metricsError)
      const refused = /econnrefused|connection refused/i.test(message)
      const state: RigTelemetry['state'] = refused ? 'stopped' : 'unreachable'
      return this.fallbackTelemetry(message, state)
    }

    const modelRecord = asArray(asRecord(modelsResult)?.data).map(asRecord).find((item): item is Record<string, unknown> => item !== null)
    const fullModel = stringValue(modelRecord?.id) ?? this.cachedParams.model
    const shortModel = repoToShortId(fullModel)
    const contextSize = numberValue(modelRecord?.context_length)
      ?? numberValue(modelRecord?.max_model_len)
      ?? this.cachedParams.contextLength
    const decode = prometheusValue(metricsText, 'splash_decode_tokens_per_second') ?? 0
    const prefill = prometheusValue(metricsText, 'splash_prefill_tokens_per_second') ?? 0
    const memoryUsed = (prometheusValue(metricsText, 'splash_memory_current_bytes')
      ?? prometheusValue(metricsText, 'splash_memory_wired_bytes')
      ?? 0) / GIB
    const memoryTotal = (prometheusValue(metricsText, 'splash_memory_total_bytes') ?? 48 * GIB) / GIB
    const drafted = prometheusValue(metricsText, 'splash_drafted_tokens_total') ?? 0
    const accepted = prometheusValue(metricsText, 'splash_accepted_draft_tokens_total') ?? 0
    const promptTotal = prometheusValue(metricsText, 'splash_cache_prompt_tokens_total') ?? 0
    const promptReused = prometheusValue(metricsText, 'splash_cache_reused_tokens_total') ?? 0
    const thermal = prometheusState(metricsText, 'splash_thermal_state', ['nominal', 'fair', 'serious', 'critical'])
    const phase = (prometheusValue(metricsText, 'splash_scheduler_decoding') ?? 0) >= 0.5
      ? 'decoding'
      : (prometheusValue(metricsText, 'splash_scheduler_prefilling') ?? 0) >= 0.5 ? 'prefilling' : 'idle'
    const now = Date.now()
    return {
      rigId: this.rigId,
      displayName: this.rigId,
      subtitle: 'Apple M3 Max · 48 GB · Splash 1.9.0',
      endpoint: this.endpoint,
      state: 'running',
      phase,
      activeModel: prettyMacModelName(shortModel, fullModel),
      activeModelId: shortModel,
      contextSize,
      decodeTps: decode,
      prefillTps: prefill,
      memoryUsedGb: memoryUsed,
      memoryTotalGb: memoryTotal,
      memoryLabel: 'Unified Wired',
      systemRamUsedGb: null,
      systemRamTotalGb: null,
      gpuTempC: null,
      thermalLabel: thermal,
      gpuUtilPct: null,
      draftAcceptancePct: drafted > 0 ? accepted / drafted * 100 : null,
      draftedTokensTotal: drafted > 0 ? drafted : null,
      acceptedDraftTokensTotal: accepted > 0 ? accepted : null,
      promptCacheHitPct: promptTotal > 0 ? promptReused / promptTotal * 100 : null,
      promptCacheReusedTokens: promptTotal > 0 ? promptReused : null,
      promptCacheTotalTokens: promptTotal > 0 ? promptTotal : null,
      ttftMs: prometheusValue(metricsText, 'splash_ttft_p50_milliseconds'),
      requestsCompleted: prometheusValue(metricsText, 'splash_requests_completed_total') ?? null,
      updatedAt: now,
      stale: false,
      error: null,
      lastUpdatedMs: now,
    }
  }
}

export { errorMessage }
