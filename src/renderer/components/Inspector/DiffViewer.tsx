import { useMemo, useState } from 'react'
import { Columns2, List } from 'lucide-react'
import type { SnapshotChange } from '../../../shared/types'
import { diffLines, splitDiffRows } from '../../lib/diff'
import { cn } from '../../lib/utils'

export function DiffViewer({ change }: { change: SnapshotChange }) {
  const [mode, setMode] = useState<'unified' | 'split'>('unified')
  const rows = useMemo(
    () => diffLines(change.beforeContent, change.afterContent),
    [change.beforeContent, change.afterContent],
  )
  if (change.encoding === 'base64') {
    return <div className="diff-binary">Binary file: {change.filePath}</div>
  }
  return (
    <div className="diff-viewer">
      <div className="diff-toolbar">
        <span>{change.filePath}</span>
        <div className="diff-mode" role="group" aria-label="Diff layout">
          <button type="button" className={cn(mode === 'unified' && 'is-active')} onClick={() => setMode('unified')}>
            <List size={12} />Unified
          </button>
          <button type="button" className={cn(mode === 'split' && 'is-active')} onClick={() => setMode('split')}>
            <Columns2 size={12} />Split
          </button>
        </div>
      </div>
      {mode === 'unified' ? (
        <div className="diff-lines" role="table" aria-label={`Unified diff for ${change.filePath}`}>
          {rows.map((row, index) => (
            <div className={cn('diff-line', `diff-${row.type}`)} role="row" key={`${row.type}-${index}`}>
              <span className="diff-line-number">{row.oldLine ?? ''}</span>
              <span className="diff-line-number">{row.newLine ?? ''}</span>
              <span className="diff-sign">{row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '}</span>
              <code>{row.type === 'add' ? row.newText : row.oldText || row.newText}</code>
            </div>
          ))}
        </div>
      ) : (
        <div className="diff-split" role="table" aria-label={`Split diff for ${change.filePath}`}>
          <div className="diff-split-header"><span>Before</span><span>After</span></div>
          {splitDiffRows(rows).map((row, index) => (
            <div className="diff-split-row" role="row" key={index}>
              <DiffCell row={row.left} side="left" />
              <DiffCell row={row.right} side="right" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function DiffCell({ row, side }: { row: ReturnType<typeof diffLines>[number] | null; side: 'left' | 'right' }) {
  if (!row) return <div className="diff-cell diff-empty" />
  const type = side === 'left' ? row.type === 'add' ? 'empty' : row.type : row.type === 'del' ? 'empty' : row.type
  return (
    <div className={cn('diff-cell', `diff-${type}`)}>
      <span className="diff-line-number">{side === 'left' ? row.oldLine : row.newLine}</span>
      <span className="diff-sign">{type === 'add' ? '+' : type === 'del' ? '-' : ' '}</span>
      <code>{side === 'left' ? row.oldText : row.newText}</code>
    </div>
  )
}
