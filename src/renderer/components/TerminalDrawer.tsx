import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { Plus, SquareTerminal, X } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import type { TerminalSession } from '../../shared/types'
import { getApi } from '../lib/api'
import { useDataStore } from '../store/data'
import { useUIStore } from '../store/ui'
import type { TimelineMessage } from './Timeline/MessageList'
import { cn } from '../lib/utils'

interface ShellTabState {
  session: TerminalSession
  exited?: number
}

function XtermPane({ sessionId, active }: { sessionId: string; active: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = hostRef.current
    const api = getApi()
    if (!el || !api) return
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 12.5,
      lineHeight: 1.4,
      theme: {
        background: '#111111',
        foreground: '#ECECEC',
        cursor: '#FFC799',
        cursorAccent: '#111111',
        selectionBackground: 'rgba(255, 199, 153, 0.22)',
        black: '#181818',
        red: '#FF8080',
        green: '#99FFE4',
        yellow: '#FFC799',
        blue: '#B8B8B8',
        magenta: '#FFC799',
        cyan: '#99FFE4',
        white: '#ECECEC',
        brightBlack: '#666666',
        brightRed: '#FF9999',
        brightGreen: '#B8FFEE',
        brightYellow: '#FFD9B8',
        brightWhite: '#FFFFFF',
      },
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    fit.fit()
    void api.terminal.resize(sessionId, term.cols, term.rows)

    const onInput = term.onData((data) => {
      void api.terminal.write(sessionId, data)
    })
    const offData = api.terminal.onData((payload) => {
      if (payload.id === sessionId) term.write(payload.data)
    })
    const offExit = api.terminal.onExit((payload) => {
      if (payload.id === sessionId) term.writeln(`\r\n[process exited with code ${payload.exitCode}]`)
    })

    const observer = new ResizeObserver(() => {
      fit.fit()
      void api.terminal.resize(sessionId, term.cols, term.rows)
    })
    observer.observe(el)

    return () => {
      observer.disconnect()
      onInput.dispose()
      offData()
      offExit()
      term.dispose()
    }
  }, [sessionId])

  return (
    <div
      ref={hostRef}
      className="xterm-host"
      style={{ display: active ? 'block' : 'none', width: '100%', height: '100%' }}
    />
  )
}

export function TerminalDrawer() {
  const open = useUIStore((state) => state.terminalOpen)
  const height = useUIStore((state) => state.terminalHeight)
  const setTerminalHeight = useUIStore((state) => state.setTerminalHeight)
  const setTerminalOpen = useUIStore((state) => state.setTerminalOpen)
  const workspaces = useDataStore((state) => state.workspaces)
  const activeWorkspaceId = useDataStore((state) => state.activeWorkspaceId)
  const messages = useDataStore((state) => state.messages)
  const activeWorkspace = workspaces.find((item) => item.id === activeWorkspaceId)

  const [shells, setShells] = useState<ShellTabState[]>([])
  const [activeTab, setActiveTab] = useState<string>('agent-output')

  const createShell = async () => {
    const api = getApi()
    if (!api) return
    const session = await api.terminal.create({ cwd: activeWorkspace?.rootPath })
    setShells((prev) => [...prev, { session }])
    setActiveTab(session.id)
  }

  const closeShell = (id: string) => {
    void getApi()?.terminal.close(id)
    setShells((prev) => prev.filter((item) => item.session.id !== id))
    if (activeTab === id) setActiveTab('agent-output')
  }

  useEffect(() => {
    if (open && shells.length === 0) {
      void createShell()
    }
  }, [open])

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startY = event.clientY
    const startHeight = height
    const onMove = (moveEvent: PointerEvent) => {
      setTerminalHeight(startHeight + (startY - moveEvent.clientY))
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  if (!open) return null

  const commandCalls = messages.flatMap((msg) => {
    const calls = (msg as TimelineMessage).toolCalls ?? []
    return calls.filter((call) => call.name === 'run_command')
  })

  return (
    <section className="terminal-drawer" style={{ height }} aria-label="Terminal drawer">
      <div
        className="terminal-resize-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal"
        onPointerDown={startResize}
      />
      <div className="terminal-header">
        <div className="terminal-title">
          <SquareTerminal size={13} strokeWidth={1.75} />
          <span>Terminal</span>
        </div>
        <div className="terminal-tabs">
          {shells.map((item) => (
            <div key={item.session.id} className={cn('terminal-tab-pill', activeTab === item.session.id && 'is-active')}>
              <button type="button" onClick={() => setActiveTab(item.session.id)}>{item.session.title}</button>
              <button type="button" className="terminal-tab-close" onClick={() => closeShell(item.session.id)} aria-label="Close shell"><X size={11} /></button>
            </div>
          ))}
          <button
            type="button"
            className={cn(activeTab === 'agent-output' && 'is-active')}
            onClick={() => setActiveTab('agent-output')}
          >Agent output</button>
          <button type="button" onClick={() => void createShell()} title="New shell tab" aria-label="New shell tab">
            <Plus size={12} />
          </button>
          <button type="button" onClick={() => setTerminalOpen(false)} title="Hide terminal (Ctrl+J)" aria-label="Hide terminal">
            <X size={12} />
          </button>
        </div>
      </div>
      <div className="terminal-body">
        {shells.map((item) => (
          <XtermPane key={item.session.id} sessionId={item.session.id} active={activeTab === item.session.id} />
        ))}
        {activeTab === 'agent-output' && (
          <div className="agent-terminal-log">
            {commandCalls.length === 0 ? (
              <div className="terminal-empty">No agent shell commands in this conversation yet.</div>
            ) : (
              commandCalls.map((call) => {
                const args = call.args && typeof call.args === 'object' ? (call.args as Record<string, unknown>) : {}
                const cmd = typeof args.command === 'string' ? args.command : 'command'
                const res = call.result && typeof call.result === 'object' ? (call.result as { content?: string }) : null
                return (
                  <div className="agent-cmd-entry" key={call.id}>
                    <div className="agent-cmd-head">
                      <span>$ {cmd}</span>
                      <span className={cn('tool-status', call.status)}>{call.status}</span>
                    </div>
                    {res?.content && <pre className="agent-cmd-out">{res.content}</pre>}
                  </div>
                )
              })
            )}
          </div>
        )}
      </div>
    </section>
  )
}
