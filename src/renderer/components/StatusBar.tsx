import { GitBranch } from 'lucide-react'
import type { RigTelemetry } from '../../shared/types'
import { useDataStore } from '../store/data'
import { useRigsStore } from '../store/rigs'
import { useUIStore } from '../store/ui'
import { cn } from '../lib/utils'

function rigDot(rig: RigTelemetry | undefined): string {
  if (!rig) return 'status-muted'
  if (rig.state === 'running') return 'status-ok'
  if (rig.state === 'starting' || rig.state === 'restarting') return 'status-warn'
  return 'status-muted'
}

function compactRig(label: string, rig: RigTelemetry | undefined): string {
  if (!rig) return `${label}: --`
  if (rig.state === 'unreachable') return `${label}: offline`
  if (rig.state === 'stopped') return `${label}: stopped`
  const used = rig.memoryTotalGb > 0 ? `${rig.memoryUsedGb.toFixed(1)}/${rig.memoryTotalGb.toFixed(0)}G` : '--'
  return `${label}: ${used} · ${rig.decodeTps.toFixed(1)} t/s`
}

export function StatusBar() {
  const gitStatus = useDataStore((state) => state.gitStatus)
  const snapshot = useRigsStore((state) => state.snapshot)
  const openInspector = useUIStore((state) => state.openInspector)
  const pc = snapshot?.rigs.find((rig) => rig.rigId === 'rig-basalt-01')
  const mac = snapshot?.rigs.find((rig) => rig.rigId === 'mac-splash-01')

  return (
    <footer className="status-bar">
      <div className="status-session">
        <span className="status-branch">
          <GitBranch size={12} strokeWidth={1.75} />
          <span>{gitStatus?.branch || 'main'}</span>
        </span>
      </div>
      <button
        type="button"
        className="status-telemetry-pill"
        onClick={() => openInspector('rigs')}
        title="Open Rig Manager"
      >
        <span className="status-rig-item">
          <span className={cn('status-dot', rigDot(pc))} />
          <span>{compactRig('PC', pc)}</span>
        </span>
        <span className="status-sep">·</span>
        <span className="status-rig-item">
          <span className={cn('status-dot', rigDot(mac))} />
          <span>{compactRig('Mac', mac)}</span>
        </span>
      </button>
    </footer>
  )
}
