/// <reference types="vite/client" />
import type { ScreencraftApi } from '../../shared/types'

declare global {
  interface Window {
    screencraft: ScreencraftApi
  }
}
