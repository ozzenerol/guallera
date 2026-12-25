import { useEffect, useState } from 'react'
import type { KeyboardEvent } from 'react'
import {
  FileDiff,
  GitBranch,
  Minus,
  PanelLeft,
  PanelRight,
  Square,
  SquarePen,
  SquareTerminal,
  X,
} from 'lucide-react'
import { getApi } from '../lib/api'
import { useDataStore } from '../store/data'
import { useAgentStore } from '../store/agent'
import { useRigsStore } from '../store/rigs'
import { useUIStore } from '../store/ui'
import { cn } from '../lib/utils'
import { GualleraLogo } from './GualleraLogo'

function liveStatusClass(state: 'running' | 'starting' | 'stopping' | 'restarting' | 'stopped' | 'error' | 'unreachable'): string {
  if (state === 'running') return 'status-ok'
  if (state === 'error') return 'status-err'
  if (state === 'unreachable' || state === 'starting' || state === 'restarting') return 'status-warn'
  return 'status-muted'
}

export function Titlebar() {
  const workspace = useDataStore((state) => state.workspaces.find((item) => item.id === state.activeWorkspaceId))
  const conversation = useDataStore((state) => state.conversations.find((item) => item.id === state.activeConversationId))
  const createConversation = useDataStore((state) => state.createConversation)
  const renameConversation = useDataStore((state) => state.renameConversation)
  const messages = useDataStore((state) => state.messages)
  const gitStatus = useDataStore((state) => state.gitStatus)
  const snapshot = useRigsStore((state) => state.snapshot)
  const changedCount = useAgentStore((state) => state.changes.filter((c) => c.changed).length)

  const sidebarOpen = useUIStore((state) => state.sidebarOpen)
  const terminalOpen = useUIStore((state) => state.terminalOpen)
  const inspectorOpen = useUIStore((state) => state.inspectorOpen)
  const inspectorTab = useUIStore((state) => state.inspectorTab)
  const modelId = useUIStore((state) => state.modelId)
  const togglePane = useUIStore((state) => state.togglePane)
  const openInspector = useUIStore((state) => state.openInspector)
  const setInspectorOpen = useUIStore((state) => state.setInspectorOpen)
  const setCommandOpen = useUIStore((state) => state.setCommandOpen)

  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState(conversation?.title || '')

  useEffect(() => {
    setEditingTitle(false)
    setTitleDraft(conversation?.title || '')
  }, [conversation?.id, conversation?.title])

  const commitTitle = () => {
    setEditingTitle(false)
    if (!conversation) return
    const trimmed = titleDraft.trim()
    if (trimmed && trimmed !== conversation.title) {
      void renameConversation(conversation.id, trimmed)
    } else {
      setTitleDraft(conversation.title)
    }
  }

  const onTitleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitTitle()
    } else if (event.key === 'Escape') {
      setTitleDraft(conversation?.title || '')
      setEditingTitle(false)
    }
  }

  const latestAssistant = [...messages].reverse().find((message) => message.role === 'assistant')
  const orchestrator = snapshot?.config.roles.orchestrator
  const requestedRigId = orchestrator?.rigId && orchestrator.rigId !== 'auto'
    ? orchestrator.rigId
    : conversation?.orchestratorRig
  const automaticRig = orchestrator?.rigId === 'auto'
    ? [...(snapshot?.rigs ?? [])].sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || b.decodeTps - a.decodeTps)[0]
    : undefined
  const activeRig = snapshot?.rigs.find((rig) => rig.rigId === requestedRigId) ?? automaticRig
  const activeModel = activeRig?.activeModel || latestAssistant?.modelId || modelId
  const shortModel = activeModel
    .replace(/^ckpt$/i, 'Qwen4-35B-A3B')
    .replace('NemoChonk-Nano-', 'NemoChonk-')
    .replace('-MXFP8', '')
    .replace('-MXFP4', '')
    .replace('Muse-Glimmer-', 'Muse-')
  const tokensPerSecond = activeRig && activeRig.decodeTps > 0 ? activeRig.decodeTps : latestAssistant?.decodeTps
  const rigLabel = activeRig?.rigId === 'mac-splash-01' ? 'Mac' : activeRig && activeRig.rigId !== 'rig-basalt-01' ? 'Custom' : 'PC'

  const toggleChanges = () => {
    if (inspectorOpen && inspectorTab === 'changes') {
      setInspectorOpen(false)
    } else {
      openInspector('changes')
    }
  }

  return (
    <header className="canvas-header">
      <div className="canvas-header-left">
        {!sidebarOpen && (
          <div className="collapsed-rail-controls">
            <button
              type="button"
              className="titlebar-icon"
              title="Open sidebar (Ctrl+B)"
              aria-label="Open sidebar"
              onClick={() => togglePane('sidebar')}
            >
              <PanelLeft size={15} strokeWidth={1.75} />
            </button>
            <GualleraLogo size={17} />
            <button
              type="button"
              className="titlebar-icon"
              title="New conversation (Ctrl+N)"
              aria-label="New conversation"
              disabled={!workspace}
              onClick={() => void createConversation()}
            >
              <SquarePen size={14} strokeWidth={1.75} />
            </button>
            <span className="titlebar-divider" />
          </div>
        )}

        {conversation ? (
          editingTitle ? (
            <input
              className="canvas-title-input"
              value={titleDraft}
              autoFocus
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={commitTitle}
              onKeyDown={onTitleKeyDown}
              aria-label="Rename conversation"
            />
          ) : (
            <button
              type="button"
              className="canvas-title-btn"
              onClick={() => {
                setTitleDraft(conversation.title)
                setEditingTitle(true)
              }}
              title="Click to rename conversation"
            >
              <span>{conversation.title}</span>
            </button>
          )
        ) : (
          <span className="canvas-title-static">New conversation</span>
        )}

        {workspace && (
          <button
            type="button"
            className="canvas-branch-pill"
            onClick={() => setCommandOpen(true)}
            title="Command palette & workspaces (Ctrl+K)"
          >
            <GitBranch size={11} strokeWidth={1.75} />
            <span>{gitStatus?.branch || 'main'}</span>
            <span
              className={cn('git-dot', gitStatus?.dirty ? 'is-dirty' : 'is-clean')}
              title={gitStatus?.dirty ? 'Uncommitted changes' : 'Working tree clean'}
            />
          </button>
        )}
      </div>

      <div className="canvas-header-right">
        <button
          type="button"
          className="header-model-pill"
          onClick={() => openInspector('rigs')}
          title={`${rigLabel} · ${activeRig?.rigId || requestedRigId || 'rig-basalt-01'} — click to manage rigs`}
        >
          <span className={cn('status-dot', activeRig ? liveStatusClass(activeRig.state) : 'status-muted')} />
          <span className="header-model-name">{shortModel || 'No model'}</span>
          {tokensPerSecond != null && tokensPerSecond > 0 && (
            <span className="header-model-rate">{tokensPerSecond.toFixed(0)} t/s</span>
          )}
        </button>

        <button
          type="button"
          className={cn('header-pill-btn', inspectorOpen && inspectorTab === 'changes' && 'is-active', changedCount > 0 && 'has-changes')}
          onClick={toggleChanges}
          title="Review file changes"
        >
          <FileDiff size={13} strokeWidth={1.75} />
          <span>Changes</span>
          {changedCount > 0 && <span className="header-pill-badge">{changedCount}</span>}
        </button>

        {!sidebarOpen && (
          <button
            type="button"
            className={cn('titlebar-icon', terminalOpen && 'is-active')}
            title="Toggle terminal (Ctrl+J)"
            aria-label="Toggle terminal"
            aria-pressed={terminalOpen}
            onClick={() => togglePane('terminal')}
          >
            <SquareTerminal size={15} strokeWidth={1.75} />
          </button>
        )}

        <button
          type="button"
          className={cn('titlebar-icon', inspectorOpen && 'is-active')}
          title="Toggle inspector (Ctrl+.)"
          aria-label="Toggle inspector"
          aria-pressed={inspectorOpen}
          onClick={() => togglePane('inspector')}
        >
          <PanelRight size={15} strokeWidth={1.75} />
        </button>

        <span className="titlebar-divider" />

        <button type="button" className="window-control" title="Minimize" aria-label="Minimize" onClick={() => void getApi()?.window.minimize()}>
          <Minus size={14} strokeWidth={1.75} />
        </button>
        <button type="button" className="window-control" title="Maximize" aria-label="Maximize" onClick={() => void getApi()?.window.toggleMaximize()}>
          <Square size={11} strokeWidth={1.75} />
        </button>
        <button type="button" className="window-control window-close" title="Close" aria-label="Close" onClick={() => void getApi()?.window.close()}>
          <X size={14} strokeWidth={1.75} />
        </button>
      </div>
    </header>
  )
}
