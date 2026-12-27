import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  access,
  chmod,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type {
  BasaltModelFamily,
  BasaltRuntimeParams,
  RigModel,
  RigRuntimeParams,
  RigTelemetry,
} from '../../shared/types'
import {
  asArray,
  asRecord,
  errorMessage,
  fetchJson,
  FetchLike,
  fetchText,
  numberValue,
  normalizeHttpUrl,
  ProcessOptions,
  ProcessResult,
  requireProcessSuccess,
  runProcess,
  stringValue,
} from './rigUtils'

const CONTEXT_LENGTHS = [32_768, 65_536, 131_072, 262_144, 524_288, 1_048_576] as const
const QWEN_KV_FORMATS = ['nvfp4', 'int8', 'fp16', 'k8v4', 'k8v5'] as const
const HY4_KV_FORMATS = ['fp16', 'int8', 'fp8', 'nvfp4'] as const
const GIB = 1024 ** 3

export interface BasaltAdapterOptions {
  endpoint?: string
  modelsDir?: string
  startScriptPath?: string
  cliPath?: string
  homeDir?: string
  fetch?: FetchLike
  run?: (command: string, args?: string[], options?: ProcessOptions) => Promise<ProcessResult>
}

export function basaltFamily(modelPath: string): BasaltModelFamily {
  const lower = modelPath.toLowerCase()
  if (/nemochonk|mistral5|mistral-5/.test(lower)) return 'mistral5'
  if (/hy4|hy_v4/.test(lower)) return 'hy4flash'
  if (/flash-next|flashnext|qwen3\.8-fn|qwen38-fn/.test(lower)) return 'flashnext'
  return 'qwen4'
}

function allowedContext(value: number): number {
  return CONTEXT_LENGTHS.includes(value as (typeof CONTEXT_LENGTHS)[number])
    ? value
    : 262_144
}

function safeRouteTailSkip(value: string): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed === 'off') return 'off'
  return /^[a-zA-Z0-9_.:-]+$/.test(trimmed) ? trimmed : 'off'
}

export function sanitizeBasaltParams(params: BasaltRuntimeParams): BasaltRuntimeParams {
  const modelPath = params.modelPath.trim()
  const family = basaltFamily(modelPath)
  const contextLength = allowedContext(Math.round(params.contextLength))
  if (family === 'mistral5') {
    return {
      modelPath,
      contextLength,
      kvCacheFormat: params.kvCacheFormat === 'int8' ? 'int8' : 'fp8',
      drafter: params.drafter === 'off' ? 'off' : 'mtp',
      pleIo: 'off',
      routeTailSkip: 'off',
      vision: /ud-q8_k_xl/i.test(modelPath) ? 'off' : 'dynamic',
    }
  }
  if (family === 'hy4flash') {
    const kvCacheFormat = HY4_KV_FORMATS.includes(params.kvCacheFormat as (typeof HY4_KV_FORMATS)[number])
      ? params.kvCacheFormat
      : 'fp16'
    return {
      modelPath,
      contextLength,
      kvCacheFormat,
      drafter: params.drafter === 'off' ? 'off' : 'dfly2',
      pleIo: params.pleIo === 'ram' ? 'ram' : 'direct',
      routeTailSkip: safeRouteTailSkip(params.routeTailSkip),
      vision: params.vision === 'off' ? 'off' : 'dynamic',
    }
  }
  if (family === 'flashnext') {
    const kvCacheFormat = QWEN_KV_FORMATS.includes(params.kvCacheFormat as (typeof QWEN_KV_FORMATS)[number])
      ? params.kvCacheFormat
      : 'int8'
    return {
      modelPath,
      contextLength,
      kvCacheFormat,
      drafter: params.drafter === 'off' || params.drafter === 'dflash2' ? params.drafter : 'mtp',
      pleIo: params.pleIo === 'ram' ? 'ram' : 'direct',
      routeTailSkip: safeRouteTailSkip(params.routeTailSkip),
      vision: params.vision === 'off' ? 'off' : 'dynamic',
    }
  }
  const kvCacheFormat = QWEN_KV_FORMATS.includes(params.kvCacheFormat as (typeof QWEN_KV_FORMATS)[number])
    ? params.kvCacheFormat
    : 'nvfp4'
  return {
    modelPath,
    contextLength,
    kvCacheFormat,
    drafter: params.drafter === 'off' || params.drafter === 'mtp'
      ? params.drafter
      : 'dflash2',
    pleIo: params.pleIo === 'direct' ? 'direct' : 'ram',
    routeTailSkip: safeRouteTailSkip(params.routeTailSkip),
    vision: 'off',
  }
}

function quoteDoubleQuoted(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/`/g, '\\`')
}

function scriptValue(script: string, variable: string): string | null {
  const match = script.match(new RegExp(`\\$\\{${variable}:-([^}]*)\\}`))
  return match?.[1]?.replace(/^["']|["']$/g, '') ?? null
}

function expandHome(value: string, homeDir: string): string {
  const unescaped = value.replace(/\\\$/g, '$')
  return unescaped.replace(/^\$HOME(?=\/|$)/, homeDir)
}

export function parseBasaltScript(
  script: string,
  homeDir = homedir(),
  fallbackModelPath = '',
): BasaltRuntimeParams {
  const modelPath = expandHome(scriptValue(script, 'MODEL') ?? fallbackModelPath, homeDir)
  const contextLength = Number(scriptValue(script, 'CTX') ?? 262_144)
  const kv = scriptValue(script, 'KV')
  const spec = scriptValue(script, 'SPEC')
  const drafter = scriptValue(script, 'DRAFTER')
  const ple = scriptValue(script, 'PLE')
  const routeMatch = script.match(/\$\{TS-([^}]*)\}/)
  const routeTailSkip = routeMatch?.[1] || 'off'
  const family = basaltFamily(modelPath)
  const parsed: BasaltRuntimeParams = {
    modelPath,
    contextLength: allowedContext(contextLength),
    kvCacheFormat: family === 'mistral5'
      ? kv === 'int8' ? 'int8' : 'fp8'
      : family === 'hy4flash'
        ? HY4_KV_FORMATS.includes(kv as (typeof HY4_KV_FORMATS)[number])
          ? kv as (typeof HY4_KV_FORMATS)[number]
          : 'fp16'
        : family === 'flashnext'
          ? QWEN_KV_FORMATS.includes(kv as (typeof QWEN_KV_FORMATS)[number])
            ? kv as (typeof QWEN_KV_FORMATS)[number]
            : 'int8'
          : QWEN_KV_FORMATS.includes(kv as (typeof QWEN_KV_FORMATS)[number])
            ? kv as (typeof QWEN_KV_FORMATS)[number]
            : 'nvfp4',
    drafter: family === 'mistral5'
      ? spec === '0' ? 'off' : 'mtp'
      : family === 'hy4flash'
        ? spec === '0' ? 'off' : 'dfly2'
        : family === 'flashnext'
          ? drafter === 'dflash2' ? 'dflash2' : spec === '0' || drafter === 'off' ? 'off' : 'mtp'
          : drafter === 'off' || drafter === 'mtp' ? drafter : spec === '0' ? 'off' : 'dflash2',
    pleIo: family === 'mistral5'
      ? 'off'
      : family === 'hy4flash' || family === 'flashnext'
        ? ple === 'ram' ? 'ram' : 'direct'
        : ple === 'direct' ? 'direct' : 'ram',
    routeTailSkip: family === 'mistral5' ? 'off' : safeRouteTailSkip(routeTailSkip),
    vision: family === 'mistral5' && !/ud-q8_k_xl/i.test(modelPath)
      ? 'dynamic'
      : family === 'hy4flash' || family === 'flashnext'
        ? 'dynamic'
        : 'off',
  }
  return sanitizeBasaltParams(parsed)
}

export function generateBasaltScript(params: BasaltRuntimeParams): string {
  const sanitized = sanitizeBasaltParams(params)
  const model = quoteDoubleQuoted(sanitized.modelPath)
  const context = sanitized.contextLength
  const kv = sanitized.kvCacheFormat
  const family = basaltFamily(sanitized.modelPath)
  if (family === 'mistral5') {
    const spec = sanitized.drafter === 'off' ? '0' : '4'
    const vision = sanitized.vision === 'off' ? '' : '  --vision dynamic \\\n'
    return `#!/usr/bin/env bash\nDIST="$HOME/llm/src/basalt"\nMODEL="\${MODEL:-${model}}"\nexec "$DIST/bin/basalt" serve "$MODEL" \\\n  --gpu 0 \\\n  --spec "\${SPEC:-${spec}}" \\\n  --max-context "\${CTX:-${context}}" \\\n  --kv "\${KV:-${kv}}" \\\n${vision}  --vram-reserve-mib "\${RESERVE:-256}" \\\n  --host "\${HOST:-0.0.0.0}" \\\n  --port "\${PORT:-8080}"\n`
  }
  if (family === 'hy4flash') {
    const spec = sanitized.drafter === 'off' ? '0' : '8'
    const ple = sanitized.pleIo === 'ram' ? 'ram' : 'direct'
    const routeDefault = sanitized.routeTailSkip === 'off' ? '' : sanitized.routeTailSkip
    const visionLine = sanitized.vision === 'off' ? '' : '  --vision dynamic\n'
    return `#!/usr/bin/env bash\nDIST="$HOME/llm/src/basalt"\nMODEL="\${MODEL:-${model}}"\nTS="\${TS-${routeDefault}}"\nARGS=(\n  "$MODEL"\n  --gpu 0\n  --spec "\${SPEC:-${spec}}"\n  --max-context "\${CTX:-${context}}"\n  --kv "\${KV:-${kv}}"\n  --ple-io "\${PLE:-${ple}}"\n${visionLine}  --vram-reserve-mib "\${RESERVE:-256}"\n  --host "\${HOST:-0.0.0.0}"\n  --port "\${PORT:-8080}"\n)\n[ -n "$TS" ] && ARGS+=(--route-tail-skip "$TS")\nexec "$DIST/bin/basalt" serve "\${ARGS[@]}"\n`
  }

  if (family === 'flashnext') {
    const ple = sanitized.pleIo === 'ram' ? 'ram' : 'direct'
    const routeDefault = sanitized.routeTailSkip === 'off' ? '' : sanitized.routeTailSkip
    const visionLine = sanitized.vision === 'off' ? '' : '  --vision dynamic\n'
    const draftLine = sanitized.drafter === 'dflash2'
      ? '  --drafter "${DRAFTER:-dflash2}"\n'
      : `  --spec "\${SPEC:-${sanitized.drafter === 'off' ? '0' : '8'}}"\n`
    return `#!/usr/bin/env bash\nDIST="$HOME/llm/src/basalt"\nMODEL="\${MODEL:-${model}}"\nTS="\${TS-${routeDefault}}"\nARGS=(\n  "$MODEL"\n  --gpu 0\n${draftLine}  --max-context "\${CTX:-${context}}"\n  --kv "\${KV:-${kv}}"\n  --ple-io "\${PLE:-${ple}}"\n${visionLine}  --vram-reserve-mib "\${RESERVE:-256}"\n  --host "\${HOST:-0.0.0.0}"\n  --port "\${PORT:-8080}"\n)\n[ -n "$TS" ] && ARGS+=(--route-tail-skip "$TS")\nexec "$DIST/bin/basalt" serve "\${ARGS[@]}"\n`
  }

  const drafterLine = `  --drafter "\${DRAFTER:-${sanitized.drafter}}"\n`
  const ple = sanitized.pleIo === 'direct' ? 'direct' : 'ram'
  const routeDefault = sanitized.routeTailSkip === 'off' ? '' : sanitized.routeTailSkip
  return `#!/usr/bin/env bash\nDIST="$HOME/llm/src/basalt"\nMODEL="\${MODEL:-${model}}"\nTS="\${TS-${routeDefault}}"\nARGS=(\n  "$MODEL"\n  --gpu 0\n  --kv "\${KV:-${kv}}"\n  --max-context "\${CTX:-${context}}"\n${drafterLine}  --ple-io "\${PLE:-${ple}}"\n  --host "\${HOST:-0.0.0.0}"\n  --port "\${PORT:-8080}"\n)\n[ -n "$TS" ] && ARGS+=(--route-tail-skip "$TS")\n[ -n "\${RESERVE:-}" ] && ARGS+=(--vram-reserve-mib "$RESERVE")\nexec "$DIST/bin/basalt" serve "\${ARGS[@]}"\n`
}

function prettyBasaltName(filename: string): string {
  const stem = filename.replace(/\.basalt$/i, '')
  const separator = stem.lastIndexOf('-')
  if (separator > 0) {
    return `${stem.slice(0, separator).replace(/-/g, ' ')} · ${stem.slice(separator + 1)}`
  }
  return stem.replace(/-/g, ' ')
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function collectModels(directory: string, depth: number, output: RigModel[]): Promise<void> {
  if (depth > 6) return
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return
  }
  await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      await collectModels(path, depth + 1, output)
      return
    }
    if (!entry.isFile() || entry.name.toLowerCase().endsWith('.basalt') === false) return
    try {
      const info = await stat(path)
      output.push({
        id: path,
        label: prettyBasaltName(entry.name),
        pathOrRepo: path,
        sizeHint: `${(info.size / GIB).toFixed(1)} GB`,
        family: basaltFamily(path),
        opencodeRef: 'local-q4/ckpt',
      })
    } catch {
      return
    }
  }))
}

function readMeminfo(text: string): { usedGb: number; totalGb: number } | null {
  let totalKb = 0
  let availableKb = 0
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^(MemTotal|MemAvailable):\s+(\d+)\s+kB/i)
    if (!match) continue
    if (match[1]?.toLowerCase() === 'memtotal') totalKb = Number(match[2])
    if (match[1]?.toLowerCase() === 'memavailable') availableKb = Number(match[2])
  }
  if (totalKb <= 0) return null
  return { usedGb: Math.max(0, totalKb - availableKb) / (1024 * 1024), totalGb: totalKb / (1024 * 1024) }
}

interface GpuStats {
  usedGb: number
  totalGb: number
  utilPct: number | null
  tempC: number | null
}

function parseGpuCsv(output: string): GpuStats | null {
  const line = output.split(/\r?\n/).find((item) => item.trim())
  if (!line) return null
  const parts = line.split(',').map((part) => Number(part.trim()))
  if (parts.length < 4 || parts.slice(0, 4).some((part) => !Number.isFinite(part))) return null
  return { usedGb: parts[0]! / 1024, totalGb: parts[1]! / 1024, utilPct: parts[2]!, tempC: parts[3]! }
}

function parseGpuState(text: string): GpuStats | null {
  const values = new Map<string, number>()
  for (const line of text.split(/\r?\n/)) {
    const separator = line.indexOf('=')
    if (separator < 0) continue
    const value = Number(line.slice(separator + 1).trim())
    if (Number.isFinite(value)) values.set(line.slice(0, separator).trim(), value)
  }
  const usedGb = values.get('vram_used')
  const totalGb = values.get('vram_total')
  if (usedGb == null && totalGb == null) return null
  return {
    usedGb: usedGb ?? 0,
    totalGb: totalGb ?? 16,
    utilPct: values.get('gpu_pct') ?? null,
    tempC: values.get('temp') ?? null,
  }
}

function requestPrefill(request: Record<string, unknown>): number | null {
  const prompt = numberValue(request.prompt_tokens)
  const reused = numberValue(request.reused) ?? 0
  const promptMs = numberValue(request.prompt_ms)
  const newTokens = (prompt ?? 0) - reused
  if (prompt == null || promptMs == null || promptMs <= 0 || newTokens <= 0) return null
  return newTokens / (promptMs / 1000)
}

export function parseBasaltMetrics(payload: unknown): Partial<RigTelemetry> {
  const root = asRecord(payload) ?? {}
  const engine = asRecord(root.engine) ?? {}
  const live = asRecord(root.live) ?? {}
  const requests = asArray(root.requests).map(asRecord).filter((item): item is Record<string, unknown> => item !== null)
  const lastRequest = requests.at(-1)
  const model = stringValue(engine.model) ?? stringValue(root.model)
  const context = numberValue(engine.context) ?? numberValue(engine.max_context) ?? numberValue(root.context)
  const decode = numberValue(live.tok_s) ?? numberValue(root.tok_s) ?? numberValue(lastRequest?.decode_tok_s) ?? 0
  const prefillFromRequests = [...requests].reverse()
    .map((request) => ({ request, rate: requestPrefill(request) }))
    .find((item) => item.rate != null && ((numberValue(item.request.prompt_tokens) ?? 0) - (numberValue(item.request.reused) ?? 0)) >= 256)
  const prefill = numberValue(live.prefill_tok_s_mean)
    ?? numberValue(root.prefill_tok_s_mean)
    ?? prefillFromRequests?.rate
    ?? numberValue(lastRequest && requestPrefill(lastRequest))
    ?? 0
  let drafted = 0
  let accepted = 0
  let reused = 0
  let prompt = 0
  for (const request of requests) {
    drafted += numberValue(request.drafts_offered) ?? 0
    accepted += numberValue(request.drafts_accepted) ?? 0
    reused += numberValue(request.reused) ?? 0
    prompt += numberValue(request.prompt_tokens) ?? 0
  }
  const totals = asRecord(root.totals)
  if (requests.length === 0 && totals) {
    drafted = numberValue(totals.drafted) ?? 0
    accepted = numberValue(totals.accepted) ?? 0
    reused = numberValue(totals.reused) ?? 0
    prompt = numberValue(totals.prompt) ?? 0
  }
  const draftAcceptance = drafted > 0
    ? accepted / drafted * 100
    : numberValue(root.dflash_acceptance_pct) ?? numberValue(root.spec_accept_pct)
  const cacheHit = prompt > 0
    ? reused / prompt * 100
    : numberValue(root.prompt_cache_hit_pct) ?? numberValue(root.prefix_cache_hit_pct)
  const hardware = asRecord(root.hardware)
  const gpu = asArray(hardware?.gpus).map(asRecord).find((item): item is Record<string, unknown> => item !== null)
  const hardwareRamUsed = numberValue(hardware?.ram_used)
  const hardwareRamTotal = numberValue(hardware?.ram_total)
  const gpuUsedBytes = numberValue(gpu?.mem_used)
  const gpuTotalBytes = numberValue(gpu?.mem_total)
  return {
    activeModel: model,
    activeModelId: model,
    contextSize: context ?? 0,
    phase: stringValue(live.state) ?? stringValue(root.state) ?? 'ready',
    decodeTps: decode,
    prefillTps: prefill,
    draftAcceptancePct: draftAcceptance,
    draftedTokensTotal: drafted > 0 ? drafted : null,
    acceptedDraftTokensTotal: accepted > 0 ? accepted : null,
    promptCacheHitPct: cacheHit,
    promptCacheReusedTokens: prompt > 0 ? reused : null,
    promptCacheTotalTokens: prompt > 0 ? prompt : null,
    ttftMs: lastRequest ? (numberValue(lastRequest.ttft_s) ?? 0) * 1000 : null,
    requestsCompleted: requests.length > 0 ? requests.length : numberValue(totals?.requests),
    gpuUtilPct: numberValue(gpu?.util),
    gpuTempC: numberValue(gpu?.temp),
    memoryUsedGb: gpuUsedBytes == null ? undefined : gpuUsedBytes / GIB,
    memoryTotalGb: gpuTotalBytes == null ? undefined : gpuTotalBytes / GIB,
    systemRamUsedGb: hardwareRamUsed == null ? null : hardwareRamUsed / GIB,
    systemRamTotalGb: hardwareRamTotal == null ? null : hardwareRamTotal / GIB,
  }
}

export class BasaltAdapter {
  readonly rigId = 'rig-basalt-01'
  private endpoint: string
  private readonly modelsDir: string
  private readonly startScriptPath: string
  private readonly cliPath: string
  private readonly homeDir: string
  private readonly fetcher: FetchLike
  private readonly run: (command: string, args?: string[], options?: ProcessOptions) => Promise<ProcessResult>

  constructor(options: BasaltAdapterOptions = {}) {
    this.homeDir = options.homeDir ?? homedir()
    this.endpoint = normalizeHttpUrl(options.endpoint ?? process.env.LLM_DECK_PC_URL ?? 'http://127.0.0.1:8080')
    this.modelsDir = options.modelsDir ?? process.env.LLM_DECK_BASALT_DIR ?? join(this.homeDir, 'llm', 'models')
    this.startScriptPath = options.startScriptPath ?? process.env.LLM_DECK_BASALT_SCRIPT ?? join(this.homeDir, 'llm', 'start-qwen4-basalt.sh')
    this.cliPath = options.cliPath ?? join(this.homeDir, '.local', 'bin', 'qwen4')
    this.fetcher = options.fetch ?? fetch
    this.run = options.run ?? runProcess
  }

  updateEndpoint(endpoint: string): void {
    this.endpoint = normalizeHttpUrl(endpoint)
  }

  private isRemoteHost(): boolean {
    if (process.platform !== 'linux') return true
    return !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(this.endpoint)
  }

  private remoteSshTarget(): string {
    if (process.env.LLM_DECK_PC_SSH) return process.env.LLM_DECK_PC_SSH
    try {
      const host = new URL(this.endpoint).hostname
      if (host && host !== '127.0.0.1' && host !== 'localhost') return `dev@${host}`
    } catch {
      // Fallback below
    }
    return 'dev@192.168.1.169'
  }

  private async sshPc(command: string, timeoutMs: number): Promise<string> {
    const prefixed = `export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"; ${command}`
    const result = await this.run('ssh', [
      '-o', 'BatchMode=yes',
      '-o', 'ConnectTimeout=3',
      this.remoteSshTarget(),
      prefixed,
    ], { timeoutMs })
    return requireProcessSuccess(result, 'PC SSH').stdout
  }

  async readParams(): Promise<BasaltRuntimeParams> {
    let script = ''
    try {
      if (this.isRemoteHost()) {
        script = await this.sshPc('cat "$HOME/llm/start-qwen4-basalt.sh"', 4_000)
      } else {
        script = await readFile(this.startScriptPath, 'utf8')
      }
    } catch {
      return this.defaultParams()
    }
    return parseBasaltScript(script, this.isRemoteHost() ? '/home/dev' : this.homeDir, this.defaultModelPath())
  }

  async writeParams(params: BasaltRuntimeParams): Promise<BasaltRuntimeParams> {
    const sanitized = sanitizeBasaltParams(params)
    const script = generateBasaltScript(sanitized)
    if (this.isRemoteHost()) {
      const encoded = Buffer.from(script, 'utf8').toString('base64')
      await this.sshPc(`mkdir -p "$HOME/llm" && printf '%s' '${encoded}' | base64 -d > "$HOME/llm/start-qwen4-basalt.sh.tmp" && chmod 755 "$HOME/llm/start-qwen4-basalt.sh.tmp" && mv "$HOME/llm/start-qwen4-basalt.sh.tmp" "$HOME/llm/start-qwen4-basalt.sh"`, 8_000)
      return sanitized
    }
    await mkdir(dirname(this.startScriptPath), { recursive: true })
    const temporaryPath = join(dirname(this.startScriptPath), `.start-qwen4.${process.pid}.${randomUUID()}.tmp`)
    await writeFile(temporaryPath, script, { encoding: 'utf8', mode: 0o755 })
    await rename(temporaryPath, this.startScriptPath)
    await chmod(this.startScriptPath, 0o755)
    return sanitized
  }

  async writeScriptParams(params: BasaltRuntimeParams): Promise<BasaltRuntimeParams> {
    return this.writeParams(params)
  }

  async listModels(_forceRefresh = false): Promise<RigModel[]> {
    const models: RigModel[] = []
    if (this.isRemoteHost()) {
      try {
        const out = await this.sshPc('find "$HOME/llm/models" -maxdepth 6 -type f -name "*.basalt" -printf "%s\\t%p\\n" 2>/dev/null || true', 6_000)
        for (const line of out.split(/\r?\n/)) {
          const [sizeStr, filePath] = line.split('\t')
          if (!filePath) continue
          const size = Number(sizeStr)
          models.push({
            id: filePath,
            label: prettyBasaltName(basename(filePath)),
            pathOrRepo: filePath,
            sizeHint: Number.isFinite(size) && size > 0 ? `${(size / GIB).toFixed(1)} GB` : 'unknown',
            family: basaltFamily(filePath),
            opencodeRef: 'local-q4/ckpt',
          })
        }
      } catch {
        // Fallback below
      }
    } else {
      await collectModels(this.modelsDir, 0, models)
    }
    if (models.length === 0) {
      const params = await this.readParams()
      models.push({
        id: params.modelPath,
        label: prettyBasaltName(basename(params.modelPath)),
        pathOrRepo: params.modelPath,
        sizeHint: 'unknown',
        family: basaltFamily(params.modelPath),
      })
    }
    return models.sort((a, b) => a.label.localeCompare(b.label))
  }

  async getParams(): Promise<BasaltRuntimeParams> {
    return this.readParams()
  }

  async applyParams(params: RigRuntimeParams): Promise<string> {
    if (!('modelPath' in params)) throw new Error('Expected Basalt runtime parameters')
    await this.writeParams(params)
    return this.lifecycle('restart')
  }

  async lifecycle(action: 'start' | 'stop' | 'restart' | 'status'): Promise<string> {
    const timeoutMs = action === 'start' ? 130_000 : action === 'restart' ? 150_000 : 20_000
    if (this.isRemoteHost()) {
      return (await this.sshPc(`qwen4 ${action}`, timeoutMs)).trim()
    }
    const result = await this.run(this.cliPath, [action], { timeoutMs })
    return requireProcessSuccess(result, `qwen4 ${action}`).stdout.trim()
  }

  async logs(lines = 80): Promise<string[]> {
    const clamped = Math.min(500, Math.max(10, Math.round(lines)))
    if (this.isRemoteHost()) {
      return (await this.sshPc(`qwen4 logs ${clamped}`, 8_000)).split(/\r?\n/).filter(Boolean)
    }
    const result = await this.run(this.cliPath, ['logs', String(clamped)], { timeoutMs: 8_000 })
    return requireProcessSuccess(result, 'qwen4 logs').stdout.split(/\r?\n/).filter(Boolean)
  }

  private defaultModelPath(): string {
    return join(this.modelsDir, 'qwen-flash-next-nvfp4', 'Qwen3.8-FN-NVFP4-DQ6_K.basalt')
  }

  private async defaultParams(): Promise<BasaltRuntimeParams> {
    const modelPath = this.defaultModelPath()
    const family = basaltFamily(modelPath)
    return sanitizeBasaltParams({
      modelPath,
      contextLength: family === 'flashnext' ? 131_072 : 262_144,
      kvCacheFormat: family === 'mistral5' ? 'fp8' : family === 'hy4flash' ? 'fp16' : family === 'flashnext' ? 'int8' : 'nvfp4',
      drafter: family === 'mistral5' || family === 'flashnext' ? 'mtp' : family === 'hy4flash' ? 'dfly2' : 'dflash2',
      pleIo: family === 'mistral5' ? 'off' : family === 'hy4flash' || family === 'flashnext' ? 'direct' : 'ram',
      routeTailSkip: 'off',
    })
  }

  private async gpuStats(): Promise<GpuStats> {
    const fallback: GpuStats = { usedGb: 0, totalGb: 16, utilPct: null, tempC: null }
    const nvidia = await this.run('nvidia-smi', [
      '--query-gpu=memory.used,memory.total,utilization.gpu,temperature.gpu',
      '--format=csv,noheader,nounits',
    ], { timeoutMs: 900 }).catch(() => null)
    const fromNvidia = nvidia && nvidia.error == null && nvidia.code === 0 ? parseGpuCsv(nvidia.stdout) : null
    if (fromNvidia) return fromNvidia
    const helper = join(this.homeDir, '.local', 'bin', 'paperink-gpu-stats')
    if (await pathExists(helper)) {
      await this.run(helper, [], { timeoutMs: 900 }).catch(() => undefined)
    }
    const statePath = join(process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}`, 'paperink-gpu.state')
    try {
      const state = parseGpuState(await readFile(statePath, 'utf8'))
      if (state) return state
    } catch {
      return fallback
    }
    return fallback
  }

  async pollTelemetry(): Promise<RigTelemetry> {
    const remote = this.isRemoteHost()
    const [params, ramText, gpu, metricsResult, modelsResult] = await Promise.all([
      remote ? this.defaultParams() : this.readParams(),
      remote ? Promise.resolve('') : readFile('/proc/meminfo', 'utf8').catch(() => ''),
      remote
        ? Promise.resolve<GpuStats>({ usedGb: 0, totalGb: 16, utilPct: null, tempC: null })
        : this.gpuStats(),
      fetchText(this.fetcher, `${this.endpoint}/metrics`, 1_500).then((text) => {
        try {
          return JSON.parse(text) as unknown
        } catch {
          return null
        }
      }).catch(() => null),
      fetchJson(this.fetcher, `${this.endpoint}/v1/models`, 1_500).catch(() => null),
    ])
    const parsed = parseBasaltMetrics(metricsResult)
    const ram = readMeminfo(ramText)
    const fallbackModel = basename(params.modelPath).replace(/\.basalt$/i, '')
    const modelFromApi = asArray(asRecord(modelsResult)?.data).map(asRecord).find((item) => item !== null)
    const rawApiModel = parsed.activeModel ?? stringValue(modelFromApi?.id) ?? fallbackModel
    const isGenericModelId = !rawApiModel || /^(ckpt|default|model|local)$/i.test(rawApiModel.trim())
    const activeModel = isGenericModelId ? fallbackModel : rawApiModel
    const activeModelId = rawApiModel || fallbackModel
    const contextSize = parsed.contextSize || numberValue(modelFromApi?.context_length) || params.contextLength
    const metricsFailed = metricsResult == null
    const state: RigTelemetry['state'] = metricsFailed ? 'stopped' : 'running'
    const hasGpuStats = gpu.usedGb > 0 || gpu.utilPct != null || gpu.tempC != null
    const gpuUsed = hasGpuStats ? gpu.usedGb : parsed.memoryUsedGb ?? gpu.usedGb
    const gpuTotal = hasGpuStats || parsed.memoryTotalGb == null ? gpu.totalGb : parsed.memoryTotalGb
    const systemRamUsed = ram?.usedGb ?? parsed.systemRamUsedGb ?? null
    const systemRamTotal = ram?.totalGb ?? parsed.systemRamTotalGb ?? null
    const tempC = gpu.tempC ?? parsed.gpuTempC ?? null
    const utilPct = gpu.utilPct ?? parsed.gpuUtilPct ?? null
    const ttftMs = parsed.ttftMs ?? null
    return {
      rigId: this.rigId,
      displayName: this.rigId,
      subtitle: 'RTX 5060 Ti 16 GB + 94 GiB RAM · Basalt v0.11.0 (fork)',
      endpoint: this.endpoint,
      state,
      phase: metricsFailed ? null : parsed.phase ?? 'ready',
      activeModel,
      activeModelId,
      contextSize,
      decodeTps: metricsFailed ? 0 : parsed.decodeTps ?? 0,
      prefillTps: metricsFailed ? 0 : parsed.prefillTps ?? 0,
      memoryUsedGb: Number.isFinite(gpuUsed) ? gpuUsed : 0,
      memoryTotalGb: Number.isFinite(gpuTotal) ? gpuTotal : 0,
      memoryLabel: 'VRAM',
      systemRamUsedGb: systemRamUsed,
      systemRamTotalGb: systemRamTotal,
      gpuTempC: tempC,
      thermalLabel: tempC == null ? null : `${tempC.toFixed(0)}°C`,
      gpuUtilPct: utilPct,
      draftAcceptancePct: metricsFailed ? null : parsed.draftAcceptancePct ?? null,
      draftedTokensTotal: metricsFailed ? null : parsed.draftedTokensTotal ?? null,
      acceptedDraftTokensTotal: parsed.acceptedDraftTokensTotal ?? null,
      promptCacheHitPct: metricsFailed ? null : parsed.promptCacheHitPct ?? null,
      promptCacheReusedTokens: metricsFailed ? null : parsed.promptCacheReusedTokens ?? null,
      promptCacheTotalTokens: metricsFailed ? null : parsed.promptCacheTotalTokens ?? null,
      ttftMs,
      requestsCompleted: metricsFailed ? null : parsed.requestsCompleted ?? null,
      updatedAt: Date.now(),
      stale: metricsFailed,
      error: metricsFailed ? 'Basalt metrics unavailable' : null,
      dflashAcceptancePct: parsed.draftAcceptancePct ?? null,
      dflashDraftedTotal: parsed.draftedTokensTotal ?? null,
      dflashAcceptedTotal: parsed.acceptedDraftTokensTotal ?? null,
      lastUpdatedMs: Date.now(),
    }
  }
}

export { errorMessage }
