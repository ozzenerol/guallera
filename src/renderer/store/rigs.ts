import { create } from 'zustand'
import type {
  RoleBinding,
  RoleName,
  RigConfig,
  RigConfigPatch,
  RigLifecycleAction,
  RigRuntimeParams,
  RigSnapshot,
} from '../../shared/types'
import { errorMessage, getApi } from '../lib/api'

interface RigsState {
  snapshot: RigSnapshot | null
  initialized: boolean
  error: string | null
  busy: Record<string, boolean>
  initialize: () => Promise<void>
  refresh: () => Promise<void>
  updateConfig: (patch: RigConfigPatch) => Promise<RigConfig | null>
  setRole: (role: RoleName, binding: RoleBinding) => Promise<RigConfig | null>
  lifecycle: (rigId: string, action: RigLifecycleAction) => Promise<string | null>
  applyParams: (rigId: string, params: RigRuntimeParams) => Promise<string | null>
}

let unsubscribe: (() => void) | null = null

export const useRigsStore = create<RigsState>((set, get) => ({
  snapshot: null,
  initialized: false,
  error: null,
  busy: {},

  initialize: async () => {
    if (get().initialized) return
    const api = getApi()
    if (!api) {
      set({ initialized: true, error: 'Electron IPC is unavailable. Open Guallera in the desktop app.' })
      return
    }
    set({ initialized: true, error: null })
    unsubscribe?.()
    unsubscribe = api.rigs.onSnapshot((snapshot) => set({ snapshot, error: null }))
    try {
      const snapshot = await api.rigs.getSnapshot()
      set({ snapshot, error: null })
    } catch (error) {
      set({ error: errorMessage(error) })
    }
  },

  refresh: async () => {
    const api = getApi()
    if (!api) return
    try {
      const snapshot = await api.rigs.getSnapshot()
      set({ snapshot, error: null })
    } catch (error) {
      set({ error: errorMessage(error) })
    }
  },

  updateConfig: async (patch) => {
    const api = getApi()
    if (!api) return null
    set((state) => ({ busy: { ...state.busy, config: true }, error: null }))
    try {
      const config = await api.rigs.updateConfig(patch)
      set((state) => ({
        snapshot: state.snapshot ? { ...state.snapshot, config } : state.snapshot,
        busy: { ...state.busy, config: false },
      }))
      await get().refresh()
      return config
    } catch (error) {
      set((state) => ({ error: errorMessage(error), busy: { ...state.busy, config: false } }))
      return null
    }
  },

  setRole: async (role, binding) => {
    const api = getApi()
    if (!api) return null
    set((state) => ({ busy: { ...state.busy, roles: true }, error: null }))
    try {
      const config = await api.rigs.setRole(role, binding)
      set((state) => ({
        snapshot: state.snapshot ? { ...state.snapshot, config } : state.snapshot,
        busy: { ...state.busy, roles: false },
      }))
      return config
    } catch (error) {
      set((state) => ({ error: errorMessage(error), busy: { ...state.busy, roles: false } }))
      return null
    }
  },

  lifecycle: async (rigId, action) => {
    const api = getApi()
    if (!api) return null
    const key = `lifecycle:${rigId}`
    set((state) => ({ busy: { ...state.busy, [key]: true }, error: null }))
    try {
      const output = await api.rigs.lifecycle(rigId, action)
      set((state) => ({ busy: { ...state.busy, [key]: false } }))
      await get().refresh()
      return output
    } catch (error) {
      set((state) => ({ error: errorMessage(error), busy: { ...state.busy, [key]: false } }))
      return null
    }
  },

  applyParams: async (rigId, params) => {
    const api = getApi()
    if (!api) return null
    const key = `params:${rigId}`
    set((state) => ({ busy: { ...state.busy, [key]: true }, error: null }))
    try {
      const output = await api.rigs.applyParams(rigId, params)
      set((state) => ({ busy: { ...state.busy, [key]: false } }))
      await get().refresh()
      return output
    } catch (error) {
      set((state) => ({ error: errorMessage(error), busy: { ...state.busy, [key]: false } }))
      return null
    }
  },
}))
