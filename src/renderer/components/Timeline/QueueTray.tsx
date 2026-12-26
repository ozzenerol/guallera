import { CornerDownLeft, ListOrdered, Pencil, X, Zap } from 'lucide-react'
import { useAgentStore } from '../../store/agent'
import { useDataStore } from '../../store/data'
import { useUIStore } from '../../store/ui'

export function QueueTray() {
  const activeConversationId = useDataStore((state) => state.activeConversationId)
  const queuedMessages = useAgentStore((state) => state.queuedMessages)
  const removeQueued = useAgentStore((state) => state.removeQueued)
  const sendNowQueued = useAgentStore((state) => state.sendNowQueued)
  const injectComposerText = useUIStore((state) => state.injectComposerText)

  if (!activeConversationId) return null
  const items = queuedMessages.filter((item) => item.conversationId === activeConversationId)
  if (items.length === 0) return null

  return (
    <div className="queue-tray-dock">
      <div className="queue-tray" role="region" aria-label="Queued messages">
        <div className="queue-tray-header">
          <span className="queue-tray-title">
            <ListOrdered size={12} strokeWidth={1.85} />
            <span>Queued · {items.length}</span>
          </span>
          <span className="queue-tray-hint">
            Runs automatically when turn finishes · <kbd>Ctrl+Enter</kbd> to send now
          </span>
        </div>

        <div className="queue-tray-list">
          {items.map((item, idx) => (
            <div className="queue-item" key={item.id}>
              <span className="queue-item-index">{idx + 1}</span>
              <span className="queue-item-text" title={item.text}>
                {item.text || (item.images.length > 0 ? `[${item.images.length} image${item.images.length > 1 ? 's' : ''}]` : '')}
              </span>
              {item.images.length > 0 && item.text && (
                <span className="queue-item-badge">+{item.images.length} img</span>
              )}
              <div className="queue-item-actions">
                <button
                  type="button"
                  className="queue-item-send-now"
                  onClick={() => void sendNowQueued(item.id)}
                  title={idx === 0 ? 'Interrupt and send now (Ctrl+Enter)' : 'Interrupt and send now'}
                >
                  <Zap size={11} strokeWidth={2} />
                  <span>Send now</span>
                  {idx === 0 && <CornerDownLeft size={10} strokeWidth={2} className="queue-kbd-icon" />}
                </button>
                <button
                  type="button"
                  className="queue-item-icon-btn"
                  onClick={() => {
                    injectComposerText(item.text)
                    removeQueued(item.id)
                  }}
                  title="Edit in composer"
                  aria-label="Edit queued message"
                >
                  <Pencil size={11} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  className="queue-item-icon-btn"
                  onClick={() => removeQueued(item.id)}
                  title="Remove from queue"
                  aria-label="Remove queued message"
                >
                  <X size={12} strokeWidth={1.85} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
