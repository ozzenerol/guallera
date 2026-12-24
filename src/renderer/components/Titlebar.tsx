import type { ReactNode } from 'react'
import {
  Cpu,
  FolderGit2,
  Minus,
  PanelLeft,
  PanelRight,
  Square,
  SquareTerminal,
  X,
} from 'lucide-react'
import { getApi } from '../lib/api'
import { useDataStore } from '../store/data'
import { useUIStore } from '../store/ui'
import type { PaneName } from '../store/ui'
import { cn } from '../lib/utils'

function IconToggle({ label, active, onClick, children }: {
  label: string
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className={cn('titlebar-icon', active && 'is-active')}
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export function Titlebar() {
  const workspace = useDataStore((state) => state.workspaces.find((item) => item.id === state.activeWorkspaceId))
  const conversation = useDataStore((state) => state.conversations.find((item) => item.id === state.activeConversationId))
  const messages = useDataStore((state) => state.messages)
  const gitStatus = useDataStore((state) => state.gitStatus)
  const sidebarOpen = useUIStore((state) => state.sidebarOpen)
  const terminalOpen = useUIStore((state) => state.terminalOpen)
  const inspectorOpen = useUIStore((state) => state.inspectorOpen)
  const inspectorTab = useUIStore((state) => state.inspectorTab)
  const modelId = useUIStore((state) => state.modelId)
  const togglePane = useUIStore((state) => state.togglePane)
  const openInspector = useUIStore((state) => state.openInspector)
  const setCommandOpen = useUIStore((state) => state.setCommandOpen)
  const latestAssistant = [...messages].reverse().find((message) => message.role === 'assistant')
  const activeModel = latestAssistant?.modelId || modelId
  const shortModel = activeModel
    .replace('NemoChonk-Nano-', 'NemoChonk-')
    .replace('Muse-Glimmer-', 'Muse-')
  const tokensPerSecond = latestAssistant?.decodeTps
  const toggle = (pane: PaneName) => () => togglePane(pane)

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <button type="button" className="workspace-pill" onClick={() => setCommandOpen(true)} title="Switch workspace">
          <FolderGit2 size={14} strokeWidth={1.75} />
          <span className="workspace-name">{workspace?.name || 'No workspace'}</span>
          <span className="workspace-separator">·</span>
          <span className="workspace-branch">{gitStatus?.branch || 'main'}</span>
          <span
            className={cn('git-dot', gitStatus?.dirty ? 'is-dirty' : 'is-clean')}
            title={gitStatus?.dirty ? 'Uncommitted changes' : 'Working tree clean'}
          />
        </button>
      </div>
      <div className="titlebar-center">
        <button type="button" className="rig-summary" onClick={() => openInspector('rigs')} title="Open rig controls">
          <span className="status-dot status-muted" />
          <Cpu size={13} strokeWidth={1.75} />
          <span>PC</span>
          <span className="rig-summary-model">{shortModel}</span>
          <span className="rig-summary-rate">{tokensPerSecond == null ? '- tok/s' : `${tokensPerSecond.toFixed(1)} tok/s`}</span>
          <span className="rig-summary-rig">{conversation?.orchestratorRig || 'rig-basalt-01'}</span>
        </button>
      </div>
      <div className="titlebar-right">
        <IconToggle label="Toggle sidebar" active={sidebarOpen} onClick={toggle('sidebar')}>
          <PanelLeft size={15} strokeWidth={1.75} />
        </IconToggle>
        <IconToggle label="Toggle terminal" active={terminalOpen} onClick={toggle('terminal')}>
          <SquareTerminal size={15} strokeWidth={1.75} />
        </IconToggle>
        <IconToggle label="Toggle inspector" active={inspectorOpen} onClick={toggle('inspector')}>
          <PanelRight size={15} strokeWidth={1.75} />
        </IconToggle>
        <IconToggle label="Open rigs" active={inspectorOpen && inspectorTab === 'rigs'} onClick={toggle('rigs')}>
          <Cpu size={15} strokeWidth={1.75} />
        </IconToggle>
        <span className="titlebar-divider" />
        <button type="button" className="window-control" title="Minimize" aria-label="Minimize" onClick={() => void getApi()?.window.minimize()}>
          <Minus size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className="window-control" title="Maximize" aria-label="Maximize" onClick={() => void getApi()?.window.toggleMaximize()}>
          <Square size={12} strokeWidth={1.75} />
        </button>
        <button type="button" className="window-control window-close" title="Close" aria-label="Close" onClick={() => void getApi()?.window.close()}>
          <X size={14} strokeWidth={1.75} />
        </button>
      </div>
    </header>
  )
}
