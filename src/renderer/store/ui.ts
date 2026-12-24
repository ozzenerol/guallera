import { create } from 'zustand'
import type { PermissionMode } from '../../shared/types'
import { clamp } from '../lib/utils'

export type SidebarTab = 'chats' | 'files'
export type InspectorTab = 'changes' | 'artifact' | 'preview' | 'rigs'
export type PaneName = 'sidebar' | 'terminal' | 'inspector' | 'rigs'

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
  selectedFilePath: string | null
  modelId: string
  permissionMode: PermissionMode
  contextTokens: number
  contextLimit: number
  attachments: ImageAttachment[]
  isSending: boolean
  togglePane: (pane: PaneName) => void
  openInspector: (tab: InspectorTab) => void
  setSidebarOpen: (open: boolean) => void
  setTerminalOpen: (open: boolean) => void
  setInspectorOpen: (open: boolean) => void
  setSidebarWidth: (width: number) => void
  setInspectorWidth: (width: number) => void
  setSidebarTab: (tab: SidebarTab) => void
  setInspectorTab: (tab: InspectorTab) => void
  setSidebarSearch: (search: string) => void
  setCommandOpen: (open: boolean) => void
  setSelectedFilePath: (path: string | null) => void
  setModelId: (modelId: string) => void
  setPermissionMode: (mode: PermissionMode) => void
  setContextTokens: (tokens: number) => void
  setContextLimit: (limit: number) => void
  setAttachments: (attachments: ImageAttachment[]) => void
  addAttachments: (attachments: ImageAttachment[]) => void
  removeAttachment: (id: string) => void
  setSending: (sending: boolean) => void
}

export const useUIStore = create<UIState>((set, get) => ({
  sidebarOpen: true,
  terminalOpen: false,
  inspectorOpen: false,
  sidebarWidth: 256,
  inspectorWidth: 460,
  terminalHeight: 220,
  sidebarTab: 'chats',
  inspectorTab: 'changes',
  sidebarSearch: '',
  commandOpen: false,
  selectedFilePath: null,
  modelId: 'NemoChonk-Nano-95B-A7B-Heretic',
  permissionMode: 'ask',
  contextTokens: 48 * 1024,
  contextLimit: 256 * 1024,
  attachments: [],
  isSending: false,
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
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
  setTerminalOpen: (terminalOpen) => set({ terminalOpen }),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  setSidebarWidth: (width) => set({ sidebarWidth: clamp(width, 200, 340) }),
  setInspectorWidth: (width) => set({ inspectorWidth: clamp(width, 320, 720) }),
  setSidebarTab: (sidebarTab) => set({ sidebarTab, sidebarSearch: '' }),
  setInspectorTab: (inspectorTab) => set({ inspectorOpen: true, inspectorTab }),
  setSidebarSearch: (sidebarSearch) => set({ sidebarSearch }),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setSelectedFilePath: (selectedFilePath) => set({ selectedFilePath }),
  setModelId: (modelId) => set({ modelId }),
  setPermissionMode: (permissionMode) => set({ permissionMode }),
  setContextTokens: (contextTokens) => set({ contextTokens: Math.max(0, contextTokens) }),
  setContextLimit: (contextLimit) => set({ contextLimit: Math.max(1, contextLimit) }),
  setAttachments: (attachments) => set({ attachments }),
  addAttachments: (attachments) => set({ attachments: [...get().attachments, ...attachments] }),
  removeAttachment: (id) => set({ attachments: get().attachments.filter((item) => item.id !== id) }),
  setSending: (isSending) => set({ isSending }),
}))
