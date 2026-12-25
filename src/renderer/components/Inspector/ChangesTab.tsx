import { useEffect, useMemo } from 'react'
import { FileDiff, GitBranch, RotateCcw } from 'lucide-react'
import { useAgentStore } from '../../store/agent'
import { useDataStore } from '../../store/data'
import { useUIStore } from '../../store/ui'
import { cn } from '../../lib/utils'
import { DiffViewer } from './DiffViewer'

export function ChangesTab() {
  const conversationId = useDataStore((state) => state.activeConversationId)
  const gitStatus = useDataStore((state) => state.gitStatus)
  const changes = useAgentStore((state) => state.changes)
  const loadChanges = useAgentStore((state) => state.loadChanges)
  const revertFile = useAgentStore((state) => state.revertFile)
  const revertTurn = useAgentStore((state) => state.revertTurn)
  const selectedId = useUIStore((state) => state.selectedChangeId)
  const setSelectedId = useUIStore((state) => state.setSelectedChangeId)

  useEffect(() => {
    if (conversationId) void loadChanges(conversationId)
  }, [conversationId, loadChanges])

  const turns = useMemo(() => {
    const grouped = new Map<number, typeof changes>()
    for (const change of changes) {
      const group = grouped.get(change.turnIndex) ?? []
      group.push(change)
      grouped.set(change.turnIndex, group)
    }
    return [...grouped.entries()].sort((left, right) => right[0] - left[0])
  }, [changes])

  const selected = changes.find((change) => change.id === selectedId)
    ?? changes.find((change) => change.changed)
    ?? changes[0]

  useEffect(() => {
    if (!selected && selectedId !== null) setSelectedId(null)
  }, [selected, selectedId])

  return (
    <div className="changes-tab">
      <div className="inspector-context">
        <GitBranch size={13} />
        <span>{gitStatus?.branch || 'No branch'}</span>
        <span className={cn('git-dot', gitStatus?.dirty ? 'is-dirty' : 'is-clean')} />
        <span>{gitStatus?.dirty ? 'Dirty' : 'Clean'}</span>
      </div>
      {changes.length === 0 ? (
        <div className="inspector-empty changes-empty">
          <div className="placeholder-icon"><FileDiff size={22} strokeWidth={1.5} /></div>
          <h2>No file changes</h2>
          <p>Agent file edits and command checkpoints appear here.</p>
        </div>
      ) : (
        <>
          <div className="change-turn-list">
            {turns.map(([turnIndex, files]) => (
              <section className="change-turn" key={turnIndex}>
                <div className="change-turn-header">
                  <span>Turn {turnIndex + 1}</span>
                  <button type="button" onClick={() => conversationId && void revertTurn(conversationId, turnIndex)}>
                    <RotateCcw size={12} />Revert turn
                  </button>
                </div>
                {files.map((change) => (
                  <button
                    type="button"
                    className={cn('change-file-row', selected?.id === change.id && 'is-active')}
                    key={change.id}
                    onClick={() => setSelectedId(change.id)}
                  >
                    <FileDiff size={13} strokeWidth={1.75} />
                    <span>{change.filePath}</span>
                    <span className={cn('change-state', change.changed ? 'is-changed' : 'is-reverted')}>
                      {change.changed ? (change.existedBefore ? 'Modified' : 'Created') : 'Reverted'}
                    </span>
                  </button>
                ))}
              </section>
            ))}
          </div>
          {selected && (
            <div className="change-detail">
              <div className="change-detail-actions">
                <button type="button" onClick={() => conversationId && void revertFile(conversationId, selected.id)}>
                  <RotateCcw size={12} />Revert file
                </button>
              </div>
              <DiffViewer change={selected} />
            </div>
          )}
        </>
      )}
    </div>
  )
}
