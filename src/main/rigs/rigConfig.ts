import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import type {
  CustomEndpoint,
  RoleBinding,
  RoleName,
  RigConfig,
  RigConfigPatch,
} from '../../shared/types'
import { normalizeHttpUrl } from './rigUtils'

export const DEFAULT_RIG_CONFIG_PATH = join(homedir(), '.config', 'guallera', 'rigs.json')
export const DEFAULT_BASALT_ID = 'rig-basalt-01'
export const DEFAULT_MAC_ID = 'mac-splash-01'

export function defaultRigConfig(): RigConfig {
  const isMac = process.platform === 'darwin'
  return {
    pc: {
      endpoint: process.env.LLM_DECK_PC_URL ?? (isMac ? 'http://192.168.1.169:8080' : 'http://127.0.0.1:8080'),
    },
    mac: {
      endpoint: process.env.LLM_DECK_MAC_URL ?? (isMac ? 'http://127.0.0.1:8000' : 'http://192.168.1.158:8000'),
      sshTarget: process.env.LLM_DECK_MAC_SSH ?? (isMac ? 'local' : 'ozzenerol@192.168.1.158'),
      sshKeyPath: '~/.ssh/id_ed25519',
    },
    endpoints: [],
    roles: {
      orchestrator: { rigId: isMac ? DEFAULT_MAC_ID : DEFAULT_BASALT_ID, modelId: null },
      worker: { rigId: isMac ? DEFAULT_BASALT_ID : DEFAULT_MAC_ID, modelId: null },
      utility: { rigId: 'auto', modelId: null },
    },
    searxngUrl: process.env.SEARXNG_URL ?? 'http://192.168.1.142:8080',
  }
}

function cloneConfig(config: RigConfig): RigConfig {
  return {
    pc: { ...config.pc },
    mac: { ...config.mac },
    endpoints: config.endpoints.map((endpoint) => ({ ...endpoint })),
    roles: {
      orchestrator: { ...config.roles.orchestrator },
      worker: { ...config.roles.worker },
      utility: { ...config.roles.utility },
    },
    searxngUrl: config.searxngUrl,
  }
}

function safeString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function safeEndpoint(value: unknown, fallback: string, strict: boolean): string {
  const candidate = safeString(value, fallback)
  try {
    return normalizeHttpUrl(candidate)
  } catch (error) {
    if (strict) throw error
    return normalizeHttpUrl(fallback)
  }
}

function normalizeRole(value: unknown, fallback: RoleBinding, strict: boolean): RoleBinding {
  const record = value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
  const rigId = safeString(record.rigId, fallback.rigId)
  if (strict && !rigId) throw new Error('Role rig ID is empty')
  if (strict && record.modelId != null && typeof record.modelId !== 'string') {
    throw new Error('Role model ID must be a string or null')
  }
  const modelId = record.modelId == null || record.modelId === ''
    ? null
    : typeof record.modelId === 'string' ? record.modelId : fallback.modelId
  return { rigId, modelId }
}

function normalizeCustomEndpoint(value: unknown, index: number, strict: boolean): CustomEndpoint {
  const record = value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
  const protocol = record.protocol === 'anthropic' ? 'anthropic' : 'openai'
  const rawUrl = safeString(record.url, 'http://127.0.0.1:8000')
  let url: string
  try {
    url = normalizeHttpUrl(rawUrl)
  } catch (error) {
    if (strict) throw error
    url = 'http://127.0.0.1:8000'
  }
  return {
    id: safeString(record.id, `custom-${index + 1}-${randomUUID().slice(0, 8)}`),
    label: safeString(record.label, `Custom endpoint ${index + 1}`),
    protocol,
    url,
  }
}

export function normalizeRigConfig(input: unknown, strict = false): RigConfig {
  const defaults = defaultRigConfig()
  const record = input !== null && typeof input === 'object' ? input as Record<string, unknown> : {}
  const pc = record.pc !== null && typeof record.pc === 'object' ? record.pc as Record<string, unknown> : {}
  const mac = record.mac !== null && typeof record.mac === 'object' ? record.mac as Record<string, unknown> : {}
  const roles = record.roles !== null && typeof record.roles === 'object' ? record.roles as Record<string, unknown> : {}
  const rawEndpoints = Array.isArray(record.endpoints) ? record.endpoints : []
  return {
    pc: { endpoint: safeEndpoint(pc.endpoint, defaults.pc.endpoint, strict) },
    mac: {
      endpoint: safeEndpoint(mac.endpoint, defaults.mac.endpoint, strict),
      sshTarget: safeString(mac.sshTarget, defaults.mac.sshTarget),
      sshKeyPath: safeString(mac.sshKeyPath, defaults.mac.sshKeyPath),
    },
    endpoints: rawEndpoints.map((endpoint, index) => normalizeCustomEndpoint(endpoint, index, strict)),
    roles: {
      orchestrator: normalizeRole(roles.orchestrator, defaults.roles.orchestrator, strict),
      worker: normalizeRole(roles.worker, defaults.roles.worker, strict),
      utility: normalizeRole(roles.utility, defaults.roles.utility, strict),
    },
    searxngUrl: safeEndpoint(record.searxngUrl, defaults.searxngUrl ?? 'http://192.168.1.142:8080', strict),
  }
}

export function mergeRigConfig(current: RigConfig, patch: RigConfigPatch): RigConfig {
  const next = cloneConfig(current)
  if (patch.pc) next.pc = { ...next.pc, ...patch.pc }
  if (patch.mac) next.mac = { ...next.mac, ...patch.mac }
  if (patch.endpoints) next.endpoints = patch.endpoints.map((endpoint) => ({ ...endpoint }))
  if (patch.searxngUrl !== undefined) next.searxngUrl = patch.searxngUrl
  if (patch.roles) {
    for (const role of ['orchestrator', 'worker', 'utility'] as RoleName[]) {
      const binding = patch.roles[role]
      if (binding) next.roles[role] = { ...binding }
    }
  }
  return normalizeRigConfig(next, true)
}

export async function writeRigConfig(config: RigConfig, configPath = defaultRigConfigPath()): Promise<RigConfig> {
  const normalized = normalizeRigConfig(config, true)
  const directory = dirname(configPath)
  await mkdir(directory, { recursive: true })
  const temporaryPath = join(directory, `.rigs.${process.pid}.${randomUUID()}.tmp`)
  await writeFile(temporaryPath, `${JSON.stringify(normalized, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temporaryPath, configPath)
  return normalized
}

export function defaultRigConfigPath(): string {
  return process.env.GUALLERA_RIGS_CONFIG ?? DEFAULT_RIG_CONFIG_PATH
}

export async function loadRigConfig(configPath = defaultRigConfigPath()): Promise<RigConfig> {
  try {
    const contents = await readFile(configPath, 'utf8')
    return normalizeRigConfig(JSON.parse(contents) as unknown)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      const defaults = defaultRigConfig()
      try {
        await writeRigConfig(defaults, configPath)
      } catch (writeError) {
        console.warn(`Could not persist default rig config ${configPath}`, writeError)
      }
      return defaults
    }
    console.warn(`Could not read rig config ${configPath}; using defaults`, error)
    return defaultRigConfig()
  }
}

export async function updateRigConfig(
  patch: RigConfigPatch,
  configPath = defaultRigConfigPath(),
  current?: RigConfig,
): Promise<RigConfig> {
  const base = current ?? await loadRigConfig(configPath)
  return writeRigConfig(mergeRigConfig(base, patch), configPath)
}

export function resolveRoleBinding(
  config: RigConfig,
  role: RoleName,
  rigs: Array<{ rigId: string; state: string; decodeTps: number }>,
): RoleBinding {
  const binding = config.roles[role]
  if (binding.rigId !== 'auto') return { ...binding }
  const running = rigs.filter((rig) => rig.state === 'running')
  const selected = [...running].sort((a, b) => b.decodeTps - a.decodeTps)[0] ?? rigs[0]
  return { ...binding, rigId: selected?.rigId ?? DEFAULT_BASALT_ID }
}
