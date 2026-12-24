import type { ToolContext, ToolResult } from './types'
import { collectProcess } from './process'
import {
  MAX_GIT_OUTPUT_BYTES,
  optionalBoolean,
  optionalInteger,
  optionalString,
  resolveWorkspacePath,
  successResult,
  workspaceRelativePath,
  workspaceRoot,
} from './utils'

export interface GitFileStatus {
  status: string
  path: string
}

export interface GitStatusData {
  branch: string
  detached: boolean
  dirty: boolean
  files: GitFileStatus[]
  totalFiles: number
  truncated: boolean
}

export interface GitDiffData {
  diff: string
  staged: boolean
  path: string | null
  exitCode: number | null
  truncated: boolean
}

export async function gitStatusTool(
  _args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult<GitStatusData>> {
  const root = workspaceRoot(context)
  const result = await collectProcess(
    'git',
    ['status', '--porcelain=v1', '--branch', '--untracked-files=all'],
    {
      cwd: root,
      signal: context.signal,
      timeout: 10_000,
      maxOutputBytes: MAX_GIT_OUTPUT_BYTES,
    },
  )
  if (result.aborted) {
    throw new Error('Operation aborted')
  }
  if (result.timedOut) {
    throw new Error('Git status timed out')
  }
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || `Git status exited with code ${result.exitCode ?? 'unknown'}`)
  }

  const files: GitFileStatus[] = []
  let totalFiles = 0
  let branch = ''
  let detached = false
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line) {
      continue
    }
    if (line.startsWith('## ')) {
      const header = line.slice(3)
      if (header.startsWith('No commits yet on ')) {
        branch = header.slice('No commits yet on '.length)
      } else if (header.startsWith('HEAD')) {
        branch = 'HEAD'
        detached = true
      } else {
        branch = header.split('...')[0]?.split(' ')[0] ?? ''
      }
      continue
    }
    totalFiles += 1
    if (files.length < 200) {
      files.push({ status: line.slice(0, 2), path: line.slice(3) })
    }
  }
  const data: GitStatusData = {
    branch,
    detached,
    dirty: totalFiles > 0,
    files,
    totalFiles,
    truncated: result.truncated,
  }
  return successResult(result.stdout || 'Working tree clean', data, result.truncated)
}

export async function gitDiffTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult<GitDiffData>> {
  const inputPath = optionalString(args, 'path')
  const staged = optionalBoolean(args, 'staged', false)
  const contextLines = optionalInteger(args, 'context', 3, 0, 20)
  const root = workspaceRoot(context)
  let diffPath: string | null = null
  if (inputPath !== undefined) {
    const absolutePath = resolveWorkspacePath(context, inputPath)
    diffPath = workspaceRelativePath(root, absolutePath)
  }
  const gitArgs = ['diff', '--no-color', `--unified=${contextLines}`]
  if (staged) {
    gitArgs.push('--cached')
  }
  if (diffPath !== null) {
    gitArgs.push('--', diffPath)
  }
  const result = await collectProcess('git', gitArgs, {
    cwd: root,
    signal: context.signal,
    timeout: 10_000,
    maxOutputBytes: MAX_GIT_OUTPUT_BYTES,
  })
  if (result.aborted) {
    throw new Error('Operation aborted')
  }
  if (result.timedOut) {
    throw new Error('Git diff timed out')
  }
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.trim() || `Git diff exited with code ${result.exitCode ?? 'unknown'}`)
  }
  const data: GitDiffData = {
    diff: result.stdout,
    staged,
    path: diffPath,
    exitCode: result.exitCode,
    truncated: result.truncated,
  }
  return successResult(result.stdout || 'No changes', data, result.truncated)
}
