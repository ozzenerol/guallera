import { execFile } from 'node:child_process'

export interface ProcessResult {
  stdout: string
  stderr: string
  code: number | null
  signal: NodeJS.Signals | null
  error: Error | null
  timedOut: boolean
}

export interface ProcessOptions {
  timeoutMs?: number
  cwd?: string
  env?: NodeJS.ProcessEnv
  input?: string
  maxBuffer?: number
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: unknown }).cause
    if (cause instanceof Error && cause.message && !error.message.includes(cause.message)) {
      return `${error.message}: ${cause.message}`
    }
    if (typeof cause === 'string' && cause && !error.message.includes(cause)) {
      return `${error.message}: ${cause}`
    }
    return error.message
  }
  if (typeof error === 'string') return error
  return 'Unknown error'
}

export function runProcess(
  command: string,
  args: string[] = [],
  options: ProcessOptions = {},
): Promise<ProcessResult> {
  const timeoutMs = options.timeoutMs ?? 10_000
  return new Promise((resolve) => {
    let timedOut = false
    let settled = false
    const child = execFile(
      command,
      args,
      {
        cwd: options.cwd,
        env: options.env,
        timeout: timeoutMs,
        killSignal: 'SIGTERM',
        maxBuffer: options.maxBuffer ?? 4 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        const code = typeof error?.code === 'number' ? error.code : null
        resolve({
          stdout: stdout.toString(),
          stderr: stderr.toString(),
          code,
          signal: error && typeof error.code === 'string' ? error.code as NodeJS.Signals : null,
          error: error ?? null,
          timedOut,
        })
      },
    )
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, timeoutMs)
    if (options.input != null) {
      child.stdin?.end(options.input)
    } else {
      child.stdin?.end()
    }
  })
}

export async function fetchWithTimeout(
  fetcher: FetchLike,
  url: string,
  timeoutMs: number,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('Request timed out'))
    }, timeoutMs)
  })
  try {
    return await Promise.race([
      fetcher(url, { ...init, signal: controller.signal }),
      timeout,
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function fetchJson(
  fetcher: FetchLike,
  url: string,
  timeoutMs: number,
): Promise<unknown> {
  const response = await fetchWithTimeout(fetcher, url, timeoutMs)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json() as Promise<unknown>
}

export async function fetchText(
  fetcher: FetchLike,
  url: string,
  timeoutMs: number,
): Promise<string> {
  const response = await fetchWithTimeout(fetcher, url, timeoutMs)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.text()
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

export function booleanValue(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1' || value === 'true' || value === 'yes') return true
  if (value === 0 || value === '0' || value === 'false' || value === 'no') return false
  return null
}

export function normalizeHttpUrl(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new Error('Endpoint URL is empty')
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  const url = new URL(withProtocol)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Endpoint must use HTTP or HTTPS')
  }
  return url.toString().replace(/\/$/, '')
}

export function isUnreachableError(error: unknown): boolean {
  const message = errorMessage(error).toLowerCase()
  return /timeout|timed out|abort|econnrefused|econnreset|enotfound|ehostunreach|enetunreach|no route|network is unreachable|failed to fetch/.test(message)
}

export function prometheusValue(text: string, metric: string): number | null {
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const parts = line.trim().split(/\s+/)
    const name = parts[0] ?? ''
    if (name !== metric && !name.startsWith(`${metric}{`)) continue
    const value = numberValue(parts[1])
    if (value != null) return value
  }
  return null
}

export function prometheusState(text: string, metric: string, states: string[]): string | null {
  for (const state of states) {
    const value = prometheusValue(text, `${metric}{state="${state}"}`)
    if (value != null && value >= 0.5) return state
  }
  return null
}

export function requireProcessSuccess(result: ProcessResult, label: string): ProcessResult {
  if (result.error || result.code !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || result.error?.message || `${label} failed`
    throw new Error(`${label}: ${detail}`)
  }
  return result
}
