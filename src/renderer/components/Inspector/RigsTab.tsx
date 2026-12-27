import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  Cpu,
  KeyRound,
  MemoryStick,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Route,
  Save,
  Server,
  Settings2,
  Square,
  Trash2,
  Zap,
} from 'lucide-react'
import type {
  BasaltRuntimeParams,
  MacSplashRuntimeParams,
  RoleBinding,
  RoleName,
  RigConfig,
  RigModel,
  RigRuntimeParams,
  RigTelemetry,
} from '../../../shared/types'
import { errorMessage, getApi } from '../../lib/api'
import { clamp, cn, formatTokenCount } from '../../lib/utils'
import { useRigsStore } from '../../store/rigs'

const basaltContexts = [
  { value: 32768, label: '32K' },
  { value: 65536, label: '64K' },
  { value: 131072, label: '128K' },
  { value: 262144, label: '256K' },
  { value: 524288, label: '512K' },
  { value: 1048576, label: '1M' },
]
const macContexts = [
  ...basaltContexts.slice(0, 3),
  { value: 204800, label: '200K' },
  ...basaltContexts.slice(3),
]
const roleLabels: Record<RoleName, string> = {
  orchestrator: 'Orchestrator',
  worker: 'Worker / Subagent',
  utility: 'Utility',
}
const roleDescriptions: Record<RoleName, string> = {
  orchestrator: 'Planning, main chat, tools, and result review',
  worker: 'Delegated coding, refactors, and parallel tasks',
  utility: 'Titles, compaction, and small summarization jobs',
}

function rate(value: number): string {
  return Number.isFinite(value) ? value.toFixed(1) : '0.0'
}

function statusClass(state: RigTelemetry['state']): string {
  if (state === 'running') return 'status-ok'
  if (state === 'error') return 'status-err'
  if (state === 'unreachable') return 'status-warn'
  return 'status-muted'
}

function TelemetryBar({ label, value, total, detail }: {
  label: string
  value: number | null
  total: number | null
  detail?: string
}) {
  const ratio = value != null && total != null && total > 0 ? clamp(value / total, 0, 1) : 0
  return (
    <div className="telemetry-meter">
      <div className="telemetry-meter-label">
        <span>{label}</span>
        <span className="telemetry-number">{value == null || total == null || total <= 0 ? '--' : `${value.toFixed(1)} / ${total.toFixed(1)} G`}</span>
      </div>
      <div className="telemetry-track" aria-hidden="true">
        <span className={cn(ratio > 0.9 && 'is-high', ratio > 0.75 && 'is-warm')} style={{ width: `${ratio * 100}%` }} />
      </div>
      {detail && <div className="telemetry-detail telemetry-number">{detail}</div>}
    </div>
  )
}

function PercentageBar({ label, value, detail }: { label: string; value: number | null; detail?: string }) {
  return (
    <div className="telemetry-meter">
      <div className="telemetry-meter-label">
        <span>{label}</span>
        <span className="telemetry-number">{value == null ? '--' : `${value.toFixed(1)}%`}</span>
      </div>
      <div className="telemetry-track" aria-hidden="true">
        <span className={cn(value != null && value > 90 && 'is-high', value != null && value > 75 && 'is-warm')} style={{ width: `${clamp(value ?? 0, 0, 100)}%` }} />
      </div>
      {detail && <div className="telemetry-detail telemetry-number">{detail}</div>}
    </div>
  )
}

function detectBasaltFamily(modelPath: string): 'mistral5' | 'hy4flash' | 'flashnext' | 'qwen4' {
  const lower = modelPath.toLowerCase()
  if (/nemochonk|mistral5|mistral-5/.test(lower)) return 'mistral5'
  if (/hy4|hy_v4/.test(lower)) return 'hy4flash'
  if (/flash-next|flashnext|qwen3\.8-fn|qwen38-fn/.test(lower)) return 'flashnext'
  return 'qwen4'
}

function fallbackParams(rig: RigTelemetry): RigRuntimeParams | null {
  if (rig.rigId === 'rig-basalt-01') {
    const modelPath = rig.activeModelId ?? ''
    const family = detectBasaltFamily(modelPath)
    return {
      modelPath,
      contextLength: rig.contextSize || (family === 'flashnext' ? 131072 : 262144),
      kvCacheFormat: family === 'mistral5' ? 'fp8' : family === 'hy4flash' ? 'fp16' : family === 'flashnext' ? 'int8' : 'nvfp4',
      drafter: family === 'mistral5' || family === 'flashnext' ? 'mtp' : family === 'hy4flash' ? 'dfly2' : 'dflash2',
      pleIo: family === 'mistral5' ? 'off' : family === 'hy4flash' || family === 'flashnext' ? 'direct' : 'ram',
      routeTailSkip: 'off',
    }
  }
  if (rig.rigId === 'mac-splash-01') {
    return {
      model: rig.activeModelId ?? rig.activeModel ?? 'q8-base',
      contextLength: rig.contextSize || 204800,
      reasoningEffort: 'high',
      thinkingBudget: 3072,
      networkBind: 'lan',
      closeCompetingApps: false,
    }
  }
  return null
}

function RigCard({ rig, config }: { rig: RigTelemetry; config: RigConfig }) {
  const [models, setModels] = useState<RigModel[]>([])
  const [params, setParams] = useState<RigRuntimeParams | null>(null)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const [endpoint, setEndpoint] = useState(config.mac.endpoint)
  const [sshTarget, setSshTarget] = useState(config.mac.sshTarget)
  const [sshKeyPath, setSshKeyPath] = useState(config.mac.sshKeyPath)
  const { lifecycle, applyParams, updateConfig, busy } = useRigsStore()
  const isMac = rig.rigId === 'mac-splash-01'
  const isCustom = rig.rigId !== 'rig-basalt-01' && !isMac
  const loadControls = useCallback(async (force = false) => {
    const api = getApi()
    if (!api) {
      setLoading(false)
      return
    }
    setLoading(true)
    const [modelResult, paramsResult] = await Promise.allSettled([
      api.rigs.listModels(rig.rigId, force),
      api.rigs.getParams(rig.rigId),
    ])
    if (modelResult.status === 'fulfilled') setModels(modelResult.value)
    if (paramsResult.status === 'fulfilled') setParams(paramsResult.value)
    else setParams((current) => current ?? fallbackParams(rig))
    if (modelResult.status === 'rejected' && paramsResult.status === 'rejected') {
      setParams((current) => current ?? fallbackParams(rig))
      setMessage(errorMessage(modelResult.reason))
    }
    setLoading(false)
  }, [rig.rigId, rig.endpoint])

  useEffect(() => {
    void loadControls(false)
  }, [loadControls])

  useEffect(() => {
    if (!isMac) return
    setEndpoint(config.mac.endpoint)
    setSshTarget(config.mac.sshTarget)
    setSshKeyPath(config.mac.sshKeyPath)
  }, [isMac, config.mac.endpoint, config.mac.sshTarget, config.mac.sshKeyPath])

  const updateBasalt = (patch: Partial<BasaltRuntimeParams>) => {
    setParams((current) => {
      if (!current || !('modelPath' in current)) return current
      const next = { ...current, ...patch }
      if (patch.modelPath && detectBasaltFamily(patch.modelPath) !== detectBasaltFamily(current.modelPath)) {
        const nextFamily = detectBasaltFamily(patch.modelPath)
        next.kvCacheFormat = nextFamily === 'mistral5' ? 'fp8' : nextFamily === 'hy4flash' ? 'fp16' : nextFamily === 'flashnext' ? 'int8' : 'nvfp4'
        next.drafter = nextFamily === 'mistral5' || nextFamily === 'flashnext' ? 'mtp' : nextFamily === 'hy4flash' ? 'dfly2' : 'dflash2'
        next.pleIo = nextFamily === 'mistral5' ? 'off' : nextFamily === 'hy4flash' || nextFamily === 'flashnext' ? 'direct' : 'ram'
        if (nextFamily === 'mistral5') next.routeTailSkip = 'off'
      }
      return next
    })
  }
  const updateMac = (patch: Partial<MacSplashRuntimeParams>) => {
    setParams((current) => current && 'model' in current ? { ...current, ...patch } : current)
  }

  const runLifecycle = async (action: 'start' | 'stop' | 'restart') => {
    setMessage(null)
    const output = await lifecycle(rig.rigId, action)
    if (output) setMessage(output)
  }

  const saveParams = async () => {
    if (!params || isCustom) return
    setMessage(null)
    const output = await applyParams(rig.rigId, params)
    if (output) setMessage(output)
    await loadControls(true)
  }

  const saveConnection = async () => {
    const rawEndpoint = endpoint.trim()
    const normalized = /^https?:\/\//i.test(rawEndpoint) ? rawEndpoint : `http://${rawEndpoint}`
    const output = await updateConfig({ mac: { endpoint: normalized, sshTarget: sshTarget.trim(), sshKeyPath: sshKeyPath.trim() } })
    if (output) setMessage('Mac connection saved')
  }

  const roles = (['orchestrator', 'worker', 'utility'] as RoleName[])
    .filter((role) => config.roles[role].rigId === rig.rigId)
    .map((role) => roleLabels[role])
  const basaltParams = params && 'modelPath' in params ? params : null
  const macParams = params && 'model' in params ? params : null
  const family = basaltParams ? detectBasaltFamily(basaltParams.modelPath) : 'qwen4'
  const legacyVision = basaltParams?.modelPath.toLowerCase().includes('ud-q8_k_xl') ?? false
  const busyKey = `lifecycle:${rig.rigId}`
  const paramsBusy = busy[`params:${rig.rigId}`] === true

  return (
    <article className="rig-card rig-card-live">
      <div className="rig-card-top">
        <span className={cn('status-dot', statusClass(rig.state))} />
        <strong>{rig.displayName}</strong>
        <span>{isMac ? 'Mac' : isCustom ? 'Custom' : 'PC'}</span>
      </div>
      <div className="rig-card-subtitle">{rig.subtitle}</div>
      <div className="rig-card-actions">
        <button type="button" onClick={() => void runLifecycle('start')} disabled={isCustom || busy[busyKey]} title="Start rig"><Play size={13} strokeWidth={1.75} />Start</button>
        <button type="button" onClick={() => void runLifecycle('stop')} disabled={isCustom || busy[busyKey]} title="Stop rig"><Square size={12} strokeWidth={1.75} />Stop</button>
        <button type="button" onClick={() => void runLifecycle('restart')} disabled={isCustom || busy[busyKey]} title="Restart rig"><RotateCw size={13} strokeWidth={1.75} />Restart</button>
        <button type="button" className="rig-icon-action" onClick={() => void loadControls(true)} disabled={loading} title="Refresh models and parameters"><RefreshCw size={13} strokeWidth={1.75} /></button>
      </div>
      <div className="rig-endpoint" title={rig.endpoint}><Server size={12} strokeWidth={1.75} /><code>{rig.endpoint}</code></div>
      {roles.length > 0 && <div className="rig-role"><Route size={12} strokeWidth={1.75} />{roles.join(' · ')}</div>}
      {rig.error && <div className="rig-error">{rig.error}</div>}

      <div className="rig-telemetry">
        <div className="rig-section-label"><Activity size={12} strokeWidth={1.75} />Live telemetry</div>
        <TelemetryBar label={rig.memoryLabel} value={rig.memoryUsedGb} total={rig.memoryTotalGb} detail={rig.state === 'running' ? `${rig.phase ?? 'ready'}${rig.gpuTempC != null ? ` · ${rig.gpuTempC.toFixed(0)}°C` : ''}` : rig.state} />
        {rig.systemRamTotalGb != null && <TelemetryBar label="System RAM" value={rig.systemRamUsedGb} total={rig.systemRamTotalGb} />}
        <div className="rig-rate-grid">
          <div><span>Decode</span><strong className="telemetry-number">{rate(rig.decodeTps)} tok/s</strong></div>
          <div><span>Prefill</span><strong className="telemetry-number">{rate(rig.prefillTps)} tok/s</strong></div>
        </div>
        <PercentageBar label="Prompt cache" value={rig.promptCacheHitPct} detail={rig.promptCacheTotalTokens != null ? `${formatTokenCount(rig.promptCacheReusedTokens ?? 0)} / ${formatTokenCount(rig.promptCacheTotalTokens)} tokens reused` : undefined} />
        <PercentageBar label="Draft acceptance" value={rig.draftAcceptancePct} />
        {rig.gpuUtilPct != null && <div className="rig-meta-line"><Zap size={12} strokeWidth={1.75} /><span>GPU {rig.gpuUtilPct.toFixed(0)}%</span>{rig.thermalLabel && <span>{rig.thermalLabel}</span>}</div>}
        <div className="rig-meta-line"><MemoryStick size={12} strokeWidth={1.75} /><span>Context {formatTokenCount(rig.contextSize)}</span>{rig.requestsCompleted != null && <span>{rig.requestsCompleted} requests</span>}</div>
      </div>

      {isMac && (
        <div className="rig-connection">
          <div className="rig-section-label"><KeyRound size={12} strokeWidth={1.75} />Connection</div>
          <label className="rig-field"><span>HTTP endpoint / IP</span><input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="192.168.1.158:8000" /></label>
          <label className="rig-field"><span>SSH target</span><input value={sshTarget} onChange={(event) => setSshTarget(event.target.value)} placeholder="ozzenerol@192.168.1.158" /></label>
          <label className="rig-field"><span>SSH key</span><input value={sshKeyPath} onChange={(event) => setSshKeyPath(event.target.value)} placeholder="~/.ssh/id_ed25519" /></label>
          <button type="button" className="rig-secondary-action" onClick={() => void saveConnection()} disabled={busy.config}><Save size={12} strokeWidth={1.75} />Save connection</button>
        </div>
      )}

      <div className="rig-runtime">
        <div className="rig-section-label"><Settings2 size={12} strokeWidth={1.75} />Models and runtime</div>
        {loading && <div className="rig-loading"><RefreshCw size={12} className="spin" />Loading discovery and parameters</div>}
        {!loading && isCustom && <div className="rig-empty-note">Custom endpoint. Model selection is controlled by the remote server.</div>}
        {!loading && basaltParams && (
          <>
            <label className="rig-field"><span>Model pack</span><select value={basaltParams.modelPath} onChange={(event) => updateBasalt({ modelPath: event.target.value })}>
              {models.map((model) => <option key={model.id} value={model.id}>{model.label} · {model.sizeHint}</option>)}
              {models.length === 0 && <option value={basaltParams.modelPath}>{basaltParams.modelPath || 'Current pack'}</option>}
            </select></label>
            <div className="rig-field-row">
              <label className="rig-field"><span>Context</span><select value={basaltParams.contextLength} onChange={(event) => updateBasalt({ contextLength: Number(event.target.value) })}>{basaltContexts.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
              <label className="rig-field"><span>KV cache</span><select value={basaltParams.kvCacheFormat} onChange={(event) => updateBasalt({ kvCacheFormat: event.target.value as BasaltRuntimeParams['kvCacheFormat'] })}>{(family === 'mistral5' ? ['fp8', 'int8'] : family === 'hy4flash' ? ['fp16', 'int8', 'fp8', 'nvfp4'] : ['nvfp4', 'int8', 'fp16', 'k8v4', 'k8v5']).map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
            </div>
            <div className="rig-field-row">
              <label className="rig-field"><span>Speculation</span><select value={basaltParams.drafter} onChange={(event) => updateBasalt({ drafter: event.target.value as BasaltRuntimeParams['drafter'] })}>{(family === 'mistral5' ? ['off', 'mtp'] : family === 'hy4flash' ? ['dfly2', 'off'] : ['off', 'dflash2', 'mtp']).map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
              <label className="rig-field"><span>Route tail skip</span><input value={family === 'mistral5' ? 'off' : basaltParams.routeTailSkip} disabled={family === 'mistral5'} onChange={(event) => updateBasalt({ routeTailSkip: event.target.value })} placeholder="off" /></label>
            </div>
            {(family === 'hy4flash' || family === 'flashnext') && (
              <label className="rig-field"><span>{family === 'hy4flash' ? 'PLE I/O (Engram table)' : 'PLE I/O (n-gram table)'}</span><select value={basaltParams.pleIo === 'ram' ? 'ram' : 'direct'} onChange={(event) => updateBasalt({ pleIo: event.target.value as BasaltRuntimeParams['pleIo'] })}><option value="direct">direct (SSD · default)</option><option value="ram">{family === 'hy4flash' ? 'ram (needs 137+ GiB)' : 'ram (needs 120+ GiB)'}</option></select></label>
            )}
            <div className="rig-flag-note">{family === 'mistral5' ? `Mistral5 / NemoChonk: --spec ${basaltParams.drafter === 'off' ? '0' : '4'}; no drafter, PLE, or route-tail flag.` : family === 'hy4flash' ? `Hy4.1-flash: DFly2.1 --spec ${basaltParams.drafter === 'off' ? '0' : '8'}; --ple-io ${basaltParams.pleIo === 'ram' ? 'ram' : 'direct'}; --vision dynamic.` : family === 'flashnext' ? `Qwen3.8-Flash-Next: ${basaltParams.drafter === 'dflash2' ? '--drafter dflash2' : `--spec ${basaltParams.drafter === 'off' ? '0' : '8'}`}; --ple-io ${basaltParams.pleIo === 'ram' ? 'ram' : 'direct'}; --vision dynamic.` : 'Qwen4: FP8 is replaced with NVFP4; PLE uses RAM; speculation can be dflash2, mtp, or off.'}{family === 'mistral5' && (legacyVision ? ' Legacy UD-Q8_K_XL pack omits dynamic vision.' : ' Dynamic vision is enabled for this pack.')}</div>
          </>
        )}
        {!loading && macParams && (
          <>
            <label className="rig-field"><span>Model</span><select value={macParams.model} onChange={(event) => updateMac({ model: event.target.value })}>
              {models.map((model) => <option key={model.id} value={model.id}>{model.label} · {model.sizeHint}</option>)}
              {models.length === 0 && <option value={macParams.model}>{macParams.model || 'Current model'}</option>}
            </select></label>
            <div className="rig-field-row">
              <label className="rig-field"><span>Context</span><select value={macParams.contextLength} onChange={(event) => updateMac({ contextLength: Number(event.target.value) })}>{macContexts.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
              <label className="rig-field"><span>Reasoning</span><select value={macParams.reasoningEffort} onChange={(event) => updateMac({ reasoningEffort: event.target.value as MacSplashRuntimeParams['reasoningEffort'] })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
            </div>
            <div className="rig-field-row">
              <label className="rig-field"><span>Thinking budget</span><input type="number" min="0" step="128" value={macParams.thinkingBudget} onChange={(event) => updateMac({ thinkingBudget: Number(event.target.value) })} /></label>
              <label className="rig-field"><span>Network bind</span><select value={macParams.networkBind} onChange={(event) => updateMac({ networkBind: event.target.value as MacSplashRuntimeParams['networkBind'] })}><option value="lan">LAN</option><option value="local">Local</option></select></label>
            </div>
            <label className="rig-checkbox"><input type="checkbox" checked={macParams.closeCompetingApps} onChange={(event) => updateMac({ closeCompetingApps: event.target.checked })} /><span>Close competing apps before start</span></label>
          </>
        )}
        {!loading && params && !isCustom && <button type="button" className="rig-apply-action" onClick={() => void saveParams()} disabled={paramsBusy}><RotateCw size={12} strokeWidth={1.75} />{paramsBusy ? 'Applying and restarting' : 'Apply and restart'}</button>}
      </div>
      {message && <div className="rig-command-output">{message}</div>}
    </article>
  )
}

function RoleRow({ role, binding, rigs }: { role: RoleName; binding: RoleBinding; rigs: RigTelemetry[] }) {
  const [rigId, setRigId] = useState(binding.rigId)
  const [modelId, setModelId] = useState(binding.modelId ?? '')
  const [models, setModels] = useState<RigModel[]>([])
  const { setRole, busy } = useRigsStore()
  useEffect(() => {
    setRigId(binding.rigId)
    setModelId(binding.modelId ?? '')
  }, [binding.rigId, binding.modelId])
  useEffect(() => {
    const api = getApi()
    if (!api || rigId === 'auto') {
      setModels([])
      return
    }
    void api.rigs.listModels(rigId).then(setModels).catch(() => setModels([]))
  }, [rigId])
  const save = async () => {
    await setRole(role, { rigId, modelId: modelId || null })
  }
  return (
    <div className="role-row">
      <div className="role-row-heading"><span>{roleLabels[role]}</span><small>{roleDescriptions[role]}</small></div>
      <div className="role-row-controls">
        <select aria-label={`${roleLabels[role]} rig`} value={rigId} onChange={(event) => setRigId(event.target.value)}>
          {role === 'utility' && <option value="auto">Auto · idle or fastest</option>}
          {rigs.map((rig) => <option key={rig.rigId} value={rig.rigId}>{rig.displayName}</option>)}
          {rigId !== 'auto' && !rigs.some((rig) => rig.rigId === rigId) && <option value={rigId}>{rigId}</option>}
        </select>
        <select aria-label={`${roleLabels[role]} model`} value={modelId} disabled={rigId === 'auto'} onChange={(event) => setModelId(event.target.value)}>
          <option value="">Active model</option>
          {modelId && !models.some((model) => model.id === modelId) && <option value={modelId}>{modelId}</option>}
          {models.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
        </select>
        <button type="button" onClick={() => void save()} disabled={busy.roles || (rigId === binding.rigId && modelId === (binding.modelId ?? ''))}><Save size={12} strokeWidth={1.75} />Assign</button>
      </div>
    </div>
  )
}

function RoleMatrix({ config, rigs }: { config: RigConfig; rigs: RigTelemetry[] }) {
  return (
    <section className="role-matrix">
      <div className="rig-section-label"><Route size={12} strokeWidth={1.75} />Role Routing Matrix</div>
      {(['orchestrator', 'worker', 'utility'] as RoleName[]).map((role) => <RoleRow key={role} role={role} binding={config.roles[role]} rigs={rigs} />)}
    </section>
  )
}

function CustomEndpoints({ config }: { config: RigConfig }) {
  const [endpoints, setEndpoints] = useState(config.endpoints)
  const { updateConfig, busy } = useRigsStore()
  const endpointSignature = JSON.stringify(config.endpoints)
  useEffect(() => setEndpoints(config.endpoints), [endpointSignature])
  const save = async () => {
    await updateConfig({ endpoints })
  }
  const add = () => {
    setEndpoints((current) => [...current, {
      id: `custom-${Date.now()}`,
      label: `Custom endpoint ${current.length + 1}`,
      protocol: 'openai',
      url: 'http://127.0.0.1:8000',
    }])
  }
  return (
    <section className="custom-endpoints">
      <div className="rig-section-label"><Server size={12} strokeWidth={1.75} />Custom endpoints</div>
      {endpoints.length === 0 && <div className="rig-empty-note">No additional OpenAI or Anthropic endpoints configured.</div>}
      {endpoints.map((endpoint, index) => (
        <div className="endpoint-editor" key={endpoint.id}>
          <div className="endpoint-editor-top">
            <input aria-label="Endpoint name" value={endpoint.label} onChange={(event) => setEndpoints((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, label: event.target.value } : item))} />
            <button type="button" aria-label={`Remove ${endpoint.label}`} onClick={() => setEndpoints((current) => current.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={13} strokeWidth={1.75} /></button>
          </div>
          <div className="endpoint-editor-row">
            <select aria-label="Endpoint protocol" value={endpoint.protocol} onChange={(event) => setEndpoints((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, protocol: event.target.value as 'openai' | 'anthropic' } : item))}><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option></select>
            <input aria-label="Endpoint URL" value={endpoint.url} onChange={(event) => setEndpoints((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, url: event.target.value } : item))} placeholder="http://host:port" />
          </div>
        </div>
      ))}
      <div className="endpoint-editor-actions"><button type="button" onClick={add}><Plus size={12} strokeWidth={1.75} />Add endpoint</button><button type="button" onClick={() => void save()} disabled={busy.config}><Save size={12} strokeWidth={1.75} />Save endpoints</button></div>
    </section>
  )
}

export function RigsTab() {
  const snapshot = useRigsStore((state) => state.snapshot)
  const error = useRigsStore((state) => state.error)
  const refresh = useRigsStore((state) => state.refresh)
  if (!snapshot) {
    return <div className="rigs-tab rigs-loading"><Cpu size={20} strokeWidth={1.5} /><span>Connecting to rig controls</span><button type="button" onClick={() => void refresh()}><RefreshCw size={12} strokeWidth={1.75} />Refresh</button></div>
  }
  return (
    <div className="rigs-tab">
      <div className="rigs-heading"><Cpu size={18} strokeWidth={1.5} /><div><strong>Rig controls</strong><span>Local Basalt and remote Splash telemetry</span></div><button type="button" className="rigs-refresh" onClick={() => void refresh()} title="Refresh telemetry"><RefreshCw size={14} strokeWidth={1.75} /></button></div>
      {error && <div className="rig-error">{error}</div>}
      {snapshot.rigs.map((rig) => <RigCard key={rig.rigId} rig={rig} config={snapshot.config} />)}
      <CustomEndpoints config={snapshot.config} />
      <RoleMatrix config={snapshot.config} rigs={snapshot.rigs} />
    </div>
  )
}
