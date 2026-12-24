import { spawn, type ChildProcess } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import type { ToolContext, ToolResult } from './types'
import { terminateChild } from './process'
import {
  MAX_GREP_LINE_BYTES,
  MAX_GREP_RESULTS,
  MAX_GLOB_RESULTS,
  hasIgnoredPathSegment,
  isPathInside,
  isRecord,
  optionalBoolean,
  optionalInteger,
  optionalString,
  requiredString,
  resolveWorkspacePath,
  successResult,
  throwIfAborted,
  truncateUtf8,
  workspaceRelativePath,
  workspaceRoot,
  IGNORED_DIRECTORIES,
} from './utils'

export interface GlobData {
  base: string
  matches: string[]
  totalMatches: number
  truncated: boolean
}

export interface GrepMatch {
  path: string
  line: number
  column: number
  text: string
}

export interface GrepData {
  base: string
  matches: GrepMatch[]
  totalMatches: number | null
  truncated: boolean
  search: 'rg' | 'javascript'
}

interface WalkedFile {
  absolutePath: string
  relativePath: string
}

export async function globTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult<GlobData>> {
  const pattern = requiredString(args, 'pattern')
  const cwd = optionalString(args, 'cwd')
  const path = optionalString(args, 'path')
  if (cwd !== undefined && path !== undefined && cwd !== path) {
    throw new Error('Use either cwd or path, not both')
  }
  const baseInput = cwd ?? path ?? '.'
  if (args.max_results !== undefined && args.maxResults !== undefined) {
    throw new Error('Use either max_results or maxResults, not both')
  }
  const maximum = args.max_results !== undefined
    ? optionalInteger(args, 'max_results', 200, 1, MAX_GLOB_RESULTS)
    : optionalInteger(args, 'maxResults', 200, 1, MAX_GLOB_RESULTS)
  const base = resolveWorkspacePath(context, baseInput, { mustExist: true })
  if (!(await stat(base)).isDirectory()) {
    throw new Error(`Glob path is not a directory: ${baseInput}`)
  }
  const root = workspaceRoot(context)
  const baseRelative = workspaceRelativePath(root, base)
  if (hasIgnoredPathSegment(baseRelative)) {
    return successResult('No matches', { base: baseRelative, matches: [], totalMatches: 0, truncated: false })
  }
  const normalizedPattern = normalizePattern(pattern)
  const matcher = globToRegExp(normalizedPattern)
  const matches: string[] = []
  let totalMatches = 0

  const insert = (value: string): void => {
    totalMatches += 1
    let index = 0
    while (index < matches.length && matches[index]! < value) {
      index += 1
    }
    if (matches.length < maximum) {
      matches.splice(index, 0, value)
    } else if (index < maximum) {
      matches.splice(index, 0, value)
      matches.pop()
    }
  }

  await walkFiles(base, root, context.signal, async (file) => {
    if (matcher.test(file.relativePath)) {
      insert(joinWorkspacePath(baseRelative, file.relativePath))
    }
    return true
  })
  const truncated = totalMatches > maximum
  const data: GlobData = { base: baseRelative, matches, totalMatches, truncated }
  return successResult(matches.length > 0 ? matches.join('\n') : 'No matches', data, truncated)
}

export async function grepTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult<GrepData>> {
  const pattern = requiredString(args, 'pattern')
  const baseInput = optionalString(args, 'path') ?? '.'
  const includeGlob = optionalString(args, 'glob')
  if (args.max_results !== undefined && args.maxResults !== undefined) {
    throw new Error('Use either max_results or maxResults, not both')
  }
  const maximum = args.max_results !== undefined
    ? optionalInteger(args, 'max_results', 200, 1, MAX_GREP_RESULTS)
    : optionalInteger(args, 'maxResults', 200, 1, MAX_GREP_RESULTS)
  const caseSensitive = optionalBoolean(args, 'caseSensitive', true)
  const fixedStrings = optionalBoolean(args, 'fixedStrings', false)
  const base = resolveWorkspacePath(context, baseInput, { mustExist: true })
  const baseStat = await stat(base)
  if (!baseStat.isFile() && !baseStat.isDirectory()) {
    throw new Error(`Grep path is not a file or directory: ${baseInput}`)
  }
  const root = workspaceRoot(context)
  const baseRelative = workspaceRelativePath(root, base)
  if (hasIgnoredPathSegment(baseRelative)) {
    return successResult('No matches', {
      base: baseRelative,
      matches: [],
      totalMatches: 0,
      truncated: false,
      search: 'javascript',
    })
  }
  if (includeGlob !== undefined) {
    normalizePattern(includeGlob)
  }

  const ripgrep = await runRipgrep({
    base,
    baseIsFile: baseStat.isFile(),
    baseRelative,
    pattern,
    includeGlob,
    caseSensitive,
    fixedStrings,
    maximum,
    signal: context.signal,
  })
  if (ripgrep) {
    const data: GrepData = {
      base: baseRelative,
      matches: ripgrep.matches,
      totalMatches: ripgrep.truncated ? null : ripgrep.totalMatches,
      truncated: ripgrep.truncated,
      search: 'rg',
    }
    return successResult(formatGrepMatches(ripgrep.matches), data, ripgrep.truncated)
  }

  const javascript = await grepWithJavaScript({
    base,
    baseIsFile: baseStat.isFile(),
    baseRelative,
    root,
    pattern,
    includeGlob,
    caseSensitive,
    fixedStrings,
    maximum,
    signal: context.signal,
  })
  const data: GrepData = {
    base: baseRelative,
    matches: javascript.matches,
    totalMatches: javascript.truncated ? null : javascript.totalMatches,
    truncated: javascript.truncated,
    search: 'javascript',
  }
  return successResult(formatGrepMatches(javascript.matches), data, javascript.truncated)
}

export function globToRegExp(pattern: string): RegExp {
  let source = '^'
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index]
    if (character === '*') {
      if (pattern[index + 1] === '*') {
        if (pattern[index + 2] === '/') {
          source += '(?:.*/)?'
          index += 2
        } else {
          source += '.*'
          index += 1
        }
      } else {
        source += '[^/]*'
      }
      continue
    }
    if (character === '?') {
      source += '[^/]'
      continue
    }
    if (character === '[') {
      const end = pattern.indexOf(']', index + 1)
      if (end >= 0) {
        let contents = pattern.slice(index + 1, end)
        if (contents.startsWith('!')) {
          contents = `^${contents.slice(1)}`
        }
        source += `[${contents.replace(/\\/g, '\\\\')}]`
        index = end
        continue
      }
    }
    source += escapeRegExp(character ?? '')
  }
  return new RegExp(`${source}$`)
}

function normalizePattern(pattern: string): string {
  if (!pattern || pattern.includes('\0') || isAbsolute(pattern)) {
    throw new Error('Glob pattern must be a non-empty workspace-relative pattern')
  }
  const normalized = pattern.replace(/\\/g, '/')
  if (normalized.split('/').includes('..')) {
    throw new Error('Glob pattern cannot contain .. path segments')
  }
  return normalized
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function joinWorkspacePath(base: string, path: string): string {
  const clean = path.replace(/\\/g, '/').replace(/^\.\//, '')
  if (base === '.') {
    return clean
  }
  if (!clean || clean === '.') {
    return base
  }
  return `${base}/${clean}`
}

async function walkFiles(
  base: string,
  root: string,
  signal: AbortSignal,
  onFile: (file: WalkedFile) => boolean | Promise<boolean>,
  walkBase = base,
): Promise<boolean> {
  throwIfAborted(signal)
  let entries
  try {
    entries = await readdir(base, { withFileTypes: true })
  } catch (error) {
    if (isRecord(error) && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      return true
    }
    throw error
  }
  entries.sort((left, right) => left.name.localeCompare(right.name))
  for (const entry of entries) {
    throwIfAborted(signal)
    if (IGNORED_DIRECTORIES.has(entry.name)) {
      continue
    }
    const absolutePath = join(base, entry.name)
    if (entry.isDirectory()) {
      const keepGoing = await walkFiles(absolutePath, root, signal, onFile, walkBase)
      if (!keepGoing) {
        return false
      }
      continue
    }
    if (entry.isFile()) {
      const keepGoing = await onFile({
        absolutePath,
        relativePath: relative(walkBase, absolutePath).split(/[\\/]/).join('/'),
      })
      if (!keepGoing) {
        return false
      }
      continue
    }
    if (entry.isSymbolicLink()) {
      try {
        const fileStat = await stat(absolutePath)
        if (!fileStat.isFile()) {
          continue
        }
        const real = await realpath(absolutePath)
        if (!isPathInside(root, real)) {
          continue
        }
        const keepGoing = await onFile({
          absolutePath,
          relativePath: relative(walkBase, absolutePath).split(/[\\/]/).join('/'),
        })
        if (!keepGoing) {
          return false
        }
      } catch {
        // Broken links and links removed during a scan are not matches.
      }
    }
  }
  return true
}

interface RipgrepOptions {
  base: string
  baseIsFile: boolean
  baseRelative: string
  pattern: string
  includeGlob?: string
  caseSensitive: boolean
  fixedStrings: boolean
  maximum: number
  signal: AbortSignal
}

interface RipgrepOutcome {
  matches: GrepMatch[]
  totalMatches: number
  truncated: boolean
}

async function runRipgrep(options: RipgrepOptions): Promise<RipgrepOutcome | null> {
  throwIfAborted(options.signal)
  const cwd = options.baseIsFile ? dirname(options.base) : options.base
  const args = [
    '--json',
    '--no-heading',
    '--color',
    'never',
    '--no-ignore',
    '--hidden',
    '--glob',
    '!**/.git/**',
    '--glob',
    '!**/node_modules/**',
  ]
  if (options.includeGlob !== undefined) {
    args.push('--glob', options.includeGlob)
  }
  if (!options.caseSensitive) {
    args.push('--ignore-case')
  }
  if (options.fixedStrings) {
    args.push('--fixed-strings')
  }
  args.push('--', options.pattern)
  if (options.baseIsFile) {
    args.push(basename(options.base))
  }

  return new Promise<RipgrepOutcome | null>((resolvePromise, rejectPromise) => {
    let child: ChildProcess
    try {
      child = spawn('rg', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch {
      resolvePromise(null)
      return
    }
    const decoder = new StringDecoder('utf8')
    const matches: GrepMatch[] = []
    let totalMatches = 0
    let truncated = false
    let killRequested = false
    let settled = false
    let aborted = false
    let timedOut = false
    let stdoutBuffer = ''
    let stderr = ''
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
    const finish = (outcome: RipgrepOutcome | null): void => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      resolvePromise(outcome)
    }
    const fail = (error: Error): void => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      rejectPromise(error)
    }
    const parse = (line: string): void => {
      if (!line) {
        return
      }
      let message: unknown
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (!isRecord(message) || message.type !== 'match' || !isRecord(message.data)) {
        return
      }
      const data = message.data
      const rawPath = rgText(data.path)
      const rawLines = rgText(data.lines)
      const lineNumber = typeof data.line_number === 'number' ? data.line_number : 0
      const submatches = Array.isArray(data.submatches) ? data.submatches : []
      const first = submatches.length > 0 && isRecord(submatches[0]) ? submatches[0] : null
      const column = first && typeof first.start === 'number' ? first.start + 1 : 1
      const path = options.baseIsFile
        ? options.baseRelative
        : joinWorkspacePath(options.baseRelative, rawPath)
      totalMatches += 1
      if (matches.length < options.maximum) {
        matches.push({
          path,
          line: lineNumber,
          column,
          text: truncateUtf8(rawLines.replace(/[\r\n]+$/, ''), MAX_GREP_LINE_BYTES),
        })
      }
      if (totalMatches > options.maximum && !killRequested) {
        truncated = true
        killRequested = true
        terminateChild(child)
      }
    }
    const consume = (final = false): void => {
      let newline = stdoutBuffer.indexOf('\n')
      while (newline >= 0) {
        parse(stdoutBuffer.slice(0, newline))
        stdoutBuffer = stdoutBuffer.slice(newline + 1)
        newline = stdoutBuffer.indexOf('\n')
      }
      if (final && stdoutBuffer) {
        parse(stdoutBuffer)
        stdoutBuffer = ''
      }
      if (stdoutBuffer.length > 1024 * 1024) {
        truncated = true
        if (!killRequested) {
          killRequested = true
          terminateChild(child)
        }
        stdoutBuffer = ''
      }
    }

    child.stdout?.on('data', (value: Buffer | string) => {
      const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value)
      stdoutBuffer += decoder.write(buffer)
      consume()
    })
    child.stderr?.on('data', (value: Buffer | string) => {
      stderr += Buffer.isBuffer(value) ? value.toString('utf8') : value
      if (stderr.length > 16 * 1024) {
        stderr = truncateUtf8(stderr, 16 * 1024)
      }
    })
    child.on('error', () => finish(null))
    child.on('close', (code) => {
      if (settled) {
        return
      }
      stdoutBuffer += decoder.end()
      consume(true)
      if (aborted) {
        fail(new Error('Operation aborted'))
      } else if (timedOut) {
        fail(new Error('Ripgrep search timed out'))
      } else if (killRequested || code === 0 || code === 1) {
        finish({ matches, totalMatches, truncated })
      } else {
        // A missing rg binary, an unsupported option, or a regex error all
        // have a JavaScript fallback.
        void stderr
        finish(null)
      }
    })

    options.signal.addEventListener('abort', onAbort, { once: true })
    if (options.signal.aborted) {
      onAbort()
    }
    timeout = setTimeout(() => {
      timedOut = true
      terminateChild(child)
    }, 30_000)
    timeout.unref()
  })
}

function rgText(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (!isRecord(value)) {
    return ''
  }
  if (typeof value.text === 'string') {
    return value.text
  }
  if (Array.isArray(value.bytes)) {
    return Buffer.from(value.bytes.filter((byte): byte is number => typeof byte === 'number')).toString('utf8')
  }
  return ''
}

interface JavaScriptGrepOptions extends RipgrepOptions {
  root: string
}

interface JavaScriptGrepOutcome {
  matches: GrepMatch[]
  totalMatches: number
  truncated: boolean
}

async function grepWithJavaScript(
  options: JavaScriptGrepOptions,
): Promise<JavaScriptGrepOutcome> {
  const matcher = options.includeGlob === undefined ? null : globToRegExp(normalizePattern(options.includeGlob))
  let expression: RegExp | null = null
  if (!options.fixedStrings) {
    try {
      expression = new RegExp(options.pattern, options.caseSensitive ? '' : 'i')
    } catch (error) {
      throw new Error(`Invalid regular expression: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const matches: GrepMatch[] = []
  let totalMatches = 0
  const needed = options.maximum + 1

  const searchFile = async (file: WalkedFile): Promise<boolean> => {
    if (matcher && !matcher.test(file.relativePath)) {
      return true
    }
    let found
    try {
      found = await grepFile(
        file.absolutePath,
        options.pattern,
        expression,
        options.fixedStrings,
        options.caseSensitive,
        needed - totalMatches,
      )
    } catch {
      return true
    }
    if (found.binary) {
      return true
    }
    for (const match of found.matches) {
      totalMatches += 1
      if (matches.length < options.maximum) {
        matches.push({
          ...match,
          path: options.baseIsFile
            ? options.baseRelative
            : joinWorkspacePath(options.baseRelative, file.relativePath),
        })
      }
    }
    return totalMatches < needed
  }

  if (options.baseIsFile) {
    await searchFile({ absolutePath: options.base, relativePath: basename(options.base) })
  } else {
    await walkFiles(options.base, options.root, options.signal, searchFile)
  }
  const truncated = totalMatches > options.maximum
  return { matches, totalMatches, truncated }
}

interface FileGrepOutcome {
  matches: GrepMatch[]
  binary: boolean
}

async function grepFile(
  filePath: string,
  pattern: string,
  expression: RegExp | null,
  fixedStrings: boolean,
  caseSensitive: boolean,
  maximumMatches: number,
): Promise<FileGrepOutcome> {
  const decoder = new StringDecoder('utf8')
  const stream = createReadStream(filePath)
  const matches: GrepMatch[] = []
  let pending = ''
  let lineNumber = 1
  let binary = false
  let stopped = false

  const processLine = (line: string): boolean => {
    if (line.includes('\0')) {
      binary = true
      return false
    }
    let index = -1
    if (fixedStrings) {
      const haystack = caseSensitive ? line : line.toLowerCase()
      const needle = caseSensitive ? pattern : pattern.toLowerCase()
      index = haystack.indexOf(needle)
    } else if (expression) {
      index = expression.exec(line)?.index ?? -1
    }
    if (index >= 0) {
      matches.push({
        path: '',
        line: lineNumber,
        column: index + 1,
        text: truncateUtf8(line.replace(/\r$/, ''), MAX_GREP_LINE_BYTES),
      })
    }
    if (matches.length >= maximumMatches) {
      stopped = true
      return false
    }
    return true
  }

  try {
    for await (const value of stream) {
      const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value)
      if (buffer.includes(0)) {
        binary = true
      }
      pending += decoder.write(buffer)
      let newline = pending.indexOf('\n')
      while (newline >= 0) {
        const line = pending.slice(0, newline)
        pending = pending.slice(newline + 1)
        if (!processLine(line)) {
          break
        }
        lineNumber += 1
        newline = pending.indexOf('\n')
      }
      if (stopped || binary) {
        break
      }
    }
    if (!stopped && !binary) {
      pending += decoder.end()
      if (pending.length > 0) {
        processLine(pending)
      }
    }
  } finally {
    stream.destroy()
  }
  return { matches: binary ? [] : matches, binary }
}

function formatGrepMatches(matches: GrepMatch[]): string {
  if (matches.length === 0) {
    return 'No matches'
  }
  return matches.map((match) => `${match.path}:${match.line}:${match.column}:${match.text}`).join('\n')
}
