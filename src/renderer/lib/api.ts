import type { GualleraAPI } from '../../shared/types'

export function getApi(): GualleraAPI | null {
  if (typeof window === 'undefined') return null
  return (window as Window & { guallera?: GualleraAPI }).guallera ?? null
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'The local IPC request failed.'
}
