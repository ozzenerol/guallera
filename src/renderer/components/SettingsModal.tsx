import { useEffect, useState } from 'react'
import { Cpu, FolderCog, Plug, RefreshCw, Save, Settings, ShieldCheck, Terminal, X } from 'lucide-react'
import type { McpServerStatus, PermissionMode, RoleName } from '../../shared/types'
import { getApi } from '../lib/api'
import { useDataStore } from '../store/data'
import { useRigsStore } from '../store/rigs'
import { useUIStore } from '../store/ui'
import { cn } from '../lib/utils'

type SettingsSection = 'general' | 'rigs' | 'mcp' | 'commands'

const permissionModes: Array<{ value: PermissionMode; label: string; hint: string }> = [
  { value: 'ask', label: 'Ask', hint: 'Confirm file edits and shell commands' },
  { value: 'auto-edit', label: 'Auto-edit', hint: 'Edit files automatically, confirm commands' },
  { value: 'full-auto', label: 'Full auto', hint: 'Approve all workspace tools' },
]

const contextOptions = [
  { value: 32768, label: '32K' },
  { value: 65536, label: '64K' },
  { value: 131072, label: '128K' },
  { value: 204800, label: '200K' },
  { value: 262144, label: '256K' },
]

export function SettingsModal() {
  const open = useUIStore((state) => state.settingsOpen)
  const setOpen = useUIStore((state) => state.setSettingsOpen)
  const section = useUIStore((state) => state.settingsSection)
  const setSection = useUIStore((state) => state.setSettingsSection)
  const setMcpCounts = useUIStore((state) => state.setMcpCounts)
  const openInspector = useUIStore((state) => state.openInspector)
  const permissionMode = useUIStore((state) => state.permissionMode)
  const setPermissionMode = useUIStore((state) => state.setPermissionMode)
  const contextLimit = useUIStore((state) => state.contextLimit)
  const setContextLimit = useUIStore((state) => state.setContextLimit)
  const modelId = useUIStore((state) => state.modelId)
  const setModelId = useUIStore((state) => state.setModelId)

  const activeConversation = useDataStore((state) =>
    state.conversations.find((item) => item.id === state.activeConversationId),
  )
  const updateConversationSettings = useDataStore((state) => state.updateSettings)
  const snapshot = useRigsStore((state) => state.snapshot)
  const updateRigConfig = useRigsStore((state) => state.updateConfig)

  const [basaltEndpoint, setBasaltEndpoint] = useState('http://127.0.0.1:8080')
  const [macEndpoint, setMacEndpoint] = useState('http://192.168.1.158:8000')
  const [macSshTarget, setMacSshTarget] = useState('ozzenerol@192.168.1.158')
  const [macSshKeyPath, setMacSshKeyPath] = useState('~/.ssh/id_ed25519')
  const [searxngUrl, setSearxngUrl] = useState('http://192.168.1.142:8080')
  const [orchestratorRig, setOrchestratorRig] = useState('rig-basalt-01')
  const [workerRig, setWorkerRig] = useState('mac-splash-01')
  const [utilityRig, setUtilityRig] = useState('auto')
  const [savedNote, setSavedNote] = useState<string | null>(null)
  const [customCommands, setCustomCommands] = useState<Array<{ command: string; description: string }>>([])
  const [mcpServers, setMcpServers] = useState<McpServerStatus[]>([])
  const [mcpLoading, setMcpLoading] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === ',') {
        event.preventDefault()
        setOpen(!open)
      } else if (event.key === 'Escape' && open) {
        event.preventDefault()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, setOpen])

  useEffect(() => {
    if (!open) return
    setSavedNote(null)
    if (snapshot?.config) {
      setBasaltEndpoint(snapshot.config.pc.endpoint)
      setMacEndpoint(snapshot.config.mac.endpoint)
      setMacSshTarget(snapshot.config.mac.sshTarget)
      setMacSshKeyPath(snapshot.config.mac.sshKeyPath)
      setSearxngUrl(snapshot.config.searxngUrl ?? 'http://192.168.1.142:8080')
      setOrchestratorRig(snapshot.config.roles.orchestrator.rigId)
      setWorkerRig(snapshot.config.roles.worker.rigId)
      setUtilityRig(snapshot.config.roles.utility.rigId)
    }
    void getApi()?.agent.listCommands().then((items) => {
      if (items) {
        setCustomCommands(items.map((item) => ({ command: item.command, description: item.description })))
      }
    }).catch(() => undefined)
    void getApi()?.mcp.list().then((items) => {
      if (!items) return
      setMcpServers(items)
      setMcpCounts(items.filter((s) => s.status === 'connected').length, items.length)
    }).catch(() => undefined)
  }, [open, snapshot, setMcpCounts])

  if (!open) return null

  const activePermission = activeConversation?.permissionMode ?? permissionMode

  const handlePermissionChange = (mode: PermissionMode) => {
    setPermissionMode(mode)
    if (activeConversation) {
      void updateConversationSettings(activeConversation.id, { permissionMode: mode })
    }
    setSavedNote(`Permission mode set to ${mode}`)
  }

  const saveRigSettings = async () => {
    if (!snapshot?.config) return
    const nextRoles = {
      ...snapshot.config.roles,
      orchestrator: { ...snapshot.config.roles.orchestrator, rigId: orchestratorRig },
      worker: { ...snapshot.config.roles.worker, rigId: workerRig },
      utility: { ...snapshot.config.roles.utility, rigId: utilityRig },
    }
    await updateRigConfig({
      pc: { endpoint: basaltEndpoint.trim() },
      mac: {
        endpoint: macEndpoint.trim(),
        sshTarget: macSshTarget.trim(),
        sshKeyPath: macSshKeyPath.trim(),
      },
      searxngUrl: searxngUrl.trim(),
      roles: nextRoles,
    })
    setSavedNote('Rig configuration saved')
  }

  const rigOptions = [
    { id: 'auto', label: 'Auto (fastest online)' },
    { id: 'rig-basalt-01', label: 'rig-basalt-01 (PC)' },
    { id: 'mac-splash-01', label: 'mac-splash-01 (Mac)' },
    ...(snapshot?.config.endpoints.map((ep) => ({ id: ep.id, label: ep.id })) ?? []),
  ]

  const roleList: Array<{ key: RoleName; label: string; value: string; onChange: (v: string) => void }> = [
    { key: 'orchestrator', label: 'Orchestrator', value: orchestratorRig, onChange: setOrchestratorRig },
    { key: 'worker', label: 'Worker / Subagent', value: workerRig, onChange: setWorkerRig },
    { key: 'utility', label: 'Utility', value: utilityRig, onChange: setUtilityRig },
  ]

  return (
    <div className="palette-backdrop" role="presentation" onClick={() => setOpen(false)}>
      <div className="settings-modal" role="dialog" aria-modal="true" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
        <header className="settings-header">
          <div className="settings-title">
            <Settings size={15} strokeWidth={1.75} />
            <span>Settings</span>
          </div>
          <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Close settings">
            <X size={15} strokeWidth={1.75} />
          </button>
        </header>

        <div className="settings-body">
          <nav className="settings-nav" aria-label="Settings sections">
            <button type="button" className={cn(section === 'general' && 'is-active')} onClick={() => setSection('general')}>
              <ShieldCheck size={14} strokeWidth={1.75} />
              <span>General &amp; Agent</span>
            </button>
            <button type="button" className={cn(section === 'rigs' && 'is-active')} onClick={() => setSection('rigs')}>
              <Cpu size={14} strokeWidth={1.75} />
              <span>Rigs &amp; Routing</span>
            </button>
            <button type="button" className={cn(section === 'mcp' && 'is-active')} onClick={() => setSection('mcp')}>
              <Plug size={14} strokeWidth={1.75} />
              <span>MCP Servers</span>
            </button>
            <button type="button" className={cn(section === 'commands' && 'is-active')} onClick={() => setSection('commands')}>
              <Terminal size={14} strokeWidth={1.75} />
              <span>Commands &amp; Rules</span>
            </button>
          </nav>

          <div className="settings-panel">
            {section === 'general' && (
              <div className="settings-group">
                <h3>Agent Defaults</h3>
                <label className="settings-field">
                  <span>Permission mode</span>
                  <div className="settings-segmented">
                    {permissionModes.map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        className={cn(activePermission === item.value && 'is-active')}
                        onClick={() => handlePermissionChange(item.value)}
                        title={item.hint}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <small>{permissionModes.find((m) => m.value === activePermission)?.hint}</small>
                </label>

                <label className="settings-field">
                  <span>Default model label</span>
                  <input
                    type="text"
                    value={modelId}
                    onChange={(e) => setModelId(e.target.value)}
                    placeholder="NemoChonk-Nano-95B-A7B-Heretic"
                  />
                </label>

                <label className="settings-field">
                  <span>Context meter ceiling</span>
                  <select value={contextLimit} onChange={(e) => setContextLimit(Number(e.target.value))}>
                    {contextOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label} ({opt.value.toLocaleString()} tokens)</option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            {section === 'rigs' && (
              <div className="settings-group">
                <div className="settings-row-head">
                  <h3>Endpoints &amp; SSH</h3>
                  <button
                    type="button"
                    className="settings-link-btn"
                    onClick={() => {
                      setOpen(false)
                      openInspector('rigs')
                    }}
                  >
                    <FolderCog size={13} />
                    <span>Open Rigs Inspector</span>
                  </button>
                </div>

                <label className="settings-field">
                  <span>rig-basalt-01 endpoint</span>
                  <input type="text" value={basaltEndpoint} onChange={(e) => setBasaltEndpoint(e.target.value)} />
                </label>

                <label className="settings-field">
                  <span>mac-splash-01 endpoint</span>
                  <input type="text" value={macEndpoint} onChange={(e) => setMacEndpoint(e.target.value)} />
                </label>

                <div className="settings-two-col">
                  <label className="settings-field">
                    <span>Mac SSH target</span>
                    <input type="text" value={macSshTarget} onChange={(e) => setMacSshTarget(e.target.value)} />
                  </label>
                  <label className="settings-field">
                    <span>Mac SSH key</span>
                    <input type="text" value={macSshKeyPath} onChange={(e) => setMacSshKeyPath(e.target.value)} />
                  </label>
                </div>

                <label className="settings-field">
                  <span>SearXNG search URL</span>
                  <input type="text" value={searxngUrl} onChange={(e) => setSearxngUrl(e.target.value)} placeholder="http://192.168.1.142:8080" />
                </label>

                <h3>Role Routing</h3>
                {roleList.map((role) => (
                  <label className="settings-field" key={role.key}>
                    <span>{role.label}</span>
                    <select value={role.value} onChange={(e) => role.onChange(e.target.value)}>
                      {rigOptions
                        .filter((opt) => role.key === 'utility' || opt.id !== 'auto')
                        .map((opt) => (
                          <option key={opt.id} value={opt.id}>{opt.label}</option>
                        ))}
                    </select>
                  </label>
                ))}

                <div className="settings-actions">
                  <button type="button" className="settings-save-btn" onClick={() => void saveRigSettings()}>
                    <Save size={13} />
                    <span>Save rig settings</span>
                  </button>
                </div>
              </div>
            )}

            {section === 'mcp' && (
              <div className="settings-group">
                <div className="settings-row-head">
                  <h3>MCP Servers</h3>
                  <button
                    type="button"
                    className="settings-link-btn"
                    disabled={mcpLoading}
                    onClick={async () => {
                      setMcpLoading(true)
                      try {
                        const next = await getApi()?.mcp.reload()
                        if (next) {
                          setMcpServers(next)
                          setMcpCounts(next.filter((s) => s.status === 'connected').length, next.length)
                        }
                        setSavedNote('MCP servers reloaded')
                      } finally {
                        setMcpLoading(false)
                      }
                    }}
                  >
                    <RefreshCw size={12} className={cn(mcpLoading && 'spin')} />
                    <span>Reload</span>
                  </button>
                </div>
                <p className="settings-muted">
                  Configured in <code>~/.config/guallera/mcp.json</code> (pre-configured with <code>iris-rag</code> and <code>searxng</code>).
                </p>
                <div className="mcp-server-list">
                  {mcpServers.map((server) => (
                    <div className="mcp-server-card" key={server.id}>
                      <div className="mcp-server-head">
                        <span className={cn(
                          'status-dot',
                          server.status === 'connected' ? 'status-ok' : server.status === 'error' ? 'status-err' : 'status-muted',
                        )} />
                        <strong>{server.id}</strong>
                        <span className="mcp-server-status">{server.status}</span>
                        <button
                          type="button"
                          className="mcp-toggle-btn"
                          disabled={mcpLoading}
                          onClick={async () => {
                            setMcpLoading(true)
                            try {
                              const next = await getApi()?.mcp.toggle(server.id, !server.enabled)
                              if (next) {
                                setMcpServers(next)
                                setMcpCounts(next.filter((s) => s.status === 'connected').length, next.length)
                              }
                            } finally {
                              setMcpLoading(false)
                            }
                          }}
                        >
                          {server.enabled ? 'Disable' : 'Enable'}
                        </button>
                      </div>
                      <code className="mcp-server-cmd">{server.command.join(' ')}</code>
                      {server.error && <div className="mcp-server-error">{server.error}</div>}
                      {server.tools.length > 0 && (
                        <div className="mcp-tool-chips">
                          {server.tools.map((tool) => (
                            <span className="mcp-tool-chip" key={tool.qualifiedName} title={tool.description}>
                              {tool.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {mcpServers.length === 0 && (
                    <p className="settings-muted">No MCP servers configured.</p>
                  )}
                </div>
              </div>
            )}

            {section === 'commands' && (
              <div className="settings-group">
                <h3>Built-in Slash Commands</h3>
                <div className="settings-cmd-list">
                  <div><code>/btw &lt;question&gt;</code><span>Ask a quick ephemeral side question without touching history</span></div>
                  <div><code>/agent &lt;task&gt;</code><span>Delegate a task to a worker subagent</span></div>
                  <div><code>/plan &lt;goal&gt;</code><span>Create a step-by-step plan before editing</span></div>
                  <div><code>/review</code><span>Review uncommitted changes for bugs &amp; edge cases</span></div>
                  <div><code>/compact</code><span>Summarize older turns into a handoff</span></div>
                  <div><code>/new</code> / <code>/clear</code><span>Start a fresh local conversation</span></div>
                  <div><code>/rigs</code><span>Open the Rigs inspector</span></div>
                  <div><code>/settings</code><span>Open this Settings modal</span></div>
                  <div><code>/help</code><span>Insert command reference</span></div>
                </div>

                <h3>Custom Commands &amp; Rules</h3>
                <p className="settings-muted">
                  Custom slash commands load from <code>~/.config/guallera/commands/*.md</code>. Global instructions load from <code>~/.config/guallera/AGENTS.md</code> (falling back to <code>~/.config/opencode/AGENTS.md</code>), plus workspace <code>AGENTS.md</code> and <code>CLAUDE.md</code>.
                </p>
                {customCommands.length > 0 ? (
                  <div className="settings-cmd-list">
                    {customCommands.map((cmd) => (
                      <div key={cmd.command}>
                        <code>{cmd.command}</code>
                        <span>{cmd.description}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="settings-muted">No custom markdown commands found yet.</p>
                )}
              </div>
            )}

            {savedNote && <div className="settings-saved">{savedNote}</div>}
          </div>
        </div>
      </div>
    </div>
  )
}
