import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { SlashCommandEntry } from '../../shared/types'

export function getCommandsDir(): string {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'guallera', 'commands')
}

export async function listCustomCommands(): Promise<SlashCommandEntry[]> {
  const dir = getCommandsDir()
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return []
  }
  const files = entries.filter((name) => name.endsWith('.md')).sort()
  const commands: SlashCommandEntry[] = []
  for (const file of files) {
    try {
      const content = (await readFile(join(dir, file), 'utf8')).trim()
      if (!content) continue
      const slug = basename(file, '.md').toLowerCase().replace(/[^a-z0-9_-]+/g, '-')
      const firstLine = content.split(/\r?\n/).find((line) => line.trim().length > 0) ?? ''
      const description = firstLine.replace(/^#+\s*/, '').slice(0, 80) || `Run ${slug} prompt`
      commands.push({
        name: slug,
        command: `/${slug}`,
        description,
        content,
        source: 'custom',
      })
    } catch {
      // Skip unreadable command files.
    }
  }
  return commands
}
