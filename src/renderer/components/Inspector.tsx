import { useEffect, useState } from 'react'
import { Check, Copy, Download, FileText, X } from 'lucide-react'
import type { Artifact } from '../../shared/types'
import { getApi } from '../lib/api'
import { useDataStore } from '../store/data'
import { useAgentStore } from '../store/agent'
import type { InspectorTab } from '../store/ui'
import { useUIStore } from '../store/ui'
import { cn } from '../lib/utils'
import { ResizeHandle } from './ResizeHandle'
import { FilePreview } from './Inspector/FilePreview'
import { ChangesTab } from './Inspector/ChangesTab'
import { RigsTab } from './Inspector/RigsTab'
import { Markdown } from './Markdown'

const tabs: Array<{ id: InspectorTab; label: string }> = [
  { id: 'changes', label: 'Changes' },
  { id: 'artifact', label: 'Artifact' },
  { id: 'preview', label: 'Preview' },
  { id: 'rigs', label: 'Rigs' },
]

function ArtifactTab() {
  const activeConversationId = useDataStore((state) => state.activeConversationId)
  const messages = useDataStore((state) => state.messages)
  const [artifacts, setArtifacts] = useState<Artifact[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!activeConversationId) {
      setArtifacts([])
      return
    }
    void getApi()?.artifacts.list(activeConversationId).then((items) => {
      if (items) setArtifacts(items)
    }).catch(() => undefined)
  }, [activeConversationId, messages.length])

  const latestAssistant = [...messages]
    .reverse()
    .find((message) => message.role === 'assistant' && message.content.text.trim().length > 0)

  const activeArtifact = artifacts.find((item) => item.id === selectedId) ?? artifacts[0]
  const displayTitle = activeArtifact?.title || 'Latest assistant output'
  const displayContent = activeArtifact?.content || latestAssistant?.content.text || ''

  const copyContent = () => {
    if (!displayContent) return
    void navigator.clipboard.writeText(displayContent)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  const exportContent = () => {
    if (!displayContent) return
    const filename = `${displayTitle.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}.md`
    void getApi()?.artifacts.exportFile({ title: filename, content: displayContent })
  }

  if (!displayContent) {
    return (
      <div className="inspector-empty">
        <FileText size={20} strokeWidth={1.5} />
        <span>No artifacts yet</span>
        <small>Assistant responses, markdown reports, and Mermaid diagrams render here.</small>
      </div>
    )
  }

  return (
    <div className="artifact-viewer">
      <div className="artifact-toolbar">
        <div className="artifact-title-wrap">
          {artifacts.length > 1 ? (
            <select
              className="artifact-select"
              value={activeArtifact?.id || ''}
              onChange={(event) => setSelectedId(event.target.value)}
            >
              {artifacts.map((item) => (
                <option key={item.id} value={item.id}>{item.title}</option>
              ))}
            </select>
          ) : (
            <span className="artifact-title">{displayTitle}</span>
          )}
        </div>
        <div className="artifact-actions">
          <button type="button" onClick={copyContent} title="Copy markdown">
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button type="button" onClick={exportContent} title="Export markdown file">
            <Download size={12} />
            <span>Export</span>
          </button>
        </div>
      </div>
      <div className="artifact-body">
        <Markdown content={displayContent} />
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
  const setInspectorOpen = useUIStore((state) => state.setInspectorOpen)
  const changesCount = useAgentStore((state) => state.changes.filter((c) => c.changed).length)

  return (
    <aside className={cn('inspector', !inspectorOpen && 'is-collapsed')} style={{ width: inspectorOpen ? inspectorWidth : 0 }}>
      {inspectorOpen && (
        <>
          <div className="inspector-tabs" role="tablist" aria-label="Inspector view">
            <div className="inspector-tab-group">
              {tabs.map((tab) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === tab.id}
                  className={cn(inspectorTab === tab.id && 'is-active')}
                  key={tab.id}
                  onClick={() => setInspectorTab(tab.id)}
                >
                  <span>{tab.label}</span>
                  {tab.id === 'changes' && changesCount > 0 && (
                    <span className="inspector-tab-badge">{changesCount}</span>
                  )}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="inspector-close-btn"
              title="Close inspector (Ctrl+.)"
              aria-label="Close inspector"
              onClick={() => setInspectorOpen(false)}
            >
              <X size={14} strokeWidth={1.75} />
            </button>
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
