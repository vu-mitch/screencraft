import { screen, type Display } from 'electron'
import { uIOhook } from 'uiohook-napi'
import type { InputTrack } from '../shared/types'

const SAMPLE_HZ = 60

export class InputTracker {
  private track: InputTrack = { moves: [], clicks: [] }
  private timer: NodeJS.Timeout | null = null
  private t0 = 0
  private display: Display | null = null
  private hookStarted = false

  constructor() {
    uIOhook.on('mousedown', (e) => {
      if (!this.timer || !this.display) return
      const p = this.normalize(screen.getCursorScreenPoint())
      this.track.clicks.push({ t: this.now(), x: p.x, y: p.y, button: Number(e.button) })
    })
  }

  start(displayId: string): void {
    this.stop()
    this.display =
      screen.getAllDisplays().find((d) => String(d.id) === displayId) ?? screen.getPrimaryDisplay()
    this.track = { moves: [], clicks: [] }
    this.t0 = performance.now()
    this.timer = setInterval(() => {
      const p = this.normalize(screen.getCursorScreenPoint())
      this.track.moves.push({ t: this.now(), x: p.x, y: p.y })
    }, 1000 / SAMPLE_HZ)
    if (!this.hookStarted) {
      try {
        uIOhook.start()
        this.hookStarted = true
      } catch (err) {
        console.error('Global mouse hook unavailable, clicks will not be tracked', err)
      }
    }
  }

  /** Returns the recorded input and how long tracking ran, in seconds. */
  stop(): { track: InputTrack; elapsed: number } {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    return { track: this.track, elapsed: this.now() }
  }

  dispose(): void {
    this.stop()
    if (this.hookStarted) uIOhook.stop()
    this.hookStarted = false
  }

  private now(): number {
    return (performance.now() - this.t0) / 1000
  }

  private normalize(p: Electron.Point): { x: number; y: number } {
    const b = this.display!.bounds
    return { x: (p.x - b.x) / b.width, y: (p.y - b.y) / b.height }
  }
}
