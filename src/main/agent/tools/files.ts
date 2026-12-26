import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, stat } from 'node:fs/promises'
import { dirname, extname, relative, resolve } from 'node:path'
import type { ToolContext, ToolResult } from './types'
import {
  MAX_READ_BYTES,
  MAX_READ_LINES,
  atomicWriteFile,
  optionalBoolean,
  optionalInteger,
  optionalArray,
  optionalString,
  requiredString,
  resolveWorkspacePath,
  successResult,
  throwIfAborted,
  truncateUtf8,
  truncateUtf8Buffer,
  workspaceRelativePath,
  workspaceRoot,
  isMissingPathError,
} from './utils'

export interface ToolImageMetadata {
  format: string
  mimeType: string
  byteLength: number
  width?: number
  height?: number
}

export interface ReadFileData {
  path: string
  relativePath: string
  content: string
  startLine: number
  endLine: number
  totalLines: number
  truncated: boolean
  truncationReason: 'bytes' | 'line-limit' | 'range' | null
  isBinary: boolean
  byteLength: number
  image?: ToolImageMetadata
}

export interface WriteFileData {
  path: string
  relativePath: string
  created: boolean
  overwritten: boolean
  bytesWritten: number
}

export interface EditOperation {
  oldString: string
  newString: string
}

export interface EditFileData {
  path: string
  relativePath: string
  editCount: number
  changed: boolean
}

const IMAGE_TYPES: Record<string, { format: string; mimeType: string }> = {
  '.png': { format: 'png', mimeType: 'image/png' },
  '.jpg': { format: 'jpeg', mimeType: 'image/jpeg' },
  '.jpeg': { format: 'jpeg', mimeType: 'image/jpeg' },
  '.gif': { format: 'gif', mimeType: 'image/gif' },
  '.webp': { format: 'webp', mimeType: 'image/webp' },
  '.bmp': { format: 'bmp', mimeType: 'image/bmp' },
  '.svg': { format: 'svg', mimeType: 'image/svg+xml' },
}

export async function readFileTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult<ReadFileData>> {
  const inputPath = requiredString(args, 'path')
  const hasRange = args.start_line !== undefined || args.end_line !== undefined
  const hasOffset = args.offset !== undefined || args.limit !== undefined
  if (hasRange && hasOffset) {
    throw new Error('Use start_line/end_line or offset/limit, not both')
  }
  let offset = 1
  let limit = MAX_READ_LINES
  if (hasRange) {
    offset = optionalInteger(args, 'start_line', 1, 1, Number.MAX_SAFE_INTEGER)
    const endLine = args.end_line === undefined
      ? undefined
      : optionalInteger(args, 'end_line', Number.MAX_SAFE_INTEGER, 1, Number.MAX_SAFE_INTEGER)
    if (endLine !== undefined && endLine < offset) {
      throw new Error('end_line must be greater than or equal to start_line')
    }
    limit = endLine === undefined ? MAX_READ_LINES : Math.min(MAX_READ_LINES, endLine - offset + 1)
  } else {
    offset = optionalInteger(args, 'offset', 1, 1, Number.MAX_SAFE_INTEGER)
    limit = optionalInteger(args, 'limit', MAX_READ_LINES, 1, MAX_READ_LINES)
  }
  const filePath = resolveWorkspacePath(context, inputPath, { mustExist: true })
  const fileStat = await stat(filePath)
  if (!fileStat.isFile()) {
    throw new Error(`Not a file: ${inputPath}`)
  }
  throwIfAborted(context.signal)

  const root = workspaceRoot(context)
  const relativePath = workspaceRelativePath(root, filePath)
  const imageType = IMAGE_TYPES[extname(filePath).toLowerCase()]
  if (imageType) {
    const image = await readImageMetadata(filePath, fileStat.size, imageType.format, imageType.mimeType)
    const data: ReadFileData = {
      path: filePath,
      relativePath,
      content: '',
      startLine: offset,
      endLine: offset - 1,
      totalLines: 0,
      truncated: false,
      truncationReason: null,
      isBinary: true,
      byteLength: fileStat.size,
      image,
    }
    return successResult(`[Image: ${relativePath}; ${image.mimeType}; ${fileStat.size} bytes]`, data)
  }

  const scanned = await scanTextFile(filePath, offset, limit, context.signal)
  const data: ReadFileData = {
    path: filePath,
    relativePath,
    content: scanned.isBinary ? '' : scanned.content,
    startLine: offset,
    endLine: scanned.returnedLines > 0 ? offset + scanned.returnedLines - 1 : offset - 1,
    totalLines: scanned.totalLines,
    truncated: scanned.isBinary ? false : scanned.truncated,
    truncationReason: scanned.isBinary ? null : scanned.reason,
    isBinary: scanned.isBinary,
    byteLength: fileStat.size,
  }
  if (scanned.isBinary) {
    return successResult(`[Binary file: ${relativePath}; ${fileStat.size} bytes]`, data)
  }
  const content = scanned.truncated
    ? withReadTruncationNotice(scanned.content, scanned.reason)
    : scanned.content
  return successResult(content, data, scanned.truncated)
}

function withReadTruncationNotice(content: string, reason: TextScan['reason']): string {
  const notice = `\n[truncated: ${reason ?? 'range'}]`
  const noticeBytes = Buffer.byteLength(notice, 'utf8')
  if (noticeBytes >= MAX_READ_BYTES) {
    return truncateUtf8(notice, MAX_READ_BYTES)
  }
  const available = MAX_READ_BYTES - noticeBytes
  const prefix = Buffer.byteLength(content, 'utf8') > available
    ? truncateUtf8(content, available)
    : content
  return `${prefix}${notice}`
}

export async function writeFileTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult<WriteFileData>> {
  const inputPath = requiredString(args, 'path')
  const content = requiredString(args, 'content')
  const overwrite = optionalBoolean(args, 'overwrite', false)
  const expectedContent = optionalString(args, 'expectedContent')

  const initialPath = resolveWorkspacePath(context, inputPath)
  await mkdir(dirname(initialPath), { recursive: true })
  const filePath = resolveWorkspacePath(context, inputPath)
  const existing = await readExistingFile(filePath)
  if (existing !== null && !overwrite && expectedContent === undefined) {
    throw new Error(`File already exists; set overwrite to true or provide expectedContent: ${inputPath}`)
  }
  if (existing === null && expectedContent !== undefined) {
    throw new Error(`Expected an existing file with expectedContent: ${inputPath}`)
  }
  if (
    existing !== null &&
    expectedContent !== undefined &&
    existing.toString('utf8') !== expectedContent
  ) {
    throw new Error(`File content does not match expectedContent: ${inputPath}`)
  }
  throwIfAborted(context.signal)
  await context.onSnapshot?.(snapshotAbsolutePath(context, filePath))
  await atomicWriteFile(filePath, content, expectedContent === undefined ? {} : { expectedContent })

  const data: WriteFileData = {
    path: filePath,
    relativePath: workspaceRelativePath(workspaceRoot(context), filePath),
    created: existing === null,
    overwritten: existing !== null,
    bytesWritten: Buffer.byteLength(content, 'utf8'),
  }
  return successResult(`Wrote ${data.relativePath} (${data.bytesWritten} bytes)`, data)
}

export async function editFileTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult<EditFileData>> {
  const inputPath = requiredString(args, 'path')
  const rawEdits = optionalArray(args, 'edits', [], 100)
  if (rawEdits.length === 0) {
    throw new Error('edits must contain at least one edit')
  }
  const edits: EditOperation[] = rawEdits.map((value, index) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`edits[${index}] must be an object`)
    }
    const record = value as Record<string, unknown>
    const target = optionalString(record, 'target')
    const replacement = optionalString(record, 'replacement')
    const oldStringAlias = optionalString(record, 'oldString')
    const newStringAlias = optionalString(record, 'newString')
    if (target !== undefined && oldStringAlias !== undefined && target !== oldStringAlias) {
      throw new Error(`edits[${index}] has conflicting target and oldString values`)
    }
    if (
      replacement !== undefined &&
      newStringAlias !== undefined &&
      replacement !== newStringAlias
    ) {
      throw new Error(`edits[${index}] has conflicting replacement and newString values`)
    }
    const oldString = target ?? oldStringAlias
    const newString = replacement ?? newStringAlias
    if (oldString === undefined || newString === undefined) {
      throw new Error(`edits[${index}] requires target/replacement or oldString/newString`)
    }
    if (oldString.length === 0) {
      throw new Error(`edits[${index}].target must not be empty`)
    }
    return { oldString, newString }
  })

  const filePath = resolveWorkspacePath(context, inputPath, { mustExist: true })
  const fileStat = await stat(filePath)
  if (!fileStat.isFile()) {
    throw new Error(`Not a file: ${inputPath}`)
  }
  throwIfAborted(context.signal)
  const original = await readFile(filePath, 'utf8')
  const replacements = edits.map((edit) => {
    const exactFirst = original.indexOf(edit.oldString)
    if (exactFirst >= 0) {
      const exactSecond = original.indexOf(edit.oldString, exactFirst + 1)
      if (exactSecond >= 0) {
        throw new Error(`Edit source is ambiguous: ${JSON.stringify(edit.oldString)}`)
      }
      return { ...edit, start: exactFirst, end: exactFirst + edit.oldString.length }
    }
    const fuzzy = findUniqueTrimmedLineMatch(original, edit.oldString)
    if (fuzzy === 'ambiguous') {
      throw new Error(`Edit source is ambiguous (whitespace-trimmed match): ${JSON.stringify(edit.oldString)}`)
    }
    if (!fuzzy) {
      throw new Error(`Edit source was not found: ${JSON.stringify(edit.oldString)}`)
    }
    return { ...edit, start: fuzzy.start, end: fuzzy.end }
  })
  const ascending = [...replacements].sort((left, right) => left.start - right.start)
  for (let index = 1; index < ascending.length; index += 1) {
    const previous = ascending[index - 1]
    const current = ascending[index]
    if (previous && current && current.start < previous.end) {
      throw new Error('Edits overlap; no changes were applied')
    }
  }

  let updated = original
  for (const replacement of [...replacements].sort((left, right) => right.start - left.start)) {
    updated = updated.slice(0, replacement.start) + replacement.newString + updated.slice(replacement.end)
  }
  const changed = updated !== original
  if (changed) {
    await context.onSnapshot?.(snapshotAbsolutePath(context, filePath))
    await atomicWriteFile(filePath, updated, { expectedContent: original })
  }

  const data: EditFileData = {
    path: filePath,
    relativePath: workspaceRelativePath(workspaceRoot(context), filePath),
    editCount: edits.length,
    changed,
  }
  const diffSnippet = changed ? buildCompactEditDiff(original, updated, data.relativePath) : ''
  return successResult(
    changed
      ? `Applied ${edits.length} edit(s) to ${data.relativePath}${diffSnippet ? `\n${diffSnippet}` : ''}`
      : `No changes to ${data.relativePath}`,
    data,
  )
}

function findUniqueTrimmedLineMatch(
  source: string,
  needle: string,
): { start: number; end: number } | 'ambiguous' | null {
  const needleLines = needle.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim())
  if (needleLines.length === 0 || needleLines.every((l) => l.length === 0)) return null
  const srcLines: Array<{ text: string; start: number; end: number }> = []
  let pos = 0
  for (const raw of source.split('\n')) {
    const end = pos + raw.length
    srcLines.push({ text: raw.replace(/\r$/, '').trim(), start: pos, end })
    pos = end + 1
  }
  if (needleLines.length > srcLines.length) return null
  let found: { start: number; end: number } | null = null
  for (let i = 0; i <= srcLines.length - needleLines.length; i += 1) {
    let ok = true
    for (let j = 0; j < needleLines.length; j += 1) {
      if (srcLines[i + j]!.text !== needleLines[j]) {
        ok = false
        break
      }
    }
    if (ok) {
      if (found) return 'ambiguous'
      found = { start: srcLines[i]!.start, end: srcLines[i + needleLines.length - 1]!.end }
    }
  }
  return found
}

function buildCompactEditDiff(before: string, after: string, relativePath: string): string {
  const a = before.split('\n')
  const b = after.split('\n')
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1
  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1
  }
  const removed = a.slice(prefix, a.length - suffix)
  const added = b.slice(prefix, b.length - suffix)
  if (removed.length === 0 && added.length === 0) return ''
  const out: string[] = [`--- ${relativePath}`, `@@ -${prefix + 1},${removed.length} +${prefix + 1},${added.length} @@`]
  const MAX_LINES = 36
  let shown = 0
  for (const line of removed) {
    if (shown >= MAX_LINES) break
    out.push(`-${line}`)
    shown += 1
  }
  for (const line of added) {
    if (shown >= MAX_LINES) break
    out.push(`+${line}`)
    shown += 1
  }
  const totalChanged = removed.length + added.length
  if (totalChanged > MAX_LINES) {
    out.push(`... (${totalChanged - MAX_LINES} more diff lines omitted)`)
  }
  return out.join('\n')
}

interface TextScan {
  content: string
  totalLines: number
  returnedLines: number
  truncated: boolean
  reason: 'bytes' | 'line-limit' | 'range' | null
  isBinary: boolean
}

async function scanTextFile(
  filePath: string,
  offset: number,
  limit: number,
  signal: AbortSignal,
): Promise<TextScan> {
  const lineBuffer = Buffer.alloc(MAX_READ_BYTES + 1)
  const output: string[] = []
  let outputBytes = 0
  let lineLength = 0
  let lineTooLong = false
  let lineTouched = false
  let currentLine = 1
  let totalLines = 0
  let returnedLines = 0
  let hasNul = false
  let captureExhausted = false
  let byteTruncated = false
  let lineLimitReached = false

  const shouldCapture = (): boolean =>
    !captureExhausted && currentLine >= offset && currentLine < offset + limit

  const finishLine = (): void => {
    totalLines += 1
    if (shouldCapture()) {
      let contentLength = lineLength
      if (contentLength > 0 && lineBuffer[contentLength - 1] === 13) {
        contentLength -= 1
      }
      const separatorBytes = output.length > 0 ? 1 : 0
      const prefix = Buffer.from(`${currentLine}: `, 'utf8')
      const available = MAX_READ_BYTES - outputBytes - separatorBytes - prefix.length
      if (available <= 0) {
        byteTruncated = true
        captureExhausted = true
      } else {
        const source = lineBuffer.subarray(0, contentLength)
        const truncated = truncateUtf8Buffer(source, available)
        if (lineTooLong || contentLength > available || truncated.length < source.length) {
          byteTruncated = true
          captureExhausted = true
        }
        const numbered = Buffer.concat([prefix, truncated])
        output.push(numbered.toString('utf8'))
        outputBytes += separatorBytes + numbered.length
        returnedLines += 1
        if (returnedLines >= limit) {
          lineLimitReached = true
          captureExhausted = true
        }
      }
    }
    currentLine += 1
    lineLength = 0
    lineTooLong = false
    lineTouched = false
  }

  const stream = createReadStream(filePath)
  try {
    for await (const value of stream) {
      throwIfAborted(signal)
      const chunk = value as Buffer
      for (const byte of chunk) {
        if (byte === 0) {
          hasNul = true
        }
        if (byte === 10) {
          finishLine()
          continue
        }
        lineTouched = true
        if (shouldCapture()) {
          if (lineLength < lineBuffer.length) {
            lineBuffer[lineLength] = byte
            lineLength += 1
          } else {
            lineTooLong = true
          }
        }
      }
    }
    if (lineTouched) {
      finishLine()
    }
  } finally {
    stream.destroy()
  }

  const omittedAfterRange = totalLines >= offset + returnedLines
  const rangeTruncated = offset > 1 && totalLines > 0
  const truncated = byteTruncated || omittedAfterRange || rangeTruncated
  const reason = byteTruncated
    ? 'bytes'
    : omittedAfterRange && (lineLimitReached || returnedLines < limit)
      ? 'line-limit'
      : rangeTruncated
        ? 'range'
        : omittedAfterRange
          ? 'line-limit'
          : null
  return {
    content: hasNul ? '' : output.join('\n'),
    totalLines,
    returnedLines,
    truncated,
    reason,
    isBinary: hasNul,
  }
}

function snapshotAbsolutePath(context: ToolContext, canonicalPath: string): string {
  const configuredRoot = context.workspaceRoot ?? context.workspace?.rootPath
  if (!configuredRoot) {
    return canonicalPath
  }
  return resolve(configuredRoot, relative(workspaceRoot(context), canonicalPath))
}

async function readExistingFile(filePath: string): Promise<Buffer | null> {
  try {
    const fileStat = await stat(filePath)
    if (!fileStat.isFile()) {
      throw new Error(`Not a file: ${filePath}`)
    }
    return await readFile(filePath)
  } catch (error) {
    if (isMissingPathError(error)) {
      return null
    }
    throw error
  }
}

async function readImageMetadata(
  filePath: string,
  byteLength: number,
  format: string,
  mimeType: string,
): Promise<ToolImageMetadata> {
  const handle = await open(filePath, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(byteLength, 64 * 1024))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    const prefix = buffer.subarray(0, bytesRead)
    const dimensions = readDimensions(prefix, format)
    return {
      format,
      mimeType,
      byteLength,
      ...(dimensions.width === undefined ? {} : { width: dimensions.width }),
      ...(dimensions.height === undefined ? {} : { height: dimensions.height }),
    }
  } finally {
    await handle.close()
  }
}

function readDimensions(buffer: Buffer, format: string): { width?: number; height?: number } {
  if (format === 'png' && buffer.length >= 24) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if (format === 'gif' && buffer.length >= 10) {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) }
  }
  if (format === 'jpeg') {
    let offset = 2
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = buffer[offset + 1]
      if (marker === 0xd8 || marker === 0xd9 || (marker !== undefined && marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      const length = buffer.readUInt16BE(offset + 2)
      if (
        marker !== undefined &&
        ((marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf))
      ) {
        return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) }
      }
      if (length < 2) {
        break
      }
      offset += 2 + length
    }
  }
  return {}
}
