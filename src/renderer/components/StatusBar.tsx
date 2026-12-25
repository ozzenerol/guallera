import { GitBranch, Plug } from 'lucide-react'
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
  if (!rig) return `${label} --`
  if (rig.state === 'unreachable') return `${label} offline`
  if (rig.state === 'stopped') return `${label} stopped`
  const used = rig.memoryTotalGb > 0 ? `${rig.memoryUsedGb.toFixed(1)}/${rig.memoryTotalGb.toFixed(0)}G` : '--'
  return `${label} ${used} · ${rig.decodeTps.toFixed(0)} t/s`
}

export function StatusBar() {
  const gitStatus = useDataStore((state) => state.gitStatus)
  const snapshot = useRigsStore((state) => state.snapshot)
  const openInspector = useUIStore((state) => state.openInspector)
  const openSettings = useUIStore((state) => state.openSettings)
  const mcpConnectedCount = useUIStore((state) => state.mcpConnectedCount)
  const mcpTotalCount = useUIStore((state) => state.mcpTotalCount)
  const pc = snapshot?.rigs.find((rig) => rig.rigId === 'rig-basalt-01')
  const mac = snapshot?.rigs.find((rig) => rig.rigId === 'mac-splash-01')

  return (
    <footer className="status-bar">
      <div className="status-session">
        <span className="status-branch">
          <GitBranch size={11} strokeWidth={1.75} />
          <span>{gitStatus?.branch || 'main'}</span>
          {gitStatus?.dirty && <span className="git-dot is-dirty" title="Uncommitted changes" />}
        </span>
      </div>
      <div className="status-right">
        <button
          type="button"
          className="status-telemetry-pill"
          onClick={() => openSettings('mcp')}
          title="Manage MCP servers (iris-rag, searxng)"
        >
          <Plug size={11} strokeWidth={1.75} />
          <span className={cn('status-dot', mcpConnectedCount > 0 ? 'status-ok' : 'status-muted')} />
          <span>MCP {mcpConnectedCount}/{mcpTotalCount}</span>
        </button>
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
      </div>
    </footer>
  )
}
