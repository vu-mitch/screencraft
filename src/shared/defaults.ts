import type { ClickEvent, ProjectSettings, SceneSegment, TrackedWindow, WindowSample, ZoomSegment } from './types'

export const defaultSettings: ProjectSettings = {
  background: { type: 'gradient', preset: 'sunset' },
  padding: 0.08,
  radius: 14,
  shadow: 0.6,
  cursor: { mode: 'custom', size: 1.6, smoothing: 0.5, clickEffect: true },
  camera: { enabled: true, size: 0.24, position: 'bottom-right', shape: 'circle' },
  export: { resolution: '1080p', fps: 60, format: 'mp4' }
}

/** A cut-out presenter needs more room than a bubble to read as a person. */
export const CUTOUT_SIZE = 0.42

const CLUSTER_GAP = 2.5
const LEAD_IN = 0.6
const HOLD_AFTER = 1.6
const MIN_GAP_BETWEEN_SEGMENTS = 0.8

/** Window switches shorter than this (e.g. passing through Alt+Tab) do not create a scene. */
const MIN_SCENE = 0.8

/**
 * Builds scenes that follow whichever tracked window is in the foreground.
 * Focus on untracked windows (taskbar, other apps) keeps the previous scene.
 */
export function generateScenes(samples: WindowSample[], windows: TrackedWindow[], duration: number): SceneSegment[] {
  if (windows.length === 0) return []
  const tracked = new Set(windows.map((w) => w.id))
  const initial = samples.find((s) => s.focused && tracked.has(s.focused))?.focused ?? windows[0].id

  const runs: { start: number; windowId: string }[] = [{ start: 0, windowId: initial }]
  for (const s of samples) {
    if (!s.focused || !tracked.has(s.focused) || s.focused === runs.at(-1)!.windowId) continue
    runs.push({ start: s.t, windowId: s.focused })
  }

  const scenes: SceneSegment[] = []
  runs.forEach((run, i) => {
    const end = i + 1 < runs.length ? runs[i + 1].start : duration
    const prev = scenes.at(-1)
    if (prev && (end - run.start < MIN_SCENE || prev.windowId === run.windowId)) {
      prev.end = end
      return
    }
    scenes.push({ id: newId(), start: run.start, end, windowId: run.windowId })
  })
  scenes[0].start = 0
  scenes.at(-1)!.end = duration
  return scenes
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10)
}

/** Groups clicks that happen close together into one zoom segment each. */
export function generateAutoZooms(clicks: ClickEvent[], duration: number, scale = 2): ZoomSegment[] {
  const sorted = [...clicks].sort((a, b) => a.t - b.t)
  const clusters: ClickEvent[][] = []
  for (const click of sorted) {
    const last = clusters.at(-1)
    if (last && click.t - last.at(-1)!.t <= CLUSTER_GAP) last.push(click)
    else clusters.push([click])
  }

  const segments: ZoomSegment[] = []
  for (const cluster of clusters) {
    const start = Math.max(0, cluster[0].t - LEAD_IN)
    const end = Math.min(duration, cluster.at(-1)!.t + HOLD_AFTER)
    const prev = segments.at(-1)
    if (prev && start - prev.end < MIN_GAP_BETWEEN_SEGMENTS) {
      prev.end = end
      continue
    }
    if (end - start < 0.5) continue
    segments.push({ id: newId(), start, end, scale, mode: 'follow', x: cluster[0].x, y: cluster[0].y })
  }
  return segments
}
