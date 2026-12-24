import type {
  CustomEndpoint,
  RigConfig,
  RigConfigPatch,
  RigLifecycleAction,
  RigModel,
  RigRuntimeParams,
  RigSnapshot,
  RigTelemetry,
  RoleBinding,
  RoleName,
} from '../../shared/types'
import { BasaltAdapter } from './rigBasaltAdapter'
import { MacSplashAdapter } from './macSplashAdapter'
import {
  defaultRigConfigPath,
  loadRigConfig,
  resolveRoleBinding,
  updateRigConfig,
} from './rigConfig'
import {
  asArray,
  asRecord,
  errorMessage,
  FetchLike,
  fetchJson,
  fetchText,
  numberValue,
  normalizeHttpUrl,
  prometheusValue,
  stringValue,
} from './rigUtils'

export interface RigAdapter {
  readonly rigId: string
  pollTelemetry: () => Promise<RigTelemetry>
  listModels: (forceRefresh?: boolean) => Promise<RigModel[]>
  getParams: () => Promise<RigRuntimeParams | null>
  applyParams: (params: RigRuntimeParams) => Promise<string>
  lifecycle: (action: RigLifecycleAction) => Promise<string>
  logs: (lines?: number) => Promise<string[]>
}

export interface RigManagerOptions {
  configPath?: string
  onSnapshot?: (snapshot: RigSnapshot) => void
  fetch?: FetchLike
  focused?: boolean
}

const GIB = 1024 ** 3

class CustomRigAdapter implements RigAdapter {
  readonly rigId: string
  private readonly endpointConfig: CustomEndpoint
  private readonly fetcher: FetchLike

  constructor(endpoint: CustomEndpoint, fetcher: FetchLike) {
    this.endpointConfig = endpoint
    this.rigId = endpoint.id
    this.fetcher = fetcher
  }

  async listModels(): Promise<RigModel[]> {
    try {
      const payload = await fetchJson(this.fetcher, `${this.endpointConfig.url}/v1/models`, 2_500)
      return asArray(asRecord(payload)?.data).map(asRecord).filter((item): item is Record<string, unknown> => item !== null).map((model) => {
        const id = stringValue(model.id) ?? 'unknown'
        return { id, label: id, pathOrRepo: id, sizeHint: 'remote' }
      })
    } catch {
      return []
    }
  }

  async getParams(): Promise<null> {
    return null
  }

  async applyParams(): Promise<string> {
    throw new Error('Custom endpoint parameters are controlled by the remote server')
  }

  async lifecycle(action: RigLifecycleAction): Promise<string> {
    if (action === 'status') return this.endpointConfig.url
    throw new Error('Custom endpoints do not expose local lifecycle controls')
  }

  async logs(): Promise<string[]> {
    return []
  }

  async pollTelemetry(): Promise<RigTelemetry> {
    let metricsError: unknown = null
    const [metricsText, modelsPayload] = await Promise.all([
      fetchText(this.fetcher, `${this.endpointConfig.url}/metrics`, 2_500).catch((error: unknown) => {
        metricsError = error
        return null
      }),
      fetchJson(this.fetcher, `${this.endpointConfig.url}/v1/models`, 2_500).catch(() => null),
    ])
    const model = asArray(asRecord(modelsPayload)?.data).map(asRecord).find((item): item is Record<string, unknown> => item !== null)
    const activeModel = stringValue(model?.id)
    if (metricsText == null && modelsPayload == null) {
      const now = Date.now()
      return {
        rigId: this.rigId,
        displayName: this.endpointConfig.label,
        subtitle: `${this.endpointConfig.protocol} endpoint`,
        endpoint: this.endpointConfig.url,
        state: 'unreachable',
        phase: null,
        activeModel: null,
        activeModelId: null,
        contextSize: 0,
        decodeTps: 0,
        prefillTps: 0,
        memoryUsedGb: 0,
        memoryTotalGb: 0,
        memoryLabel: 'Memory',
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
        error: errorMessage(metricsError),
      }
    }
    const text = metricsText ?? ''
    const memoryUsedBytes = prometheusValue(text, 'memory_current_bytes') ?? prometheusValue(text, 'memory_used_bytes')
    const memoryTotalBytes = prometheusValue(text, 'memory_total_bytes')
    const decode = prometheusValue(text, 'decode_tokens_per_second') ?? prometheusValue(text, 'decode_tps') ?? 0
    const prefill = prometheusValue(text, 'prefill_tokens_per_second') ?? prometheusValue(text, 'prefill_tps') ?? 0
    const promptTotal = prometheusValue(text, 'cache_prompt_tokens_total') ?? 0
    const promptReused = prometheusValue(text, 'cache_reused_tokens_total') ?? 0
    const drafted = prometheusValue(text, 'drafted_tokens_total') ?? 0
    const accepted = prometheusValue(text, 'accepted_draft_tokens_total') ?? 0
    const now = Date.now()
    return {
      rigId: this.rigId,
      displayName: this.endpointConfig.label,
      subtitle: `${this.endpointConfig.protocol} endpoint`,
      endpoint: this.endpointConfig.url,
      state: 'running',
      phase: null,
      activeModel,
      activeModelId: activeModel,
      contextSize: numberValue(model?.context_length) ?? numberValue(model?.max_model_len) ?? 0,
      decodeTps: decode,
      prefillTps: prefill,
      memoryUsedGb: memoryUsedBytes == null ? 0 : memoryUsedBytes / GIB,
      memoryTotalGb: memoryTotalBytes == null ? 0 : memoryTotalBytes / GIB,
      memoryLabel: 'Memory',
      systemRamUsedGb: null,
      systemRamTotalGb: null,
      gpuTempC: null,
      thermalLabel: null,
      gpuUtilPct: null,
      draftAcceptancePct: drafted > 0 ? accepted / drafted * 100 : null,
      draftedTokensTotal: drafted > 0 ? drafted : null,
      acceptedDraftTokensTotal: accepted > 0 ? accepted : null,
      promptCacheHitPct: promptTotal > 0 ? promptReused / promptTotal * 100 : null,
      promptCacheReusedTokens: promptTotal > 0 ? promptReused : null,
      promptCacheTotalTokens: promptTotal > 0 ? promptTotal : null,
      ttftMs: prometheusValue(text, 'ttft_p50_milliseconds'),
      requestsCompleted: prometheusValue(text, 'requests_completed_total') ?? null,
      updatedAt: now,
      stale: false,
      error: null,
    }
  }
}

export class RigManager {
  private readonly configPath: string
  private readonly onSnapshot?: (snapshot: RigSnapshot) => void
  private readonly fetcher: FetchLike
  private readonly ready: Promise<void>
  private config: RigConfig
  private adapters = new Map<string, RigAdapter>()
  private telemetry = new Map<string, RigTelemetry>()
  private timer: NodeJS.Timeout | null = null
  private running = false
  private polling = false
  private pollPromise: Promise<void> | null = null
  private focused: boolean
  private mutationQueue: Promise<unknown> = Promise.resolve()

  constructor(options: RigManagerOptions = {}) {
    this.configPath = options.configPath ?? defaultRigConfigPath()
    this.onSnapshot = options.onSnapshot
    this.fetcher = options.fetch ?? fetch
    this.focused = options.focused ?? true
    this.config = {
      pc: { endpoint: 'http://127.0.0.1:8080' },
      mac: { endpoint: 'http://192.168.1.158:8000', sshTarget: 'ozzenerol@192.168.1.158', sshKeyPath: '~/.ssh/id_ed25519' },
      endpoints: [],
      roles: {
        orchestrator: { rigId: 'rig-basalt-01', modelId: null },
        worker: { rigId: 'mac-splash-01', modelId: null },
        utility: { rigId: 'auto', modelId: null },
      },
    }
    this.ready = this.initialize()
  }

  private async initialize(): Promise<void> {
    this.config = await loadRigConfig(this.configPath)
    this.rebuildAdapters()
  }

  private rebuildAdapters(): void {
    const basalt = new BasaltAdapter({ endpoint: this.config.pc.endpoint, fetch: this.fetcher })
    const mac = new MacSplashAdapter({
      endpoint: this.config.mac.endpoint,
      sshTarget: this.config.mac.sshTarget,
      sshKeyPath: this.config.mac.sshKeyPath,
      fetch: this.fetcher,
    })
    this.adapters = new Map<string, RigAdapter>([
      [basalt.rigId, basalt],
      [mac.rigId, mac],
      ...this.config.endpoints.map((endpoint) => {
        const adapter = new CustomRigAdapter(endpoint, this.fetcher)
        return [adapter.rigId, adapter] as const
      }),
    ])
  }

  private updateConnections(): void {
    const basalt = this.adapters.get('rig-basalt-01')
    const mac = this.adapters.get('mac-splash-01')
    if (basalt instanceof BasaltAdapter) basalt.updateEndpoint(this.config.pc.endpoint)
    if (mac instanceof MacSplashAdapter) mac.updateConnection(this.config.mac)
    for (const id of [...this.adapters.keys()]) {
      if (id !== 'rig-basalt-01' && id !== 'mac-splash-01') this.adapters.delete(id)
    }
    for (const endpoint of this.config.endpoints) {
      this.adapters.set(endpoint.id, new CustomRigAdapter(endpoint, this.fetcher))
    }
  }

  start(): void {
    if (this.running) return
    this.running = true
    void this.poll()
  }

  setFocused(focused: boolean): void {
    this.focused = focused
    if (this.running && !this.polling) this.schedule()
  }

  dispose(): void {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private schedule(): void {
    if (!this.running || this.polling) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.poll()
    }, this.focused ? 1_500 : 5_000)
  }

  private poll(force = false): Promise<void> {
    if (this.polling) return this.pollPromise ?? Promise.resolve()
    if (!this.running && !force) return Promise.resolve()
    this.polling = true
    const work = this.collect(force).finally(() => {
      this.polling = false
      this.pollPromise = null
      this.schedule()
    })
    this.pollPromise = work
    return work
  }

  private async collect(force: boolean): Promise<void> {
    try {
      await this.ready
      if (!this.running && !force) return
      const entries = await Promise.all([...this.adapters.values()].map(async (adapter) => {
        try {
          return await adapter.pollTelemetry()
        } catch (error) {
          const previous = this.telemetry.get(adapter.rigId)
          const now = Date.now()
          const fallback: RigTelemetry = previous ?? {
            rigId: adapter.rigId,
            displayName: adapter.rigId,
            subtitle: 'Rig telemetry unavailable',
            endpoint: '',
            state: 'unreachable',
            phase: null,
            activeModel: null,
            activeModelId: null,
            contextSize: 0,
            decodeTps: 0,
            prefillTps: 0,
            memoryUsedGb: 0,
            memoryTotalGb: 0,
            memoryLabel: 'Memory',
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
            error: errorMessage(error),
          }
          return { ...fallback, state: 'unreachable' as const, stale: true, error: errorMessage(error), updatedAt: now }
        }
      }))
      for (const telemetry of entries) this.telemetry.set(telemetry.rigId, telemetry)
      this.emit()
    } catch (error) {
      console.error('Rig telemetry poll failed', error)
    }
  }

  private snapshot(): RigSnapshot {
    return {
      config: {
        ...this.config,
        pc: { ...this.config.pc },
        mac: { ...this.config.mac },
        endpoints: this.config.endpoints.map((endpoint) => ({ ...endpoint })),
        roles: {
          orchestrator: { ...this.config.roles.orchestrator },
          worker: { ...this.config.roles.worker },
          utility: { ...this.config.roles.utility },
        },
      },
      rigs: [...this.adapters.keys()].map((id) => this.telemetry.get(id)).filter((telemetry): telemetry is RigTelemetry => telemetry != null),
      updatedAt: Date.now(),
    }
  }

  private emit(): void {
    this.onSnapshot?.(this.snapshot())
  }

  async getSnapshot(): Promise<RigSnapshot> {
    await this.ready
    const missingTelemetry = [...this.adapters.keys()].some((id) => !this.telemetry.has(id))
    if (missingTelemetry) await this.poll(true)
    return this.snapshot()
  }

  private async adapter(rigId: string): Promise<RigAdapter> {
    await this.ready
    const adapter = this.adapters.get(rigId)
    if (!adapter) throw new Error(`Unknown rig: ${rigId}`)
    return adapter
  }

  async listModels(rigId: string, forceRefresh = false): Promise<RigModel[]> {
    return (await this.adapter(rigId)).listModels(forceRefresh)
  }

  async getParams(rigId: string): Promise<RigRuntimeParams | null> {
    return (await this.adapter(rigId)).getParams()
  }

  async applyParams(rigId: string, params: RigRuntimeParams): Promise<string> {
    return (await this.adapter(rigId)).applyParams(params)
  }

  async lifecycle(rigId: string, action: RigLifecycleAction): Promise<string> {
    return (await this.adapter(rigId)).lifecycle(action)
  }

  async logs(rigId: string, lines = 80): Promise<string[]> {
    return (await this.adapter(rigId)).logs(lines)
  }

  private mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutationQueue.then(operation, operation)
    this.mutationQueue = result.catch(() => undefined)
    return result
  }

  async updateConfig(patch: RigConfigPatch): Promise<RigConfig> {
    await this.ready
    return this.mutate(async () => {
      this.config = await updateRigConfig(patch, this.configPath, this.config)
      this.updateConnections()
      this.emit()
      return this.config
    })
  }

  async setRole(role: RoleName, binding: RoleBinding): Promise<RigConfig> {
    return this.updateConfig({ roles: { [role]: binding } })
  }

  resolveRole(role: RoleName): RoleBinding {
    return resolveRoleBinding(this.config, role, [...this.telemetry.values()])
  }
}

export { normalizeHttpUrl }
