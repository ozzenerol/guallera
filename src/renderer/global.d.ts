import type { GualleraAPI } from '../shared/types'

declare global {
  interface Window {
    guallera: GualleraAPI
  }
}

export {}
