import { GitBranch } from 'lucide-react'
import type { RigTelemetry } from '../../shared/types'
import { useDataStore } from '../store/data'
import { useRigsStore } from '../store/rigs'
import { shortId } from '../lib/utils'

function telemetryText(label: string, rig: RigTelemetry | undefined): string {
  if (!rig) return `${label}: -- VRAM · -- t/s`
  if (rig.state === 'unreachable') return `${label}: unreachable · -- t/s`
  if (rig.state === 'stopped') return `${label}: stopped · -- t/s`
  const used = rig.memoryTotalGb > 0 ? rig.memoryUsedGb.toFixed(1) : '--'
  const total = rig.memoryTotalGb > 0 ? rig.memoryTotalGb.toFixed(1) : '--'
  return `${label}: ${used}/${total}G ${rig.memoryLabel} · ${rig.decodeTps.toFixed(1)} t/s`
}

export function StatusBar() {
  const gitStatus = useDataStore((state) => state.gitStatus)
  const sessionInfo = useDataStore((state) => state.sessionInfo)
  const snapshot = useRigsStore((state) => state.snapshot)
  const pc = snapshot?.rigs.find((rig) => rig.rigId === 'rig-basalt-01')
  const mac = snapshot?.rigs.find((rig) => rig.rigId === 'mac-splash-01')
  return (
    <footer className="status-bar">
      <div className="status-telemetry">
        <span title={pc?.error || pc?.endpoint || 'Local Basalt telemetry'}>{telemetryText('PC', pc)}</span>
        <span title={mac?.error || mac?.endpoint || 'Remote Splash telemetry'}>{telemetryText('Mac', mac)}</span>
      </div>
      <div className="status-session">
        <span className="status-branch"><GitBranch size={11} strokeWidth={1.75} />{gitStatus?.branch || 'no branch'}</span>
        <span title={sessionInfo?.dbPath || 'SQLite session information unavailable'}>SQLite {shortId(sessionInfo?.sessionId)}</span>
      </div>
    </footer>
  )
}
