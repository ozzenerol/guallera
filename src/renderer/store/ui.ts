import { create } from 'zustand'
import type { PermissionMode } from '../../shared/types'
import { clamp } from '../lib/utils'

export type SidebarTab = 'chats' | 'files'
export type InspectorTab = 'changes' | 'artifact' | 'preview' | 'rigs'
export type PaneName = 'sidebar' | 'terminal' | 'inspector' | 'rigs'
export type SettingsSection = 'general' | 'rigs' | 'mcp' | 'commands'

export interface ImageAttachment {
  id: string
  name: string
  dataUrl: string
}

interface UIState {
  sidebarOpen: boolean
  terminalOpen: boolean
  inspectorOpen: boolean
  sidebarWidth: number
  inspectorWidth: number
  terminalHeight: number
  sidebarTab: SidebarTab
  inspectorTab: InspectorTab
  sidebarSearch: string
  commandOpen: boolean
  settingsOpen: boolean
  settingsSection: SettingsSection
  selectedFilePath: string | null
  selectedChangeId: string | null
  modelId: string
  permissionMode: PermissionMode
  contextTokens: number
  contextLimit: number
  attachments: ImageAttachment[]
  isSending: boolean
  composerDraftOverride: { text: string; nonce: number } | null
  mcpConnectedCount: number
  mcpTotalCount: number
  togglePane: (pane: PaneName) => void
  openInspector: (tab: InspectorTab) => void
  openSettings: (section?: SettingsSection) => void
  setSidebarOpen: (open: boolean) => void
  setTerminalOpen: (open: boolean) => void
  setInspectorOpen: (open: boolean) => void
  setSidebarWidth: (width: number) => void
  setInspectorWidth: (width: number) => void
  setTerminalHeight: (height: number) => void
  setSidebarTab: (tab: SidebarTab) => void
  setInspectorTab: (tab: InspectorTab) => void
  setSidebarSearch: (search: string) => void
  setCommandOpen: (open: boolean) => void
  setSettingsOpen: (open: boolean) => void
  setSettingsSection: (section: SettingsSection) => void
  setSelectedFilePath: (path: string | null) => void
  setSelectedChangeId: (id: string | null) => void
  setModelId: (modelId: string) => void
  setPermissionMode: (mode: PermissionMode) => void
  setContextTokens: (tokens: number) => void
  setContextLimit: (limit: number) => void
  setAttachments: (attachments: ImageAttachment[]) => void
  addAttachments: (attachments: ImageAttachment[]) => void
  removeAttachment: (id: string) => void
  setSending: (sending: boolean) => void
  injectComposerText: (text: string) => void
  setMcpCounts: (connected: number, total: number) => void
}

export const useUIStore = create<UIState>((set, get) => ({
  sidebarOpen: true,
  terminalOpen: false,
  inspectorOpen: false,
  sidebarWidth: 252,
  inspectorWidth: 440,
  terminalHeight: 228,
  sidebarTab: 'chats',
  inspectorTab: 'changes',
  sidebarSearch: '',
  commandOpen: false,
  settingsOpen: false,
  settingsSection: 'general',
  selectedFilePath: null,
  selectedChangeId: null,
  modelId: 'Qwen3.8-FN-NVFP4-DQ6_K',
  permissionMode: 'full-auto',
  contextTokens: 0,
  contextLimit: 256 * 1024,
  attachments: [],
  isSending: false,
  composerDraftOverride: null,
  mcpConnectedCount: 0,
  mcpTotalCount: 0,
  togglePane: (pane) => {
    const state = get()
    if (pane === 'rigs') {
      if (state.inspectorOpen && state.inspectorTab === 'rigs') {
        set({ inspectorOpen: false })
      } else {
        set({ inspectorOpen: true, inspectorTab: 'rigs' })
      }
      return
    }
    if (pane === 'sidebar') set({ sidebarOpen: !state.sidebarOpen })
    if (pane === 'terminal') set({ terminalOpen: !state.terminalOpen })
    if (pane === 'inspector') set({ inspectorOpen: !state.inspectorOpen })
  },
  openInspector: (tab) => set({ inspectorOpen: true, inspectorTab: tab }),
  openSettings: (section) => set({
    settingsOpen: true,
    ...(section ? { settingsSection: section } : {}),
  }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setTerminalOpen: (terminalOpen) => set({ terminalOpen }),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  setSidebarWidth: (width) => set({ sidebarWidth: clamp(width, 200, 340) }),
  setInspectorWidth: (width) => set({ inspectorWidth: clamp(width, 320, 720) }),
  setTerminalHeight: (height) => set({ terminalHeight: clamp(height, 140, 480) }),
  setSidebarTab: (sidebarTab) => set({ sidebarTab, sidebarSearch: '' }),
  setInspectorTab: (inspectorTab) => set({ inspectorOpen: true, inspectorTab }),
  setSidebarSearch: (sidebarSearch) => set({ sidebarSearch }),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  setSelectedFilePath: (selectedFilePath) => set({ selectedFilePath }),
  setSelectedChangeId: (selectedChangeId) => set({ selectedChangeId }),
  setModelId: (modelId) => set({ modelId }),
  setPermissionMode: (permissionMode) => set({ permissionMode }),
  setContextTokens: (contextTokens) => set({ contextTokens: Math.max(0, contextTokens) }),
  setContextLimit: (contextLimit) => set({ contextLimit: Math.max(1, contextLimit) }),
  setAttachments: (attachments) => set({ attachments }),
  addAttachments: (attachments) => set({ attachments: [...get().attachments, ...attachments] }),
  removeAttachment: (id) => set({ attachments: get().attachments.filter((item) => item.id !== id) }),
  setSending: (isSending) => set({ isSending }),
  injectComposerText: (text) => set({ composerDraftOverride: { text, nonce: Date.now() } }),
  setMcpCounts: (mcpConnectedCount, mcpTotalCount) => set({ mcpConnectedCount, mcpTotalCount }),
}))
