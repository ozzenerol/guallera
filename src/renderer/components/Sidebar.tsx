import { useEffect, useMemo, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import {
  Archive,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  LoaderCircle,
  MessageSquare,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import type { Conversation, FileTreeEntry } from '../../shared/types'
import { treeKey, useDataStore } from '../store/data'
import { useUIStore } from '../store/ui'
import { cn, formatRelativeTime } from '../lib/utils'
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
    return <div className="tree-loading" style={{ paddingLeft: 8 + depth * 12 }}>Loading files...</div>
  }
  if (visibleEntries.length === 0) {
    return <div className="tree-empty" style={{ paddingLeft: 8 + depth * 12 }}>{query ? 'No matching files' : 'Empty folder'}</div>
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
                {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                {isExpanded ? <FolderOpen size={14} /> : <Folder size={14} />}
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
            style={{ paddingLeft: 24 + depth * 12 }}
            onClick={() => openFile(entry)}
            title={entry.relativePath}
          >
            <FileCode2 size={14} />
            <span className="tree-name">{entry.name}</span>
          </button>
        )
      })}
    </div>
  )
}

function ConversationRow({ conversation, active, sending, onSelect }: {
  conversation: Conversation
  active: boolean
  sending: boolean
  onSelect: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(conversation.title)
  const renameConversation = useDataStore((state) => state.renameConversation)
  const setPinned = useDataStore((state) => state.setPinned)
  const setArchived = useDataStore((state) => state.setArchived)
  const removeConversation = useDataStore((state) => state.removeConversation)

  useEffect(() => setTitle(conversation.title), [conversation.title])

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
      className={cn('conversation-row', active && 'is-active')}
      onClick={onSelect}
      onDoubleClick={() => {
        setTitle(conversation.title)
        setRenaming(true)
      }}
    >
      <div className="conversation-row-main">
        <span className="conversation-status">
          {active && sending
            ? <LoaderCircle className="spin" size={12} strokeWidth={1.75} />
            : <span className={cn('conversation-dot', active && 'is-active')} />}
        </span>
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
          <span className="conversation-title">{conversation.title}</span>
        )}
        <span className="conversation-time">{formatRelativeTime(conversation.updatedAt)}</span>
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
    </div>
  )
}

export function Sidebar() {
  const sidebarOpen = useUIStore((state) => state.sidebarOpen)
  const sidebarWidth = useUIStore((state) => state.sidebarWidth)
  const sidebarTab = useUIStore((state) => state.sidebarTab)
  const search = useUIStore((state) => state.sidebarSearch)
  const setSidebarWidth = useUIStore((state) => state.setSidebarWidth)
  const setSidebarTab = useUIStore((state) => state.setSidebarTab)
  const setSidebarSearch = useUIStore((state) => state.setSidebarSearch)
  const workspaces = useDataStore((state) => state.workspaces)
  const activeWorkspaceId = useDataStore((state) => state.activeWorkspaceId)
  const conversations = useDataStore((state) => state.conversations)
  const activeConversationId = useDataStore((state) => state.activeConversationId)
  const selectConversation = useDataStore((state) => state.selectConversation)
  const createConversation = useDataStore((state) => state.createConversation)
  const createWorkspace = useDataStore((state) => state.createWorkspace)
  const isSending = useUIStore((state) => state.isSending)
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId)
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

  return (
    <aside className={cn('sidebar', !sidebarOpen && 'is-collapsed')} style={{ width: sidebarOpen ? sidebarWidth : 0 }}>
      {sidebarOpen && (
        <>
          <div className="sidebar-inner">
            <div className="sidebar-top">
              <button type="button" className="new-conversation" disabled={!activeWorkspaceId} onClick={() => void createConversation()}>
                <Plus size={14} strokeWidth={1.75} />
                <span>New conversation</span>
                <kbd>Ctrl K</kbd>
              </button>
              {!activeWorkspaceId && (
                <button type="button" className="workspace-empty-action" onClick={() => void createWorkspace()}>Choose a workspace</button>
              )}
              <form className="sidebar-search" onSubmit={submitSearch}>
                <Search size={14} strokeWidth={1.75} />
                <input
                  value={search}
                  onChange={(event) => setSidebarSearch(event.target.value)}
                  placeholder={sidebarTab === 'chats' ? 'Filter conversations' : 'Filter files'}
                  aria-label="Filter sidebar"
                />
                {search && <button type="button" onClick={() => setSidebarSearch('')} aria-label="Clear filter"><X size={13} /></button>}
              </form>
              <div className="segmented-control" role="tablist" aria-label="Sidebar view">
                <button type="button" role="tab" aria-selected={sidebarTab === 'chats'} className={sidebarTab === 'chats' ? 'is-active' : ''} onClick={() => setSidebarTab('chats')}>Chats</button>
                <button type="button" role="tab" aria-selected={sidebarTab === 'files'} className={sidebarTab === 'files' ? 'is-active' : ''} onClick={() => setSidebarTab('files')}>Files</button>
              </div>
            </div>
            <div className="sidebar-scroll">
              {sidebarTab === 'chats' ? (
                <div className="conversation-groups">
                  {pinned.length > 0 && (
                    <section className="conversation-section">
                      <div className="section-label"><Pin size={12} />Pinned</div>
                      {pinned.map((conversation) => (
                        <ConversationRow
                          key={conversation.id}
                          conversation={conversation}
                          active={conversation.id === activeConversationId}
                          sending={isSending}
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
                            sending={isSending}
                            onSelect={() => void selectConversation(conversation.id)}
                          />
                        ))}
                      </section>
                    )
                  })}
                  {archived.length > 0 && (
                    <section className="conversation-section">
                      <div className="section-label"><Archive size={12} />Archived</div>
                      {archived.map((conversation) => (
                        <ConversationRow
                          key={conversation.id}
                          conversation={conversation}
                          active={conversation.id === activeConversationId}
                          sending={isSending}
                          onSelect={() => void selectConversation(conversation.id)}
                        />
                      ))}
                    </section>
                  )}
                  {visibleConversations.length === 0 && archived.length === 0 && (
                    <div className="sidebar-empty">
                      <MessageSquare size={18} strokeWidth={1.5} />
                      <span>{query ? 'No conversations match' : 'No conversations yet'}</span>
                      <small>Start a new conversation to begin.</small>
                    </div>
                  )}
                </div>
              ) : activeWorkspaceId ? (
                <div className="file-tree">
                  <div className="file-tree-root" title={workspace?.rootPath}>{workspace?.name || 'Workspace'}</div>
                  <FileTreeBranch workspaceId={activeWorkspaceId} query={query} />
                </div>
              ) : (
                <div className="sidebar-empty"><Folder size={18} /><span>Select a workspace</span></div>
              )}
            </div>
            {workspace && <div className="sidebar-footer" title={workspace.rootPath}>{workspace.rootPath}</div>}
          </div>
          <ResizeHandle side="right" value={sidebarWidth} min={200} max={340} label="Resize sidebar" onChange={setSidebarWidth} />
        </>
      )}
    </aside>
  )
}
