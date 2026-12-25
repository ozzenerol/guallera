import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  Cpu,
  Folder,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Plug,
  Plus,
  Search,
  Settings,
  SquareTerminal,
} from 'lucide-react'
import { useDataStore } from '../store/data'
import { useUIStore } from '../store/ui'
import type { PaneName } from '../store/ui'
import { cn } from '../lib/utils'

interface PaletteCommand {
  id: string
  section: string
  label: string
  detail: string
  icon: ReactNode
  active?: boolean
  action: () => void
}

export function CommandPalette() {
  const open = useUIStore((state) => state.commandOpen)
  const setOpen = useUIStore((state) => state.setCommandOpen)
  const openSettings = useUIStore((state) => state.openSettings)
  const togglePane = useUIStore((state) => state.togglePane)
  const workspaces = useDataStore((state) => state.workspaces)
  const activeWorkspaceId = useDataStore((state) => state.activeWorkspaceId)
  const conversations = useDataStore((state) => state.conversations)
  const activeConversationId = useDataStore((state) => state.activeConversationId)
  const selectWorkspace = useDataStore((state) => state.selectWorkspace)
  const selectConversation = useDataStore((state) => state.selectConversation)
  const createConversation = useDataStore((state) => state.createConversation)
  const createWorkspace = useDataStore((state) => state.createWorkspace)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const keyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        const state = useUIStore.getState()
        state.setCommandOpen(!state.commandOpen)
      }
      if (event.key === 'Escape') useUIStore.getState().setCommandOpen(false)
    }
    window.addEventListener('keydown', keyDown)
    return () => window.removeEventListener('keydown', keyDown)
  }, [])

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIndex(0)
      window.setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [open])

  const normalizedQuery = query.trim().toLowerCase()
  const matches = (label: string, detail: string) => !normalizedQuery || `${label} ${detail}`.toLowerCase().includes(normalizedQuery)
  const commands: PaletteCommand[] = []

  workspaces.filter((workspace) => matches(workspace.name, workspace.rootPath)).forEach((workspace) => {
    commands.push({
      id: `workspace-${workspace.id}`,
      section: 'Workspaces',
      label: workspace.name,
      detail: workspace.rootPath,
      icon: <Folder size={15} strokeWidth={1.75} />,
      active: workspace.id === activeWorkspaceId,
      action: () => void selectWorkspace(workspace.id),
    })
  })
  if (matches('New workspace', 'Choose a local directory')) {
    commands.push({
      id: 'workspace-new',
      section: 'Workspaces',
      label: 'New workspace',
      detail: 'Choose a local directory',
      icon: <Plus size={15} strokeWidth={1.75} />,
      action: () => void createWorkspace(),
    })
  }
  if (matches('New conversation', 'Start a fresh chat Ctrl N')) {
    commands.push({
      id: 'conversation-new',
      section: 'Conversations',
      label: 'New conversation',
      detail: 'Ctrl N',
      icon: <Plus size={15} strokeWidth={1.75} />,
      action: () => void createConversation(),
    })
  }
  conversations.filter((conversation) => matches(conversation.title, conversation.id)).forEach((conversation) => {
    commands.push({
      id: `conversation-${conversation.id}`,
      section: 'Conversations',
      label: conversation.title,
      detail: conversation.archived ? 'Archived' : conversation.pinned ? 'Pinned' : 'Conversation',
      icon: <MessageSquare size={15} strokeWidth={1.75} />,
      active: conversation.id === activeConversationId,
      action: () => void selectConversation(conversation.id),
    })
  })
  const panes: Array<{ id: PaneName; label: string; detail: string; icon: ReactNode }> = [
    { id: 'sidebar', label: 'Toggle Sidebar', detail: 'Ctrl B', icon: <PanelLeft size={15} strokeWidth={1.75} /> },
    { id: 'terminal', label: 'Toggle Terminal', detail: 'Ctrl J', icon: <SquareTerminal size={15} strokeWidth={1.75} /> },
    { id: 'inspector', label: 'Toggle Inspector', detail: 'Ctrl .', icon: <PanelRight size={15} strokeWidth={1.75} /> },
    { id: 'rigs', label: 'Open Rigs', detail: 'Inspector', icon: <Cpu size={15} strokeWidth={1.75} /> },
  ]
  panes.filter((pane) => matches(pane.label, `${pane.detail} Pane`)).forEach((pane) => {
    commands.push({
      id: `pane-${pane.id}`,
      section: 'Panes',
      label: pane.label,
      detail: pane.detail,
      icon: pane.icon,
      action: () => togglePane(pane.id),
    })
  })
  if (matches('Open MCP Servers', 'iris-rag searxng tools settings')) {
    commands.push({
      id: 'open-mcp-settings',
      section: 'Panes',
      label: 'MCP Servers (iris-rag, searxng)',
      detail: 'Settings → MCP',
      icon: <Plug size={15} strokeWidth={1.75} />,
      action: () => openSettings('mcp'),
    })
  }
  if (matches('Open Settings', 'Preferences Rigs Commands Ctrl ,')) {
    commands.push({
      id: 'open-settings',
      section: 'Panes',
      label: 'Open Settings',
      detail: 'Ctrl ,',
      icon: <Settings size={15} strokeWidth={1.75} />,
      action: () => openSettings('general'),
    })
  }

  useEffect(() => setActiveIndex(0), [normalizedQuery])

  const run = (command: PaletteCommand) => {
    command.action()
    setOpen(false)
  }

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(commands.length - 1, index + 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(0, index - 1))
    } else if (event.key === 'Enter' && commands[activeIndex]) {
      event.preventDefault()
      run(commands[activeIndex])
    }
  }

  if (!open) return null
  let commandIndex = -1
  const sections = ['Workspaces', 'Conversations', 'Panes']
  return (
    <div className="palette-overlay" onMouseDown={() => setOpen(false)}>
      <div className="command-palette" role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={(event) => event.stopPropagation()}>
        <div className="palette-search">
          <Search size={16} strokeWidth={1.75} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={keyDown}
            placeholder="Search workspaces, conversations, or panes..."
            aria-label="Search commands"
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-results">
          {sections.map((section) => {
            const sectionCommands = commands.filter((command) => command.section === section)
            if (sectionCommands.length === 0) return null
            return (
              <div className="palette-section" key={section}>
                <div className="section-label">{section}</div>
                {sectionCommands.map((command) => {
                  commandIndex += 1
                  const index = commandIndex
                  return (
                    <button
                      type="button"
                      key={command.id}
                      className={cn('palette-command', index === activeIndex && 'is-active')}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => run(command)}
                    >
                      <span className="palette-command-icon">{command.icon}</span>
                      <span className="palette-command-copy"><strong>{command.label}</strong><small>{command.detail}</small></span>
                      {command.active && <span className="selected-dot" />}
                    </button>
                  )
                })}
              </div>
            )
          })}
          {commands.length === 0 && <div className="palette-empty">No matching commands</div>}
        </div>
        <div className="palette-footer"><span>↑↓ navigate</span><span>↵ open</span><span>Ctrl K toggle</span></div>
      </div>
    </div>
  )
}
