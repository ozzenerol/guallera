import { useMemo } from 'react'
import { FileCode2, FileDiff, RotateCcw } from 'lucide-react'
import type { SnapshotChange } from '../../../shared/types'
import { useAgentStore } from '../../store/agent'
import { useDataStore } from '../../store/data'
import { useUIStore } from '../../store/ui'

function lineDelta(before: string | null, after: string | null): { added: number; removed: number } {
  const beforeLines = before ? before.split('\n') : []
  const afterLines = after ? after.split('\n') : []
  const counts = new Map<string, number>()
  for (const line of beforeLines) {
    counts.set(line, (counts.get(line) ?? 0) + 1)
  }
  let added = 0
  for (const line of afterLines) {
    const remaining = counts.get(line) ?? 0
    if (remaining > 0) {
      counts.set(line, remaining - 1)
    } else {
      added += 1
    }
  }
  let removed = 0
  for (const remaining of counts.values()) {
    removed += remaining
  }
  return { added, removed }
}

function basename(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || filePath
}

export function ReviewChangesBar() {
  const conversationId = useDataStore((state) => state.activeConversationId)
  const changes = useAgentStore((state) => state.changes)
  const revertTurn = useAgentStore((state) => state.revertTurn)
  const openInspector = useUIStore((state) => state.openInspector)
  const setSelectedChangeId = useUIStore((state) => state.setSelectedChangeId)

  const summary = useMemo(() => {
    const active = changes.filter((item) => item.changed)
    if (active.length === 0) return null

    // Keep latest snapshot per file path for clean file pills, sum deltas across unique files.
    const byFile = new Map<string, SnapshotChange>()
    let latestTurn = -1
    for (const item of active) {
      if (item.turnIndex > latestTurn) latestTurn = item.turnIndex
      const prev = byFile.get(item.filePath)
      if (!prev || item.turnIndex >= prev.turnIndex) {
        byFile.set(item.filePath, item)
      }
    }

    const files = Array.from(byFile.values())
    let added = 0
    let removed = 0
    for (const file of files) {
      if (file.encoding === 'utf8') {
        const delta = lineDelta(file.beforeContent, file.afterContent)
        added += delta.added
        removed += delta.removed
      }
    }

    return { files, added, removed, latestTurn }
  }, [changes])

  if (!summary) return null

  const visibleFiles = summary.files.slice(0, 4)
  const overflowCount = Math.max(0, summary.files.length - visibleFiles.length)

  const openFileDiff = (change: SnapshotChange) => {
    setSelectedChangeId(change.id)
    openInspector('changes')
  }

  const handleRevertTurn = () => {
    if (!conversationId || summary.latestTurn < 0) return
    if (window.confirm(`Revert file edits from turn ${summary.latestTurn + 1}?`)) {
      void revertTurn(conversationId, summary.latestTurn)
    }
  }

  return (
    <div className="review-bar-dock">
      <div className="review-bar" role="region" aria-label="Modified files">
        <div className="review-bar-meta">
          <FileDiff size={13} strokeWidth={1.85} className="review-bar-icon" />
          <span className="review-bar-count">
            {summary.files.length} {summary.files.length === 1 ? 'file' : 'files'} changed
          </span>
          {(summary.added > 0 || summary.removed > 0) && (
            <span className="review-bar-stats">
              {summary.added > 0 && <span className="diff-stat-add">+{summary.added}</span>}
              {summary.removed > 0 && <span className="diff-stat-del">-{summary.removed}</span>}
            </span>
          )}
        </div>

        <div className="review-bar-files">
          {visibleFiles.map((file) => (
            <button
              key={file.id}
              type="button"
              className="review-file-chip"
              title={`Inspect diff: ${file.filePath}`}
              onClick={() => openFileDiff(file)}
            >
              <FileCode2 size={11} strokeWidth={1.75} />
              <span>{basename(file.filePath)}</span>
            </button>
          ))}
          {overflowCount > 0 && (
            <button
              type="button"
              className="review-file-chip is-more"
              onClick={() => openInspector('changes')}
            >
              +{overflowCount} more
            </button>
          )}
        </div>

        <div className="review-bar-actions">
          <button
            type="button"
            className="review-bar-btn is-primary"
            onClick={() => {
              if (summary.files[0]) setSelectedChangeId(summary.files[0].id)
              openInspector('changes')
            }}
          >
            Review
          </button>
          <button
            type="button"
            className="review-bar-btn"
            title={`Revert turn ${summary.latestTurn + 1}`}
            aria-label="Revert last turn"
            onClick={handleRevertTurn}
          >
            <RotateCcw size={12} strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </div>
  )
}
