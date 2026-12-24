import type { ReactNode } from 'react'
import {
  Copy,
  Cpu,
  Download,
  FileDiff,
  FileText,
  GitBranch,
  RotateCcw,
} from 'lucide-react'
import type { InspectorTab } from '../store/ui'
import { useDataStore } from '../store/data'
import { useUIStore } from '../store/ui'
import { cn } from '../lib/utils'
import { ResizeHandle } from './ResizeHandle'
import { FilePreview } from './Inspector/FilePreview'

const tabs: Array<{ id: InspectorTab; label: string }> = [
  { id: 'changes', label: 'Changes' },
  { id: 'artifact', label: 'Artifact' },
  { id: 'preview', label: 'Preview' },
  { id: 'rigs', label: 'Rigs' },
]

function PhasePlaceholder({ icon, title, description, phase, actions }: {
  icon: ReactNode
  title: string
  description: string
  phase: string
  actions?: ReactNode
}) {
  return (
    <div className="inspector-empty phase-placeholder">
      <div className="placeholder-icon">{icon}</div>
      <span className="phase-badge">{phase}</span>
      <h2>{title}</h2>
      <p>{description}</p>
      {actions && <div className="placeholder-actions">{actions}</div>}
    </div>
  )
}

function ChangesTab() {
  const gitStatus = useDataStore((state) => state.gitStatus)
  return (
    <div className="changes-tab">
      <div className="inspector-context">
        <GitBranch size={13} />
        <span>{gitStatus?.branch || 'No branch'}</span>
        <span className={cn('git-dot', gitStatus?.dirty ? 'is-dirty' : 'is-clean')} />
        <span>{gitStatus?.dirty ? 'Dirty' : 'Clean'}</span>
      </div>
      <PhasePlaceholder
        icon={<FileDiff size={22} strokeWidth={1.5} />}
        title="Change tracking arrives in Phase 3"
        description="File snapshots and unified diffs will appear here after an agent turn."
        phase="Phase 3"
        actions={(
          <>
            <button type="button" disabled><RotateCcw size={12} />Revert file</button>
            <button type="button" disabled><RotateCcw size={12} />Revert turn</button>
          </>
        )}
      />
    </div>
  )
}

function ArtifactTab() {
  return (
    <PhasePlaceholder
      icon={<FileText size={22} strokeWidth={1.5} />}
      title="Artifact viewer"
      description="Markdown, Mermaid, and code artifacts will render here with export and copy controls."
      phase="Phase 4"
      actions={(
        <>
          <button type="button" disabled><Download size={12} />Export</button>
          <button type="button" disabled><Copy size={12} />Copy</button>
        </>
      )}
    />
  )
}

function RigsTab() {
  const conversation = useDataStore((state) => state.conversations.find((item) => item.id === state.activeConversationId))
  const modelId = useUIStore((state) => state.modelId)
  return (
    <div className="rigs-tab">
      <div className="rigs-heading">
        <Cpu size={18} strokeWidth={1.5} />
        <div><strong>Rig controls</strong><span>Phase 2 connection pending</span></div>
      </div>
      <div className="rig-card">
        <div className="rig-card-top"><span className="status-dot status-muted" /><strong>rig-basalt-01</strong><span>PC</span></div>
        <div className="rig-role">Orchestrator</div>
        <code>{modelId}</code>
        <p>Local Basalt endpoint and telemetry will be managed here.</p>
      </div>
      <div className="rig-card">
        <div className="rig-card-top"><span className="status-dot status-muted" /><strong>mac-splash-01</strong><span>Mac</span></div>
        <div className="rig-role">Worker</div>
        <code>Muse-Glimmer-1.5-30B Q8_0</code>
        <p>Remote Splash endpoint and SSH controls will be managed here.</p>
      </div>
      <div className="rig-assignment-note">
        <span>Current roles</span>
        <code>{conversation?.orchestratorRig || 'rig-basalt-01'} / {conversation?.workerRig || 'mac-splash-01'}</code>
      </div>
    </div>
  )
}

export function Inspector() {
  const inspectorOpen = useUIStore((state) => state.inspectorOpen)
  const inspectorWidth = useUIStore((state) => state.inspectorWidth)
  const inspectorTab = useUIStore((state) => state.inspectorTab)
  const setInspectorWidth = useUIStore((state) => state.setInspectorWidth)
  const setInspectorTab = useUIStore((state) => state.setInspectorTab)

  return (
    <aside className={cn('inspector', !inspectorOpen && 'is-collapsed')} style={{ width: inspectorOpen ? inspectorWidth : 0 }}>
      {inspectorOpen && (
        <>
          <div className="inspector-tabs" role="tablist" aria-label="Inspector view">
            {tabs.map((tab) => (
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === tab.id}
                className={cn(inspectorTab === tab.id && 'is-active')}
                key={tab.id}
                onClick={() => setInspectorTab(tab.id)}
              >{tab.label}</button>
            ))}
          </div>
          <div className="inspector-content">
            {inspectorTab === 'changes' && <ChangesTab />}
            {inspectorTab === 'artifact' && <ArtifactTab />}
            {inspectorTab === 'preview' && <FilePreview />}
            {inspectorTab === 'rigs' && <RigsTab />}
          </div>
          <ResizeHandle side="left" value={inspectorWidth} min={320} max={720} label="Resize inspector" onChange={setInspectorWidth} />
        </>
      )}
    </aside>
  )
}
