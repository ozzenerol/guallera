import { randomUUID } from 'node:crypto'
import {
  mkdir,
  open,
  readFile,
  rename,
  rm,
  type FileHandle,
} from 'node:fs/promises'
import { realpathSync as realpathSyncFs, statSync as statSyncFs } from 'node:fs'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { ToolContext, ToolResult } from './types'

export const MAX_READ_LINES = 800
export const MAX_READ_BYTES = 48 * 1024
export const MAX_GLOB_RESULTS = 500
export const MAX_GREP_RESULTS = 500
export const MAX_GREP_LINE_BYTES = 4 * 1024
export const MAX_COMMAND_STREAM_BYTES = 32 * 1024
export const MAX_GIT_OUTPUT_BYTES = 64 * 1024

export const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules'])

export interface ResolveWorkspacePathOptions {
  mustExist?: boolean
}

function workspaceRootInput(context: ToolContext): string {
  const root = context.workspaceRoot ?? context.workspace?.rootPath
  if (!root) {
    throw new Error('A workspace root is required')
  }
  return root
}

export function workspaceRoot(context: ToolContext): string {
  const rootInput = workspaceRootInput(context)
  const root = realpathSyncFs(resolve(rootInput))
  if (!statSyncFs(root).isDirectory()) {
    throw new Error(`Workspace root is not a directory: ${rootInput}`)
  }
  return root
}

export function isPathInside(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate)
  return (
    pathFromRoot === '' ||
    (pathFromRoot !== '..' &&
      !pathFromRoot.startsWith(`..${sep}`) &&
      !isAbsolute(pathFromRoot))
  )
}

/**
 * Resolve a workspace path and canonicalize existing symlinks. For a new file,
 * the nearest existing ancestor is canonicalized so a symlinked directory
 * cannot redirect a write outside the workspace.
 */
export function resolveWorkspacePath(
  rootOrContext: string | ToolContext,
  inputPath: string,
  options: ResolveWorkspacePathOptions = {},
): string {
  if (typeof inputPath !== 'string' || inputPath.length === 0) {
    throw new Error('A non-empty path is required')
  }
  if (inputPath.includes('\0')) {
    throw new Error('Path contains a NUL character')
  }

  const rootInput = typeof rootOrContext === 'string' ? rootOrContext : workspaceRootInput(rootOrContext)
  const rootInputAbsolute = resolve(rootInput)
  const root = realpathSyncFs(rootInputAbsolute)
  if (!statSyncFs(root).isDirectory()) {
    throw new Error(`Workspace root is not a directory: ${rootInput}`)
  }

  let candidate = isAbsolute(inputPath) ? resolve(inputPath) : resolve(root, inputPath)
  if (
    isAbsolute(inputPath) &&
    !isPathInside(root, candidate) &&
    isPathInside(rootInputAbsolute, candidate)
  ) {
    candidate = resolve(root, relative(rootInputAbsolute, candidate))
  }
  if (!isPathInside(root, candidate)) {
    throw new Error(`Path escapes the workspace root: ${inputPath}`)
  }

  let existing = candidate
  const missing: string[] = []
  let canonical: string
  for (;;) {
    try {
      const real = realpathSyncFs(existing)
      if (!isPathInside(root, real)) {
        throw new Error(`Path escapes the workspace root through a symlink: ${inputPath}`)
      }
      canonical = missing.length === 0 ? real : resolve(real, ...missing)
      break
    } catch (error) {
      if (!isMissingPathError(error)) {
        throw error
      }
      const parent = dirname(existing)
      if (parent === existing) {
        throw error
      }
      missing.unshift(basename(existing))
      existing = parent
    }
  }

  if (!isPathInside(root, canonical)) {
    throw new Error(`Path escapes the workspace root: ${inputPath}`)
  }
  if (options.mustExist) {
    statSyncFs(canonical)
  }
  return canonical
}

export function workspaceRelativePath(root: string, absolutePath: string): string {
  const pathFromRoot = relative(root, absolutePath)
  return pathFromRoot === '' ? '.' : pathFromRoot.split(sep).join('/')
}

export function hasIgnoredPathSegment(path: string): boolean {
  return path.split(/[\\/]/).some((segment) => IGNORED_DIRECTORIES.has(segment))
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('Operation aborted')
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function requiredString(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  if (typeof value !== 'string') {
    throw new Error(`${key} must be a string`)
  }
  return value
}

export function optionalString(
  args: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = args[key]
  if (value === undefined) {
    return undefined
  }
  if (typeof value !== 'string') {
    throw new Error(`${key} must be a string`)
  }
  return value
}

export function optionalBoolean(
  args: Record<string, unknown>,
  key: string,
  fallback: boolean,
): boolean {
  const value = args[key]
  if (value === undefined) {
    return fallback
  }
  if (typeof value !== 'boolean') {
    throw new Error(`${key} must be a boolean`)
  }
  return value
}

export function optionalInteger(
  args: Record<string, unknown>,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const value = args[key]
  if (value === undefined) {
    return fallback
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`${key} must be an integer`)
  }
  if (value < minimum || value > maximum) {
    throw new Error(`${key} must be between ${minimum} and ${maximum}`)
  }
  return value
}

export function optionalArray(
  args: Record<string, unknown>,
  key: string,
  fallback: unknown[],
  maximumLength: number,
): unknown[] {
  const value = args[key]
  if (value === undefined) {
    return fallback
  }
  if (!Array.isArray(value)) {
    throw new Error(`${key} must be an array`)
  }
  if (value.length > maximumLength) {
    throw new Error(`${key} must contain at most ${maximumLength} items`)
  }
  return value
}

/** Truncate a buffer without splitting a UTF-8 code point. */
export function truncateUtf8Buffer(buffer: Buffer, maximumBytes: number): Buffer {
  if (maximumBytes <= 0) {
    return Buffer.alloc(0)
  }
  if (buffer.length <= maximumBytes) {
    return buffer
  }

  let end = 0
  while (end < maximumBytes) {
    const first = buffer[end]
    if (first === undefined) {
      break
    }
    let length = 1
    if ((first & 0x80) === 0) {
      length = 1
    } else if ((first & 0xe0) === 0xc0) {
      length = 2
    } else if ((first & 0xf0) === 0xe0) {
      length = 3
    } else if ((first & 0xf8) === 0xf0) {
      length = 4
    }
    if (end + length > maximumBytes || end + length > buffer.length) {
      break
    }
    for (let index = 1; index < length; index += 1) {
      const continuation = buffer[end + index]
      if (continuation === undefined || (continuation & 0xc0) !== 0x80) {
        length = 1
        break
      }
    }
    end += length
  }
  return buffer.subarray(0, end)
}

export function truncateUtf8(value: string, maximumBytes: number): string {
  return truncateUtf8Buffer(Buffer.from(value, 'utf8'), maximumBytes).toString('utf8')
}

export function truncateText(value: string, maximumBytes: number): {
  text: string
  truncated: boolean
} {
  const buffer = Buffer.from(value, 'utf8')
  if (buffer.length <= maximumBytes) {
    return { text: value, truncated: false }
  }
  return { text: truncateUtf8Buffer(buffer, maximumBytes).toString('utf8'), truncated: true }
}

export function successResult<T>(
  content: string,
  data: T,
  truncated = false,
): ToolResult<T> {
  return truncated
    ? { content, success: true, data, truncated: true }
    : { content, success: true, data }
}

export function failureResult<T = never>(error: unknown): ToolResult<T> {
  const message = errorMessage(error)
  return { content: message, success: false, error: message }
}

export function isMissingPathError(error: unknown): boolean {
  if (!isRecord(error)) {
    return false
  }
  return error.code === 'ENOENT' || error.code === 'ENOTDIR'
}

export interface AtomicWriteOptions {
  /** Compare the current UTF-8 content immediately before renaming. */
  expectedContent?: string
}

/** Write and sync a sibling temporary file, then atomically rename it. */
export async function atomicWriteFile(
  filePath: string,
  content: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const parent = dirname(filePath)
  await mkdir(parent, { recursive: true })
  const temporaryPath = joinTemporaryPath(filePath)
  let handle: FileHandle | undefined
  try {
    if (options.expectedContent !== undefined) {
      let current: string | null
      try {
        current = await readFile(filePath, 'utf8')
      } catch (error) {
        if (!isMissingPathError(error)) {
          throw error
        }
        current = null
      }
      if (current !== options.expectedContent) {
        throw new Error(`File changed while it was being edited: ${filePath}`)
      }
    }

    handle = await open(temporaryPath, 'wx', 0o666)
    await handle.writeFile(content, 'utf8')
    await handle.sync()
    await handle.close()
    handle = undefined
    await rename(temporaryPath, filePath)
  } finally {
    if (handle) {
      await handle.close().catch(() => undefined)
    }
    await rm(temporaryPath, { force: true }).catch(() => undefined)
  }
}

function joinTemporaryPath(filePath: string): string {
  return resolve(
    dirname(filePath),
    `.${basename(filePath)}.${process.pid}.${randomUUID()}.tmp`,
  )
}
