import { useEffect } from 'react'
import { Titlebar } from './components/Titlebar'
import { Sidebar } from './components/Sidebar'
import { Timeline } from './components/Timeline'
import { Composer } from './components/Composer'
import { Inspector } from './components/Inspector'
import { TerminalDrawer } from './components/TerminalDrawer'
import { StatusBar } from './components/StatusBar'
import { CommandPalette } from './components/CommandPalette'
import { useDataStore } from './store/data'
import { useRigsStore } from './store/rigs'

export default function App() {
  const initialize = useDataStore((state) => state.initialize)
  const initializeRigs = useRigsStore((state) => state.initialize)

  useEffect(() => {
    void initialize()
    void initializeRigs()
  }, [initialize, initializeRigs])

  return (
    <div className="app-shell">
      <Titlebar />
      <div className="app-body">
        <Sidebar />
        <main className="center-pane">
          <Timeline />
          <Composer />
        </main>
        <Inspector />
      </div>
      <TerminalDrawer />
      <StatusBar />
      <CommandPalette />
    </div>
  )
}
