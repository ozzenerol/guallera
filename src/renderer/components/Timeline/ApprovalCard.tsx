import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import type { ApprovalDecision, ToolApproval } from '../../../shared/types'
import { useAgentStore } from '../../store/agent'

export function ApprovalCard({ approval }: { approval: ToolApproval }) {
  const [note, setNote] = useState('')
  const respondApproval = useAgentStore((state) => state.respondApproval)
  const pending = approval.status === 'pending'
  const respond = (decision: ApprovalDecision): void => {
    void respondApproval(approval.id, decision, note.trim() || undefined)
  }

  return (
    <div className="approval-card">
      <div className="approval-heading">
        <ShieldCheck size={13} strokeWidth={1.75} />
        <span>Approval required: {approval.name.replaceAll('_', ' ')}</span>
        <span>{approval.status}</span>
      </div>
      <pre className="approval-preview">{approval.preview}</pre>
      {pending ? (
        <>
          <input
            className="approval-note-input"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Note (optional)"
            aria-label="Approval note"
          />
          <div className="approval-actions">
            <button type="button" className="approval-approve" onClick={() => respond('approved')}>Approve</button>
            <button type="button" onClick={() => respond('approved-session')}>Approve for session</button>
            <button type="button" className="approval-reject" onClick={() => respond('rejected')}>Reject</button>
          </div>
        </>
      ) : (
        <div className="approval-resolution">
          {approval.status.replaceAll('-', ' ')}
          {approval.note ? ` · ${approval.note}` : ''}
        </div>
      )}
    </div>
  )
}
