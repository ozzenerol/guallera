import { SquareTerminal } from 'lucide-react'
import { useUIStore } from '../store/ui'

export function TerminalDrawer() {
  const open = useUIStore((state) => state.terminalOpen)
  const height = useUIStore((state) => state.terminalHeight)
  if (!open) return null
  return (
    <section className="terminal-drawer" style={{ height }} aria-label="Terminal drawer">
      <div className="terminal-header">
        <div className="terminal-title"><SquareTerminal size={14} strokeWidth={1.75} /><span>Terminal</span><span className="phase-badge">Phase 4</span></div>
        <div className="terminal-tabs"><button type="button" className="is-active">shell</button><button type="button">agent output</button></div>
      </div>
      <div className="terminal-placeholder">
        <SquareTerminal size={18} strokeWidth={1.5} />
        <span>Terminal placeholder</span>
        <small>node-pty integration and command output tabs arrive in Phase 4.</small>
      </div>
    </section>
  )
}
