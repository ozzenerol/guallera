import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { FilePreview, FileTreeEntry, Workspace } from '../../shared/types'

export const MAX_PREVIEW_BYTES = 256 * 1024
const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules'])
const SEARCH_IGNORED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'dist',
  'out',
  'build',
  'target',
  '.venv',
  '__pycache__',
  '.next',
])

export function searchWorkspaceFiles(workspace: Workspace, query = '', limit = 16): string[] {
  const root = workspaceRoot(workspace.rootPath)
  const q = query.trim().toLowerCase()
  const matches: Array<{ path: string; score: number }> = []
  let scanned = 0
  const MAX_SCAN = 2500

  const walk = (dir: string, relDir: string, depth: number): void => {
    if (depth > 6 || scanned >= MAX_SCAN) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (scanned >= MAX_SCAN) break
      if (entry.name.startsWith('.') && entry.name !== '.env.example' && entry.name !== '.gitignore') continue
      if (entry.isDirectory()) {
        if (SEARCH_IGNORED_DIRECTORIES.has(entry.name)) continue
        const nextRel = relDir ? `${relDir}/${entry.name}` : entry.name
        walk(join(dir, entry.name), nextRel, depth + 1)
      } else if (entry.isFile()) {
        scanned += 1
        const relPath = relDir ? `${relDir}/${entry.name}` : entry.name
        const lowerPath = relPath.toLowerCase()
        const lowerName = entry.name.toLowerCase()
        if (!q) {
          matches.push({ path: relPath, score: depth })
        } else if (lowerName === q) {
          matches.push({ path: relPath, score: 0 })
        } else if (lowerName.startsWith(q)) {
          matches.push({ path: relPath, score: 1 + depth * 0.1 })
        } else if (lowerName.includes(q)) {
          matches.push({ path: relPath, score: 2 + depth * 0.1 })
        } else if (lowerPath.includes(q)) {
          matches.push({ path: relPath, score: 3 + depth * 0.1 })
        }
      }
    }
  }

  walk(root, '', 0)
  return matches
    .sort((a, b) => a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map((m) => m.path)
}

const BINARY_EXTENSIONS = new Set([
  '.avi',
  '.bmp',
  '.dz',
  '.eot',
  '.exe',
  '.gif',
  '.gz',
  '.ico',
  '.jpeg',
  '.jpg',
  '.mov',
  '.mp3',
  '.mp4',
  '.otf',
  '.pdf',
  '.png',
  '.so',
  '.tar',
  '.ttf',
  '.wasm',
  '.webp',
  '.woff',
  '.woff2',
  '.zip',
])

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  '.bash': 'bash',
  '.c': 'c',
  '.cc': 'cpp',
  '.css': 'css',
  '.csv': 'csv',
  '.cu': 'cpp',
  '.cuh': 'cpp',
  '.cxx': 'cpp',
  '.dart': 'dart',
  '.dockerfile': 'dockerfile',
  '.ex': 'elixir',
  '.exs': 'elixir',
  '.go': 'go',
  '.graphql': 'graphql',
  '.h': 'c',
  '.hpp': 'cpp',
  '.html': 'html',
  '.iris': 'iris',
  '.java': 'java',
  '.js': 'javascript',
  '.json': 'json',
  '.jsonc': 'json',
  '.jsx': 'jsx',
  '.kt': 'kotlin',
  '.lua': 'lua',
  '.md': 'markdown',
  '.mdx': 'mdx',
  '.mjs': 'javascript',
  '.mts': 'typescript',
  '.php': 'php',
  '.pl': 'perl',
  '.py': 'python',
  '.r': 'r',
  '.rb': 'ruby',
  '.rs': 'rust',
  '.scss': 'scss',
  '.sh': 'bash',
  '.sql': 'sql',
  '.svg': 'xml',
  '.toml': 'toml',
  '.ts': 'typescript',
  '.tsx': 'tsx',
  '.txt': 'plaintext',
  '.xml': 'xml',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.zig': 'zig',
}

const LANGUAGE_BY_NAME: Record<string, string> = {
  dockerfile: 'dockerfile',
  makefile: 'makefile',
}

export function detectLanguage(filePath: string): string {
  const name = filePath.split(/[\\/]/).pop()?.toLowerCase() ?? ''
  if (LANGUAGE_BY_NAME[name]) {
    return LANGUAGE_BY_NAME[name]
  }
  const extension = extname(name).toLowerCase()
  if (BINARY_EXTENSIONS.has(extension)) {
    return 'binary'
  }
  return LANGUAGE_BY_EXTENSION[extension] ?? 'plaintext'
}

export function readWorkspaceTree(workspace: Workspace, relativePath = ''): FileTreeEntry[] {
  const root = workspaceRoot(workspace.rootPath)
  if (hasIgnoredPathSegment(relativePath)) {
    return []
  }
  const target = resolveInside(root, relativePath)
  if (!statSync(target).isDirectory()) {
    throw new Error(`Not a directory: ${relativePath || '.'}`)
  }

  const entries: FileTreeEntry[] = []
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (IGNORED_DIRECTORIES.has(entry.name)) {
      continue
    }
    const absolutePath = join(target, entry.name)
    let entryStat
    try {
      entryStat = statSync(absolutePath)
      const realPath = realpathSync(absolutePath)
      if (!isInside(root, realPath)) {
        continue
      }
    } catch {
      // Broken links and entries removed during a scan are not useful tree nodes.
      continue
    }
    const entryRelativePath = relativePath ? join(relativePath, entry.name) : entry.name
    entries.push({
      name: entry.name,
      relativePath: entryRelativePath,
      isDirectory: entryStat.isDirectory(),
    })
  }

  return entries.sort((left, right) => {
    if (left.isDirectory !== right.isDirectory) {
      return left.isDirectory ? -1 : 1
    }
    return left.name.localeCompare(right.name)
  })
}

export function readWorkspacePreview(workspace: Workspace, relativePath: string): FilePreview {
  if (!relativePath) {
    throw new Error('A file path is required')
  }
  const root = workspaceRoot(workspace.rootPath)
  const filePath = resolveInside(root, relativePath)
  const fileStat = statSync(filePath)
  if (!fileStat.isFile()) {
    throw new Error(`Not a file: ${relativePath}`)
  }

  const extension = extname(relativePath).toLowerCase()
  const knownBinary = BINARY_EXTENSIONS.has(extension)
  const bytesToRead = Math.min(fileStat.size, MAX_PREVIEW_BYTES)
  const buffer = bytesToRead === fileStat.size
    ? readFileSync(filePath)
    : readPrefix(filePath, bytesToRead)
  const isBinary = knownBinary || buffer.includes(0)
  const truncated = !isBinary && fileStat.size > MAX_PREVIEW_BYTES

  if (isBinary) {
    return {
      workspaceId: workspace.id,
      relativePath,
      content: '',
      language: 'binary',
      lineCount: 0,
      truncated: false,
      isBinary: true,
    }
  }

  const content = buffer.toString('utf8')
  return {
    workspaceId: workspace.id,
    relativePath,
    content,
    language: detectLanguage(relativePath),
    lineCount: content.length === 0 ? 0 : content.split('\n').length,
    truncated,
    isBinary: false,
  }
}

function workspaceRoot(rootPath: string): string {
  const root = realpathSync(resolve(rootPath))
  if (!statSync(root).isDirectory()) {
    throw new Error(`Workspace root is not a directory: ${rootPath}`)
  }
  return root
}

function resolveInside(root: string, relativePath: string): string {
  if (isAbsolute(relativePath)) {
    throw new Error('File paths must be relative to the workspace root')
  }
  const candidate = resolve(root, relativePath)
  if (!isInside(root, candidate)) {
    throw new Error('File path escapes the workspace root')
  }
  const realPath = realpathSync(candidate)
  if (!isInside(root, realPath)) {
    throw new Error('File path escapes the workspace root through a symlink')
  }
  return realPath
}

function isInside(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate)
  return (
    pathFromRoot === '' ||
    (pathFromRoot !== '..' &&
      !pathFromRoot.startsWith(`..${sep}`) &&
      !isAbsolute(pathFromRoot))
  )
}

function hasIgnoredPathSegment(relativePath: string): boolean {
  return relativePath.split(/[\\/]/).some((segment) => IGNORED_DIRECTORIES.has(segment))
}

function readPrefix(filePath: string, length: number): Buffer {
  const descriptor = openSync(filePath, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const bytesRead = readSync(descriptor, buffer, 0, length, 0)
    return bytesRead === length ? buffer : buffer.subarray(0, bytesRead)
  } finally {
    closeSync(descriptor)
  }
}
