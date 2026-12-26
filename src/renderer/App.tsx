import { useEffect } from 'react'
import { getApi } from './lib/api'
import { Titlebar } from './components/Titlebar'
import { Sidebar } from './components/Sidebar'
import { Timeline } from './components/Timeline'
import { BtwPanel } from './components/Timeline/BtwPanel'
import { ReviewChangesBar } from './components/Timeline/ReviewChangesBar'
import { QueueTray } from './components/Timeline/QueueTray'
import { Composer } from './components/Composer'
import { Inspector } from './components/Inspector'
import { TerminalDrawer } from './components/TerminalDrawer'
import { CommandPalette } from './components/CommandPalette'
import { SettingsModal } from './components/SettingsModal'
import { useDataStore } from './store/data'
import { useRigsStore } from './store/rigs'
import { useAgentStore } from './store/agent'
import { useUIStore } from './store/ui'

export default function App() {
  const initialize = useDataStore((state) => state.initialize)
  const activeConversationId = useDataStore((state) => state.activeConversationId)
  const initializeRigs = useRigsStore((state) => state.initialize)
  const initializeAgent = useAgentStore((state) => state.initialize)
  const loadChanges = useAgentStore((state) => state.loadChanges)
  const setMcpCounts = useUIStore((state) => state.setMcpCounts)

  useEffect(() => {
    void initialize()
    void initializeRigs()
    initializeAgent()
    const syncMcp = () => {
      void getApi()?.mcp.list().then((servers) => {
        if (!servers) return
        const connected = servers.filter((s) => s.status === 'connected').length
        setMcpCounts(connected, servers.length)
      }).catch(() => undefined)
    }
    syncMcp()
    const timer = window.setInterval(syncMcp, 15_000)
    return () => window.clearInterval(timer)
  }, [initialize, initializeRigs, initializeAgent, setMcpCounts])

  useEffect(() => {
    void loadChanges(activeConversationId)
  }, [activeConversationId, loadChanges])

  useEffect(() => {
    const api = getApi()
    const saved = Number(window.localStorage.getItem('guallera:zoom'))
    if (api && Number.isFinite(saved) && saved >= 0.6 && saved <= 2.2) {
      api.window.setZoomFactor(saved)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey
      if (!mod) return
      const key = event.key.toLowerCase()
      if (api && (event.key === '+' || event.key === '=')) {
        event.preventDefault()
        window.localStorage.setItem('guallera:zoom', String(api.window.zoomIn()))
        return
      }
      if (api && (event.key === '-' || event.key === '_')) {
        event.preventDefault()
        window.localStorage.setItem('guallera:zoom', String(api.window.zoomOut()))
        return
      }
      if (api && event.key === '0') {
        event.preventDefault()
        window.localStorage.setItem('guallera:zoom', String(api.window.resetZoom()))
        return
      }
      if (key === 'b' && !event.shiftKey) {
        event.preventDefault()
        useUIStore.getState().togglePane('sidebar')
        return
      }
      if ((key === 'j' && !event.shiftKey) || event.key === '`') {
        event.preventDefault()
        useUIStore.getState().togglePane('terminal')
        return
      }
      if (event.key === '.' && !event.shiftKey) {
        event.preventDefault()
        useUIStore.getState().togglePane('inspector')
        return
      }
      if (key === 'n' && !event.shiftKey) {
        event.preventDefault()
        void useDataStore.getState().createConversation()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="workspace-column">
        <Titlebar />
        <div className="workspace-stage">
          <main className="center-pane">
            <Timeline />
            <BtwPanel />
            <ReviewChangesBar />
            <QueueTray />
            <Composer />
          </main>
          <Inspector />
        </div>
        <TerminalDrawer />
      </div>
      <CommandPalette />
      <SettingsModal />
    </div>
  )
}
