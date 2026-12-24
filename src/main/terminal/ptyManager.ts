import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { spawn, type IPty } from 'node-pty'
import type { TerminalSession } from '../../shared/types'

interface PtyEntry {
  session: TerminalSession
  pty: IPty
}

export interface PtyManagerOptions {
  onData: (id: string, data: string) => void
  onExit: (id: string, exitCode: number) => void
}

export class PtyManager {
  private readonly entries = new Map<string, PtyEntry>()
  private readonly onData: (id: string, data: string) => void
  private readonly onExit: (id: string, exitCode: number) => void
  private counter = 0

  constructor(options: PtyManagerOptions) {
    this.onData = options.onData
    this.onExit = options.onExit
  }

  create(input?: { cwd?: string; cols?: number; rows?: number }): TerminalSession {
    const id = randomUUID()
    const cwd = input?.cwd && existsSync(input.cwd) ? input.cwd : homedir()
    const cols = Math.max(20, Math.min(400, input?.cols ?? 100))
    const rows = Math.max(6, Math.min(120, input?.rows ?? 24))
    const shell = process.env.SHELL || (process.platform === 'win32' ? 'powershell.exe' : '/bin/bash')
    const pty = spawn(shell, [], {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>,
    })
    this.counter += 1
    const session: TerminalSession = {
      id,
      title: `shell ${this.counter}`,
      cwd,
      pid: pty.pid,
    }
    pty.onData((data) => this.onData(id, data))
    pty.onExit(({ exitCode }) => {
      this.entries.delete(id)
      this.onExit(id, exitCode)
    })
    this.entries.set(id, { session, pty })
    return session
  }

  write(id: string, data: string): void {
    this.entries.get(id)?.pty.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.pty.resize(Math.max(20, Math.min(400, cols)), Math.max(6, Math.min(120, rows)))
  }

  close(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    this.entries.delete(id)
    try {
      entry.pty.kill()
    } catch {
      // Ignore already-exited PTY processes.
    }
  }

  disposeAll(): void {
    for (const id of [...this.entries.keys()]) {
      this.close(id)
    }
  }
}
