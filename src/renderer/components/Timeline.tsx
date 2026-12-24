import { useEffect, useRef } from 'react'
import { MessageSquare } from 'lucide-react'
import { useDataStore } from '../store/data'
import { MessageList } from './Timeline/MessageList'
import type { TimelineMessage } from './Timeline/MessageList'
import { StepStrip } from './Timeline/StepStrip'
import type { StepInfo } from './Timeline/StepStrip'

export function Timeline() {
  const messages = useDataStore((state) => state.messages)
  const activeConversationId = useDataStore((state) => state.activeConversationId)
  const activeWorkspace = useDataStore((state) => state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId))
  const error = useDataStore((state) => state.error)
  const scrollRef = useRef<HTMLDivElement>(null)

  const stickBottomRef = useRef(true)

  const handleScroll = () => {
    const element = scrollRef.current
    if (!element) return
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    stickBottomRef.current = distance < 80
  }

  useEffect(() => {
    stickBottomRef.current = true
  }, [activeConversationId])

  useEffect(() => {
    const element = scrollRef.current
    if (element && stickBottomRef.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [activeConversationId, messages])

  const latestSteps = [...messages].reverse().find((message) => {
    return (message as TimelineMessage & { steps?: StepInfo[] }).steps?.length
  }) as (TimelineMessage & { steps?: StepInfo[] }) | undefined
  const steps = latestSteps?.steps || []

  return (
    <section className="timeline-pane" aria-label="Conversation timeline">
      {steps.length > 0 && <StepStrip steps={steps} />}
      <div className="timeline-scroll" ref={scrollRef} onScroll={handleScroll}>
        <div className="timeline-content">
          {error && <div className="inline-error" role="alert">{error}</div>}
          {messages.length > 0 ? <MessageList messages={messages} /> : (
            <div className="timeline-empty">
              <div className="empty-icon"><MessageSquare size={22} strokeWidth={1.5} /></div>
              <h1>What are you working on?</h1>
              <p>Ask {activeWorkspace?.name || 'your workspace'} to plan, read, edit, or explain code.</p>
              <span>Messages are saved locally in this conversation.</span>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
