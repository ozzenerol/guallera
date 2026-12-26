import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'
import type { ToolContext, ToolProcessInfo, ToolResult } from './types'
import {
  MAX_COMMAND_STREAM_BYTES,
  optionalBoolean,
  optionalInteger,
  optionalString,
  requiredString,
  resolveWorkspacePath,
  successResult,
  throwIfAborted,
  truncateUtf8,
  truncateUtf8Buffer,
} from './utils'

export interface CollectedProcess {
  stdout: string
  stderr: string
  exitCode: number | null
  signal: string | null
  timedOut: boolean
  aborted: boolean
  truncated: boolean
}

export interface CollectProcessOptions {
  cwd: string
  signal: AbortSignal
  timeout?: number
  maxOutputBytes?: number
  shell?: boolean | string
  env?: NodeJS.ProcessEnv
}

interface OutputCollector {
  parts: Buffer[]
  length: number
  truncated: boolean
}

/** Run a non-shell process while retaining only bounded stdout and stderr. */
export async function collectProcess(
  command: string,
  args: readonly string[],
  options: CollectProcessOptions,
): Promise<CollectedProcess> {
  throwIfAborted(options.signal)
  return new Promise<CollectedProcess>((resolvePromise, rejectPromise) => {
    let child: ChildProcess
    try {
      child = spawn(command, [...args], {
        cwd: options.cwd,
        env: options.env ?? process.env,
        shell: options.shell ?? false,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      rejectPromise(error)
      return
    }

    const maximumBytes = options.maxOutputBytes ?? MAX_COMMAND_STREAM_BYTES
    const stdout: OutputCollector = { parts: [], length: 0, truncated: false }
    const stderr: OutputCollector = { parts: [], length: 0, truncated: false }
    let timedOut = false
    let aborted = false
    let settled = false
    let timeout: NodeJS.Timeout | undefined

    const cleanup = (): void => {
      if (timeout) {
        clearTimeout(timeout)
      }
      options.signal.removeEventListener('abort', onAbort)
    }
    const onAbort = (): void => {
      aborted = true
      terminateChild(child)
    }
    const append = (collector: OutputCollector, value: Buffer): void => {
      if (collector.length >= maximumBytes) {
        collector.truncated = true
        return
      }
      const part = value.subarray(0, maximumBytes - collector.length)
      collector.parts.push(part)
      collector.length += part.length
      if (part.length < value.length) {
        collector.truncated = true
      }
    }

    child.stdout?.on('data', (value: Buffer | string) => {
      append(stdout, Buffer.isBuffer(value) ? value : Buffer.from(value))
    })
    child.stderr?.on('data', (value: Buffer | string) => {
      append(stderr, Buffer.isBuffer(value) ? value : Buffer.from(value))
    })
    child.on('error', (error) => {
      if (!settled) {
        settled = true
        cleanup()
        rejectPromise(error)
      }
    })
    child.on('close', (exitCode, signal) => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      const stdoutBuffer = truncateUtf8Buffer(Buffer.concat(stdout.parts, stdout.length), maximumBytes)
      const stderrBuffer = truncateUtf8Buffer(Buffer.concat(stderr.parts, stderr.length), maximumBytes)
      resolvePromise({
        stdout: stdoutBuffer.toString('utf8'),
        stderr: stderrBuffer.toString('utf8'),
        exitCode,
        signal,
        timedOut,
        aborted,
        truncated: stdout.truncated || stderr.truncated,
      })
    })

    options.signal.addEventListener('abort', onAbort, { once: true })
    if (options.signal.aborted) {
      onAbort()
    }
    const timeoutMs = options.timeout ?? 10_000
    if (timeoutMs > 0) {
      timeout = setTimeout(() => {
        timedOut = true
        terminateChild(child)
      }, timeoutMs)
      timeout.unref()
    }
  })
}

export function terminateChild(
  child: ChildProcess,
  signal: NodeJS.Signals = 'SIGTERM',
  processGroup = false,
): void {
  if (!processGroup && (child.exitCode !== null || child.signalCode !== null)) {
    return
  }
  if (processGroup && !child.pid) {
    return
  }
  const kill = (terminationSignal: NodeJS.Signals): void => {
    if (processGroup && child.pid && process.platform !== 'win32') {
      try {
        process.kill(-child.pid, terminationSignal)
        return
      } catch {
        // Fall back to the direct child if the group has already disappeared.
      }
    }
    try {
      child.kill(terminationSignal)
    } catch {
      // The process exited between the check and the kill call.
    }
  }
  kill(signal)
  const force = setTimeout(() => {
    if (processGroup || (child.exitCode === null && child.signalCode === null)) {
      kill('SIGKILL')
    }
  }, 1_000)
  force.unref()
}

export interface RegisteredProcess {
  child: ChildProcess
  info: ToolProcessInfo
  processGroup?: boolean
}

/** Active foreground and background processes owned by a ToolRegistry. */
export class ProcessRegistry {
  private readonly records = new Map<string, RegisteredProcess>()

  register(record: RegisteredProcess): void {
    this.records.set(record.info.id, record)
  }

  unregister(id: string): void {
    this.records.delete(id)
  }

  get(id: string): ToolProcessInfo | null {
    const record = this.records.get(id)
    return record ? cloneProcessInfo(record.info) : null
  }

  list(): ToolProcessInfo[] {
    return [...this.records.values()].map((record) => cloneProcessInfo(record.info))
  }

  kill(id: string, signal: NodeJS.Signals = 'SIGTERM'): boolean {
    const record = this.records.get(id)
    if (!record) {
      return false
    }
    terminateChild(record.child, signal, record.processGroup)
    return true
  }

  killAll(signal: NodeJS.Signals = 'SIGTERM'): number {
    let count = 0
    for (const record of this.records.values()) {
      terminateChild(record.child, signal, record.processGroup)
      count += 1
    }
    return count
  }
}

export interface RunCommandData {
  process: ToolProcessInfo
  background: boolean
  exitCode: number | null
  signal: string | null
  timedOut: boolean
  aborted: boolean
  stdout: string
  stderr: string
  truncated: boolean
}

interface CommandCompletion {
  info: ToolProcessInfo
  exitCode: number | null
  signal: string | null
  timedOut: boolean
  aborted: boolean
  stdout: string
  stderr: string
  truncated: boolean
  error?: string
}

export async function runCommandTool(
  args: Record<string, unknown>,
  context: ToolContext,
  processes: ProcessRegistry,
): Promise<ToolResult<RunCommandData>> {
  const command = requiredString(args, 'command')
  if (command.trim().length === 0) {
    throw new Error('command must not be empty')
  }
  const cwdInput = optionalString(args, 'cwd')
  const cwd = resolveWorkspacePath(context, cwdInput ?? '.', { mustExist: true })
  if (!(await stat(cwd)).isDirectory()) {
    throw new Error(`Command working directory is not a directory: ${cwdInput ?? '.'}`)
  }
  if (args.timeout_ms !== undefined && args.timeout !== undefined) {
    throw new Error('Use either timeout_ms or timeout, not both')
  }
  const timeout = args.timeout_ms !== undefined
    ? optionalInteger(args, 'timeout_ms', 120_000, 0, 3_600_000)
    : optionalInteger(args, 'timeout', 120_000, 0, 3_600_000)
  const background = optionalBoolean(args, 'background', false)
  throwIfAborted(context.signal)

  const id = randomUUID()
  const child = spawn(command, {
    cwd,
    env: process.env,
    shell: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const info: ToolProcessInfo = {
    id,
    pid: child.pid ?? null,
    command,
    cwd,
    background,
    status: 'running',
    startedAt: new Date().toISOString(),
    exitCode: null,
    signal: null,
    timedOut: false,
    aborted: false,
  }
  processes.register({ child, info, processGroup: process.platform !== 'win32' })

  const stdoutDecoder = new StringDecoder('utf8')
  const stderrDecoder = new StringDecoder('utf8')
  const HEAD_KEEP_BYTES = 2048
  const TAIL_KEEP_BYTES = Math.max(4096, MAX_COMMAND_STREAM_BYTES - HEAD_KEEP_BYTES - 128)
  interface HeadTailCollector {
    head: Buffer[]
    headLen: number
    tail: Buffer[]
    tailLen: number
    truncated: boolean
  }
  const stdout: HeadTailCollector = { head: [], headLen: 0, tail: [], tailLen: 0, truncated: false }
  const stderr: HeadTailCollector = { head: [], headLen: 0, tail: [], tailLen: 0, truncated: false }
  let timedOut = false
  let aborted = false
  let settled = false
  let spawnError: Error | null = null
  let timeoutHandle: NodeJS.Timeout | undefined
  let resolveCompletion: (completion: CommandCompletion) => void = () => undefined
  const completion = new Promise<CommandCompletion>((resolvePromise) => {
    resolveCompletion = resolvePromise
  })

  const append = (collector: HeadTailCollector, value: Buffer): void => {
    if (!collector.truncated && collector.headLen + value.length <= MAX_COMMAND_STREAM_BYTES) {
      collector.head.push(value)
      collector.headLen += value.length
      return
    }
    if (!collector.truncated) {
      // Spill into head + rolling tail so compiler/test errors at the end are always preserved.
      const combined = Buffer.concat([...collector.head, value])
      collector.head = [combined.subarray(0, HEAD_KEEP_BYTES)]
      collector.headLen = collector.head[0]!.length
      const tailSlice = combined.subarray(Math.max(HEAD_KEEP_BYTES, combined.length - TAIL_KEEP_BYTES))
      collector.tail = [Buffer.from(tailSlice)]
      collector.tailLen = tailSlice.length
      collector.truncated = true
      return
    }
    collector.tail.push(value)
    collector.tailLen += value.length
    if (collector.tailLen > TAIL_KEEP_BYTES * 2) {
      const merged = Buffer.concat(collector.tail, collector.tailLen)
      const trimmed = Buffer.from(merged.subarray(merged.length - TAIL_KEEP_BYTES))
      collector.tail = [trimmed]
      collector.tailLen = trimmed.length
    }
  }
  const finalizeCollector = (collector: HeadTailCollector): string => {
    if (!collector.truncated) {
      return truncateUtf8Buffer(Buffer.concat(collector.head, collector.headLen), MAX_COMMAND_STREAM_BYTES).toString('utf8')
    }
    const headStr = truncateUtf8Buffer(Buffer.concat(collector.head, collector.headLen), HEAD_KEEP_BYTES).toString('utf8')
    const mergedTail = Buffer.concat(collector.tail, collector.tailLen)
    const tailSlice = mergedTail.length > TAIL_KEEP_BYTES
      ? mergedTail.subarray(mergedTail.length - TAIL_KEEP_BYTES)
      : mergedTail
    return `${headStr}\n\n[... middle output omitted; showing tail ...]\n\n${tailSlice.toString('utf8')}`
  }
  const emit = (
    stream: 'stdout' | 'stderr',
    value: string,
    collector: HeadTailCollector,
  ): void => {
    if (!value) {
      return
    }
    const bounded = truncateUtf8(value, MAX_COMMAND_STREAM_BYTES)
    if (bounded !== value) {
      collector.truncated = true
    }
    notifyProcessCallback(context.onOutput, { processId: id, stream, data: bounded })
  }
  const onData = (stream: 'stdout' | 'stderr', decoder: StringDecoder, collector: HeadTailCollector) => (
    value: Buffer | string,
  ): void => {
    const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value)
    append(collector, buffer)
    emit(stream, decoder.write(buffer), collector)
  }
  child.stdout?.on('data', onData('stdout', stdoutDecoder, stdout))
  child.stderr?.on('data', onData('stderr', stderrDecoder, stderr))
  child.on('spawn', () => {
    info.pid = child.pid ?? info.pid
  })
  child.on('error', (error) => {
    spawnError = error
  })

  const onAbort = (): void => {
    aborted = true
    terminateChild(child, 'SIGTERM', true)
  }
  context.signal.addEventListener('abort', onAbort, { once: true })
  if (context.signal.aborted) {
    onAbort()
  }
  if (!background && timeout > 0) {
    timeoutHandle = setTimeout(() => {
      timedOut = true
      terminateChild(child, 'SIGTERM', true)
    }, timeout)
    timeoutHandle.unref()
  }

  child.on('close', (exitCode, signal) => {
    if (settled) {
      return
    }
    settled = true
    if (timeoutHandle) {
      clearTimeout(timeoutHandle)
    }
    context.signal.removeEventListener('abort', onAbort)
    emit('stdout', stdoutDecoder.end(), stdout)
    emit('stderr', stderrDecoder.end(), stderr)
    info.status = 'exited'
    info.exitCode = exitCode
    info.signal = signal
    info.timedOut = timedOut
    info.aborted = aborted
    processes.unregister(id)
    notifyProcessCallback(context.onProcessExited, cloneProcessInfo(info))
    resolveCompletion({
      info: cloneProcessInfo(info),
      exitCode,
      signal,
      timedOut,
      aborted,
      stdout: finalizeCollector(stdout),
      stderr: finalizeCollector(stderr),
      truncated: stdout.truncated || stderr.truncated,
      ...(spawnError ? { error: spawnError.message } : {}),
    })
  })

  notifyProcessCallback(context.onProcessRegistered, cloneProcessInfo(info))

  if (background) {
    void completion.catch(() => undefined)
    const data: RunCommandData = {
      process: cloneProcessInfo(info),
      background: true,
      exitCode: null,
      signal: null,
      timedOut: false,
      aborted: false,
      stdout: '',
      stderr: '',
      truncated: false,
    }
    return successResult(`Started process ${id}: ${command}`, data)
  }

  const finished = await completion
  const data: RunCommandData = {
    process: finished.info,
    background: false,
    exitCode: finished.exitCode,
    signal: finished.signal,
    timedOut: finished.timedOut,
    aborted: finished.aborted,
    stdout: finished.stdout,
    stderr: finished.stderr,
    truncated: finished.truncated,
  }
  const error = finished.error ??
    (finished.aborted
      ? 'Command aborted'
      : finished.timedOut
        ? `Command timed out after ${timeout} ms`
        : finished.exitCode === 0
          ? undefined
          : `Command exited with code ${finished.exitCode ?? 'unknown'}`)
  const output = [finished.stdout, finished.stderr].filter((value) => value.length > 0).join('\n')
  const content = output || error || `Process exited with code ${finished.exitCode ?? 'unknown'}`
  return {
    content,
    success: !error,
    data,
    ...(error ? { error } : {}),
    ...(finished.truncated ? { truncated: true } : {}),
  }
}

function notifyProcessCallback<T>(
  callback: ((value: T) => void | Promise<void>) | undefined,
  value: T,
): void {
  if (!callback) {
    return
  }
  try {
    void Promise.resolve(callback(value)).catch(() => undefined)
  } catch {
    // Observers cannot change the process result or interrupt stream delivery.
  }
}

function cloneProcessInfo(info: ToolProcessInfo): ToolProcessInfo {
  return { ...info }
}
