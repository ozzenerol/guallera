import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, MouseEvent } from 'react'
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  Cpu,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  LoaderCircle,
  MessageSquare,
  MoreHorizontal,
  PanelLeftClose,
  Pin,
  PinOff,
  Plug,
  Search,
  Settings,
  SquarePen,
  SquareTerminal,
  Trash2,
  X,
} from 'lucide-react'
import type { Conversation, FileTreeEntry, RigTelemetry } from '../../shared/types'
import { treeKey, useDataStore } from '../store/data'
import { useAgentStore } from '../store/agent'
import { useRigsStore } from '../store/rigs'
import { useUIStore } from '../store/ui'
import { cn, formatRelativeTime } from '../lib/utils'
import { copyConversationContent } from '../lib/chatExport'
import { ContextMenu } from './ContextMenu'
import type { ContextMenuItem } from './ContextMenu'
import { GualleraLogo } from './GualleraLogo'
import { ResizeHandle } from './ResizeHandle'

type ConversationGroup = 'today' | 'week' | 'older'

const groupLabels: Record<ConversationGroup, string> = {
  today: 'Today',
  week: 'Previous 7 days',
  older: 'Older',
}

function groupFor(conversation: Conversation): ConversationGroup {
  const date = new Date(conversation.updatedAt)
  if (Number.isNaN(date.getTime())) return 'older'
  const now = new Date()
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  if (date >= startOfToday) return 'today'
  if (now.getTime() - date.getTime() < 7 * 24 * 60 * 60 * 1000) return 'week'
  return 'older'
}

function rigDotClass(rig: RigTelemetry | undefined): string {
  if (!rig) return 'status-muted'
  if (rig.state === 'running') return 'status-ok'
  if (rig.state === 'starting' || rig.state === 'restarting') return 'status-warn'
  if (rig.state === 'error') return 'status-err'
  return 'status-muted'
}

function compactRigText(label: string, rig: RigTelemetry | undefined): string {
  if (!rig) return `${label} --`
  if (rig.state === 'unreachable') return `${label} off`
  if (rig.state === 'stopped') return `${label} idle`
  if (rig.decodeTps > 0) return `${label} ${rig.decodeTps.toFixed(0)} t/s`
  if (rig.memoryTotalGb > 0) return `${label} ${rig.memoryUsedGb.toFixed(0)}/${rig.memoryTotalGb.toFixed(0)}G`
  return `${label} on`
}

function FileTreeBranch({ workspaceId, relativePath = '', depth = 0, query = '' }: {
  workspaceId: string
  relativePath?: string
  depth?: number
  query?: string
}) {
  const key = treeKey(workspaceId, relativePath)
  const entries = useDataStore((state) => state.fileTrees[key])
  const loading = useDataStore((state) => state.fileTreeLoading[key])
  const loadFileTree = useDataStore((state) => state.loadFileTree)
  const openPreview = useDataStore((state) => state.openPreview)
  const activeWorkspaceId = useDataStore((state) => state.activeWorkspaceId)
  const selectedFilePath = useUIStore((state) => state.selectedFilePath)
  const setSelectedFilePath = useUIStore((state) => state.setSelectedFilePath)
  const openInspector = useUIStore((state) => state.openInspector)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (entries === undefined && !loading) void loadFileTree(workspaceId, relativePath)
  }, [entries, loading, loadFileTree, relativePath, workspaceId])

  const visibleEntries = useMemo(() => (entries || []).filter((entry) => {
    if (entry.name === '.git' || entry.name === 'node_modules') return false
    return !query || entry.name.toLowerCase().includes(query.toLowerCase())
  }), [entries, query])

  const toggleDirectory = (entry: FileTreeEntry) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(entry.relativePath)) next.delete(entry.relativePath)
      else next.add(entry.relativePath)
      return next
    })
  }

  const openFile = (entry: FileTreeEntry) => {
    if (activeWorkspaceId !== workspaceId) return
    setSelectedFilePath(entry.relativePath)
    void openPreview(workspaceId, entry.relativePath)
    openInspector('preview')
  }

  if (entries === undefined) {
    return <div className="tree-loading" style={{ paddingLeft: 10 + depth * 12 }}>Loading...</div>
  }
  if (visibleEntries.length === 0) {
    return <div className="tree-empty" style={{ paddingLeft: 10 + depth * 12 }}>{query ? 'No matching files' : 'Empty folder'}</div>
  }

  return (
    <div className="file-tree-branch">
      {visibleEntries.map((entry) => {
        const isExpanded = expanded.has(entry.relativePath)
        if (entry.isDirectory) {
          return (
            <div key={entry.relativePath}>
              <button
                type="button"
                className="tree-row tree-directory"
                style={{ paddingLeft: 8 + depth * 12 }}
                onClick={() => toggleDirectory(entry)}
                aria-expanded={isExpanded}
              >
                {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                {isExpanded ? <FolderOpen size={13} /> : <Folder size={13} />}
                <span className="tree-name">{entry.name}</span>
              </button>
              {isExpanded && (
                <FileTreeBranch
                  workspaceId={workspaceId}
                  relativePath={entry.relativePath}
                  depth={depth + 1}
                  query={query}
                />
              )}
            </div>
          )
        }
        return (
          <button
            type="button"
            key={entry.relativePath}
            className={cn('tree-row tree-file', selectedFilePath === entry.relativePath && 'is-active')}
            style={{ paddingLeft: 22 + depth * 12 }}
            onClick={() => openFile(entry)}
            title={entry.relativePath}
          >
            <FileCode2 size={13} />
            <span className="tree-name">{entry.name}</span>
          </button>
        )
      })}
    </div>
  )
}

function ConversationRow({ conversation, active, running, onSelect }: {
  conversation: Conversation
  active: boolean
  running: boolean
  onSelect: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null)
  const [copiedBadge, setCopiedBadge] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(conversation.title)
  const rowRef = useRef<HTMLDivElement>(null)
  const renameConversation = useDataStore((state) => state.renameConversation)
  const setPinned = useDataStore((state) => state.setPinned)
  const setArchived = useDataStore((state) => state.setArchived)
  const removeConversation = useDataStore((state) => state.removeConversation)

  const handleCopyEntireChat = async (includeThoughtsAndTools: boolean) => {
    setMenuOpen(false)
    const { messages, activeConversationId } = useDataStore.getState()
    const res = await copyConversationContent(conversation, messages, activeConversationId, {
      includeThoughtsAndTools,
    })
    if (res.ok) {
      setCopiedBadge(true)
      window.setTimeout(() => setCopiedBadge(false), 1400)
    }
  }

  const onRowContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (renaming) return
    event.preventDefault()
    event.stopPropagation()
    setMenuOpen(false)
    setCtxMenu({ x: event.clientX, y: event.clientY })
  }

  const rowContextItems: ContextMenuItem[] = [
    {
      id: 'copy-chat',
      label: 'Copy entire chat',
      icon: <Copy size={13} strokeWidth={1.75} />,
      onSelect: () => { void handleCopyEntireChat(false) },
    },
    {
      id: 'copy-chat-full',
      label: 'Copy with thoughts & tools',
      icon: <FileText size={13} strokeWidth={1.75} />,
      onSelect: () => { void handleCopyEntireChat(true) },
    },
    { type: 'separator', id: 'sep-1' },
    {
      id: 'rename',
      label: 'Rename',
      icon: <MessageSquare size={13} strokeWidth={1.75} />,
      onSelect: () => {
        setTitle(conversation.title)
        setRenaming(true)
      },
    },
    {
      id: 'pin',
      label: conversation.pinned ? 'Unpin' : 'Pin',
      icon: conversation.pinned ? <PinOff size={13} strokeWidth={1.75} /> : <Pin size={13} strokeWidth={1.75} />,
      onSelect: () => { void setPinned(conversation.id, !conversation.pinned) },
    },
    {
      id: 'archive',
      label: conversation.archived ? 'Unarchive' : 'Archive',
      icon: <Archive size={13} strokeWidth={1.75} />,
      onSelect: () => { void setArchived(conversation.id, !conversation.archived) },
    },
    { type: 'separator', id: 'sep-2' },
    {
      id: 'delete',
      label: 'Delete',
      icon: <Trash2 size={13} strokeWidth={1.75} />,
      danger: true,
      onSelect: () => {
        if (window.confirm(`Delete “${conversation.title}”?`)) void removeConversation(conversation.id)
      },
    },
  ]

  useEffect(() => setTitle(conversation.title), [conversation.title])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (rowRef.current && !rowRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen])

  const commitRename = () => {
    setRenaming(false)
    const nextTitle = title.trim()
    if (nextTitle && nextTitle !== conversation.title) void renameConversation(conversation.id, nextTitle)
    else setTitle(conversation.title)
  }

  const renameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitRename()
    }
    if (event.key === 'Escape') {
      setTitle(conversation.title)
      setRenaming(false)
    }
  }

  const deleteConversation = () => {
    setMenuOpen(false)
    if (window.confirm(`Delete “${conversation.title}”?`)) void removeConversation(conversation.id)
  }

  return (
    <div
      ref={rowRef}
      className={cn('conversation-row', active && 'is-active', (menuOpen || Boolean(ctxMenu)) && 'has-menu')}
      onClick={onSelect}
      onContextMenu={onRowContextMenu}
      onDoubleClick={() => {
        setTitle(conversation.title)
        setRenaming(true)
      }}
    >
      <div className="conversation-row-main">
        {running && (
          <span className="conversation-status" title="Agent running">
            <LoaderCircle className="spin" size={12} strokeWidth={2} />
          </span>
        )}
        {renaming ? (
          <input
            className="rename-input"
            value={title}
            autoFocus
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={renameKeyDown}
            onBlur={commitRename}
            aria-label="Conversation title"
          />
        ) : (
          <span className="conversation-title" title={conversation.title}>{conversation.title}</span>
        )}
        {copiedBadge
          ? <span className="conversation-copied"><Check size={11} strokeWidth={2.2} />Copied</span>
          : <span className="conversation-time">{formatRelativeTime(conversation.updatedAt)}</span>}
      </div>
      <button
        type="button"
        className="row-menu-button"
        aria-label={`Actions for ${conversation.title}`}
        onClick={(event) => {
          event.stopPropagation()
          setMenuOpen((open) => !open)
        }}
      >
        <MoreHorizontal size={14} strokeWidth={1.75} />
      </button>
      {menuOpen && (
        <div className="conversation-menu" onClick={(event) => event.stopPropagation()}>
          <button type="button" onClick={() => void handleCopyEntireChat(false)}><Copy size={13} />Copy entire chat</button>
          <button type="button" onClick={() => void handleCopyEntireChat(true)}><FileText size={13} />Copy with thoughts &amp; tools</button>
          <button type="button" onClick={() => {
            setMenuOpen(false)
            setTitle(conversation.title)
            setRenaming(true)
          }}><MessageSquare size={13} />Rename</button>
          <button type="button" onClick={() => {
            setMenuOpen(false)
            void setPinned(conversation.id, !conversation.pinned)
          }}>{conversation.pinned ? <PinOff size={13} /> : <Pin size={13} />}{conversation.pinned ? 'Unpin' : 'Pin'}</button>
          <button type="button" onClick={() => {
            setMenuOpen(false)
            void setArchived(conversation.id, !conversation.archived)
          }}><Archive size={13} />{conversation.archived ? 'Unarchive' : 'Archive'}</button>
          <button type="button" className="danger-action" onClick={deleteConversation}><Trash2 size={13} />Delete</button>
        </div>
      )}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={rowContextItems}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  )
}

export function Sidebar() {
  const sidebarOpen = useUIStore((state) => state.sidebarOpen)
  const sidebarWidth = useUIStore((state) => state.sidebarWidth)
  const sidebarTab = useUIStore((state) => state.sidebarTab)
  const search = useUIStore((state) => state.sidebarSearch)
  const terminalOpen = useUIStore((state) => state.terminalOpen)
  const mcpConnectedCount = useUIStore((state) => state.mcpConnectedCount)
  const mcpTotalCount = useUIStore((state) => state.mcpTotalCount)
  const setSidebarWidth = useUIStore((state) => state.setSidebarWidth)
  const setSidebarTab = useUIStore((state) => state.setSidebarTab)
  const setSidebarSearch = useUIStore((state) => state.setSidebarSearch)
  const togglePane = useUIStore((state) => state.togglePane)
  const openInspector = useUIStore((state) => state.openInspector)
  const openSettings = useUIStore((state) => state.openSettings)

  const workspaces = useDataStore((state) => state.workspaces)
  const activeWorkspaceId = useDataStore((state) => state.activeWorkspaceId)
  const conversations = useDataStore((state) => state.conversations)
  const activeConversationId = useDataStore((state) => state.activeConversationId)
  const selectWorkspace = useDataStore((state) => state.selectWorkspace)
  const selectConversation = useDataStore((state) => state.selectConversation)
  const createConversation = useDataStore((state) => state.createConversation)
  const createWorkspace = useDataStore((state) => state.createWorkspace)

  const runningConversationId = useAgentStore((state) => state.runningConversationId)
  const isSending = useUIStore((state) => state.isSending)
  const snapshot = useRigsStore((state) => state.snapshot)

  const [searchOpen, setSearchOpen] = useState(false)
  const [wsMenuOpen, setWsMenuOpen] = useState(false)
  const wsMenuRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const workspace = workspaces.find((item) => item.id === activeWorkspaceId)
  const pc = snapshot?.rigs.find((rig) => rig.rigId === 'rig-basalt-01')
  const mac = snapshot?.rigs.find((rig) => rig.rigId === 'mac-splash-01')

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])

  useEffect(() => {
    if (!wsMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (wsMenuRef.current && !wsMenuRef.current.contains(event.target as Node)) {
        setWsMenuOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [wsMenuOpen])

  const query = search.trim().toLowerCase()
  const visibleConversations = useMemo(() => conversations.filter((conversation) => {
    return !conversation.archived && (!query || conversation.title.toLowerCase().includes(query))
  }), [conversations, query])
  const pinned = visibleConversations.filter((conversation) => conversation.pinned)
  const archived = conversations.filter((conversation) => {
    return conversation.archived && (!query || conversation.title.toLowerCase().includes(query))
  })
  const grouped = useMemo(() => {
    const result: Record<ConversationGroup, Conversation[]> = { today: [], week: [], older: [] }
    visibleConversations.filter((conversation) => !conversation.pinned).forEach((conversation) => {
      result[groupFor(conversation)].push(conversation)
    })
    return result
  }, [visibleConversations])

  const submitSearch = (event: FormEvent) => event.preventDefault()

  const isRowRunning = (id: string) =>
    runningConversationId === id || (isSending && activeConversationId === id)

  return (
    <aside className={cn('sidebar', !sidebarOpen && 'is-collapsed')} style={{ width: sidebarOpen ? sidebarWidth : 0 }}>
      {sidebarOpen && (
        <>
          <div className="sidebar-inner">
            <div className="sidebar-header">
              <div className="sidebar-brand">
                <GualleraLogo size={19} />
                <span className="sidebar-brand-name">Guallera</span>
              </div>
              <div className="sidebar-header-actions">
                <button
                  type="button"
                  className={cn('rail-icon-btn', (searchOpen || Boolean(search)) && 'is-active')}
                  title={sidebarTab === 'chats' ? 'Search conversations' : 'Filter files'}
                  aria-label="Search sidebar"
                  onClick={() => {
                    if (searchOpen && !search) setSearchOpen(false)
                    else setSearchOpen(true)
                  }}
                >
                  <Search size={14} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  className={cn('rail-icon-btn', sidebarTab === 'files' && 'is-active')}
                  title={sidebarTab === 'files' ? 'Show conversations' : 'Browse workspace files'}
                  aria-label="Toggle files view"
                  onClick={() => setSidebarTab(sidebarTab === 'files' ? 'chats' : 'files')}
                >
                  <FolderTree size={14} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  className="rail-icon-btn"
                  title="Collapse sidebar (Ctrl+B)"
                  aria-label="Collapse sidebar"
                  onClick={() => togglePane('sidebar')}
                >
                  <PanelLeftClose size={14} strokeWidth={1.75} />
                </button>
              </div>
            </div>

            <div className="sidebar-actions">
              <button
                type="button"
                className="rail-new-chat"
                disabled={!activeWorkspaceId}
                onClick={() => void createConversation()}
              >
                <SquarePen size={14} strokeWidth={1.85} />
                <span>Start conversation</span>
                <kbd>Ctrl N</kbd>
              </button>

              <div className="ws-switcher-wrap" ref={wsMenuRef}>
                <button
                  type="button"
                  className={cn('ws-switcher', wsMenuOpen && 'is-open')}
                  onClick={() => {
                    if (workspaces.length === 0) void createWorkspace()
                    else setWsMenuOpen((open) => !open)
                  }}
                  title={workspace?.rootPath || 'Choose a workspace'}
                >
                  <Folder size={13} strokeWidth={1.75} />
                  <span className="ws-switcher-name">{workspace?.name || 'Open workspace...'}</span>
                  <ChevronsUpDown size={12} strokeWidth={1.75} className="ws-switcher-chevron" />
                </button>
                {wsMenuOpen && (
                  <div className="ws-switcher-menu">
                    <div className="popover-label">Workspaces</div>
                    {workspaces.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        className={cn(item.id === activeWorkspaceId && 'is-active')}
                        onClick={() => {
                          setWsMenuOpen(false)
                          if (item.id !== activeWorkspaceId) void selectWorkspace(item.id)
                        }}
                      >
                        <Folder size={13} strokeWidth={1.75} />
                        <span className="ws-menu-copy">
                          <strong>{item.name}</strong>
                          <small>{item.rootPath}</small>
                        </span>
                        {item.id === activeWorkspaceId && <Check size={12} className="ws-menu-check" />}
                      </button>
                    ))}
                    <div className="ws-menu-divider" />
                    <button
                      type="button"
                      className="ws-menu-add"
                      onClick={() => {
                        setWsMenuOpen(false)
                        void createWorkspace()
                      }}
                    >
                      <FolderPlus size={13} strokeWidth={1.75} />
                      <span>Open folder...</span>
                    </button>
                  </div>
                )}
              </div>

              {(searchOpen || search.length > 0) && (
                <form className="sidebar-search" onSubmit={submitSearch}>
                  <Search size={12} strokeWidth={1.75} />
                  <input
                    ref={searchInputRef}
                    value={search}
                    onChange={(event) => setSidebarSearch(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        setSidebarSearch('')
                        setSearchOpen(false)
                      }
                    }}
                    placeholder={sidebarTab === 'chats' ? 'Filter conversations...' : 'Filter files...'}
                    aria-label="Filter sidebar"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarSearch('')
                      setSearchOpen(false)
                    }}
                    aria-label="Close filter"
                  >
                    <X size={12} />
                  </button>
                </form>
              )}
            </div>

            <div className="sidebar-scroll">
              {sidebarTab === 'chats' ? (
                <div className="conversation-groups">
                  {pinned.length > 0 && (
                    <section className="conversation-section">
                      <div className="section-label"><Pin size={10} />Pinned<span>{pinned.length}</span></div>
                      {pinned.map((conversation) => (
                        <ConversationRow
                          key={conversation.id}
                          conversation={conversation}
                          active={conversation.id === activeConversationId}
                          running={isRowRunning(conversation.id)}
                          onSelect={() => void selectConversation(conversation.id)}
                        />
                      ))}
                    </section>
                  )}
                  {(Object.keys(groupLabels) as ConversationGroup[]).map((group) => {
                    const items = grouped[group]
                    if (items.length === 0) return null
                    return (
                      <section className="conversation-section" key={group}>
                        <div className="section-label">{groupLabels[group]}<span>{items.length}</span></div>
                        {items.map((conversation) => (
                          <ConversationRow
                            key={conversation.id}
                            conversation={conversation}
                            active={conversation.id === activeConversationId}
                            running={isRowRunning(conversation.id)}
                            onSelect={() => void selectConversation(conversation.id)}
                          />
                        ))}
                      </section>
                    )
                  })}
                  {archived.length > 0 && (
                    <section className="conversation-section">
                      <div className="section-label"><Archive size={10} />Archived<span>{archived.length}</span></div>
                      {archived.map((conversation) => (
                        <ConversationRow
                          key={conversation.id}
                          conversation={conversation}
                          active={conversation.id === activeConversationId}
                          running={isRowRunning(conversation.id)}
                          onSelect={() => void selectConversation(conversation.id)}
                        />
                      ))}
                    </section>
                  )}
                  {visibleConversations.length === 0 && archived.length === 0 && (
                    <div className="sidebar-empty">
                      <MessageSquare size={17} strokeWidth={1.5} />
                      <span>{query ? 'No matching chats' : 'No conversations yet'}</span>
                      <small>Press Ctrl+N to start.</small>
                    </div>
                  )}
                </div>
              ) : activeWorkspaceId ? (
                <div className="file-tree">
                  <div className="section-label">
                    <span>Files</span>
                    <button
                      type="button"
                      className="section-inline-link"
                      onClick={() => setSidebarTab('chats')}
                    >
                      Chats
                    </button>
                  </div>
                  <FileTreeBranch key={activeWorkspaceId} workspaceId={activeWorkspaceId} query={query} />
                </div>
              ) : (
                <div className="sidebar-empty"><Folder size={17} /><span>Select a workspace</span></div>
              )}
            </div>

            <div className="sidebar-dock">
              <button
                type="button"
                className="dock-rigs-row"
                onClick={() => openInspector('rigs')}
                title="Open Local & Mac Rig Manager"
              >
                <Cpu size={12} strokeWidth={1.75} className="dock-rigs-icon" />
                <span className="dock-rig-chip">
                  <span className={cn('status-dot', rigDotClass(pc))} />
                  <span>{compactRigText('PC', pc)}</span>
                </span>
                <span className="dock-sep">·</span>
                <span className="dock-rig-chip">
                  <span className={cn('status-dot', rigDotClass(mac))} />
                  <span>{compactRigText('Mac', mac)}</span>
                </span>
              </button>

              <div className="dock-actions-row">
                <button
                  type="button"
                  className="dock-pill"
                  onClick={() => openSettings('mcp')}
                  title="Manage MCP servers (iris-rag, searxng)"
                >
                  <Plug size={12} strokeWidth={1.75} />
                  <span className={cn('status-dot', mcpConnectedCount > 0 ? 'status-ok' : 'status-muted')} />
                  <span>MCP {mcpConnectedCount}/{mcpTotalCount}</span>
                </button>
                <div className="dock-actions-right">
                  <button
                    type="button"
                    className={cn('rail-icon-btn', terminalOpen && 'is-active')}
                    title="Toggle terminal (Ctrl+J)"
                    aria-label="Toggle terminal"
                    aria-pressed={terminalOpen}
                    onClick={() => togglePane('terminal')}
                  >
                    <SquareTerminal size={14} strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    className="rail-icon-btn"
                    title="Settings (Ctrl+,)"
                    aria-label="Settings"
                    onClick={() => openSettings('general')}
                  >
                    <Settings size={14} strokeWidth={1.75} />
                  </button>
                </div>
              </div>
            </div>
          </div>
          <ResizeHandle side="right" value={sidebarWidth} min={216} max={340} label="Resize sidebar" onChange={setSidebarWidth} />
        </>
      )}
    </aside>
  )
}
