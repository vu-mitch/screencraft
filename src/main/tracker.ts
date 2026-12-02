import { screen, type Display } from 'electron'
import { uIOhook } from 'uiohook-napi'
import type { InputTrack, NormRect, WindowSample } from '../shared/types'
import { foregroundWindow, windowBounds, type PhysicalRect } from './win32'

const SAMPLE_HZ = 60
/** Window bounds are sampled on every n-th mouse tick (30 Hz). */
const WINDOW_SAMPLE_EVERY = 2

export interface TrackedHwnd {
  id: string
  hwnd: number
}

export interface TrackingResult {
  track: InputTrack
  windowSamples: WindowSample[]
  elapsed: number
}

export class InputTracker {
  private track: InputTrack = { moves: [], clicks: [] }
  private windowSamples: WindowSample[] = []
  private windows: TrackedHwnd[] = []
  private timer: NodeJS.Timeout | null = null
  private t0 = 0
  private display: Display | null = null
  private physicalDisplay: PhysicalRect | null = null
  private hookStarted = false

  constructor() {
    uIOhook.on('mousedown', (e) => {
      if (!this.timer || !this.display) return
      const p = this.normalize(screen.getCursorScreenPoint())
      this.track.clicks.push({ t: this.now(), x: p.x, y: p.y, button: Number(e.button) })
    })
  }

  start(display: Display, windows: TrackedHwnd[]): void {
    this.stop()
    this.display = display
    this.physicalDisplay = screen.dipToScreenRect(null, display.bounds)
    this.windows = windows
    this.track = { moves: [], clicks: [] }
    this.windowSamples = []
    this.t0 = performance.now()
    let tick = 0
    this.timer = setInterval(() => {
      const t = this.now()
      const p = this.normalize(screen.getCursorScreenPoint())
      this.track.moves.push({ t, x: p.x, y: p.y })
      if (this.windows.length > 0 && tick++ % WINDOW_SAMPLE_EVERY === 0) this.sampleWindows(t)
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
  stop(): TrackingResult {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    return { track: this.track, windowSamples: this.windowSamples, elapsed: this.now() }
  }

  dispose(): void {
    this.stop()
    if (this.hookStarted) uIOhook.stop()
    this.hookStarted = false
  }

  private sampleWindows(t: number): void {
    const fg = foregroundWindow()
    const rects: Record<string, NormRect | null> = {}
    let focused: string | null = null
    for (const w of this.windows) {
      const b = windowBounds(w.hwnd)
      rects[w.id] = b ? this.normalizePhysical(b) : null
      if (w.hwnd === fg) focused = w.id
    }
    this.windowSamples.push({ t, focused, rects })
  }

  private now(): number {
    return (performance.now() - this.t0) / 1000
  }

  private normalize(p: Electron.Point): { x: number; y: number } {
    const b = this.display!.bounds
    return { x: (p.x - b.x) / b.width, y: (p.y - b.y) / b.height }
  }

  /** Clips to the monitor so windows hanging off-screen do not crop beyond the video. */
  private normalizePhysical(r: PhysicalRect): NormRect | null {
    const d = this.physicalDisplay!
    const x0 = Math.max(0, (r.x - d.x) / d.width)
    const y0 = Math.max(0, (r.y - d.y) / d.height)
    const x1 = Math.min(1, (r.x + r.width - d.x) / d.width)
    const y1 = Math.min(1, (r.y + r.height - d.y) / d.height)
    if (x1 - x0 < 0.02 || y1 - y0 < 0.02) return null
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }
}
