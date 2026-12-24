import { GitBranch } from 'lucide-react'
import { useDataStore } from '../store/data'
import { shortId } from '../lib/utils'

export function StatusBar() {
  const gitStatus = useDataStore((state) => state.gitStatus)
  const sessionInfo = useDataStore((state) => state.sessionInfo)
  const messages = useDataStore((state) => state.messages)
  const latestAssistant = [...messages].reverse().find((message) => message.role === 'assistant')
  const rate = latestAssistant?.decodeTps
  return (
    <footer className="status-bar">
      <div className="status-telemetry">
        <span title="Local rig telemetry arrives in Phase 2">PC: -- VRAM · {rate == null ? '--' : rate.toFixed(1)} t/s</span>
        <span title="Remote rig telemetry arrives in Phase 2">Mac: -- · -- t/s</span>
      </div>
      <div className="status-session">
        <span className="status-branch"><GitBranch size={11} strokeWidth={1.75} />{gitStatus?.branch || 'no branch'}</span>
        <span title={sessionInfo?.dbPath || 'SQLite session information unavailable'}>SQLite {shortId(sessionInfo?.sessionId)}</span>
      </div>
    </footer>
  )
}
