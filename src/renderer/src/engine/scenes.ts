import type { NormRect, Project, TrackedWindow, WindowSample } from '../../../shared/types'
import { easeInOutCubic } from './easing'

const GRID_HZ = 30
const TRANSITION = 0.7
export const FULL_RECT: NormRect = { x: 0, y: 0, w: 1, h: 1 }

/** Per-window bounds on a fixed time grid (x, y, w, h per step), gaps filled with the nearest known bounds. */
export type WindowRects = Map<string, Float32Array>

export function buildWindowRects(samples: WindowSample[], windows: TrackedWindow[], duration: number): WindowRects {
  const steps = Math.max(2, Math.ceil(duration * GRID_HZ) + 1)
  const result: WindowRects = new Map()
  for (const win of windows) {
    const firstKnown = samples.find((s) => s.rects[win.id])?.rects[win.id] ?? FULL_RECT
    const grid = new Float32Array(steps * 4)
    let current = firstKnown
    let k = 0
    for (let i = 0; i < steps; i++) {
      const t = i / GRID_HZ
      while (k < samples.length && samples[k].t <= t) {
        current = samples[k].rects[win.id] ?? current
        k++
      }
      grid.set([current.x, current.y, current.w, current.h], i * 4)
    }
    result.set(win.id, grid)
  }
  return result
}

function sampleRect(grid: Float32Array, t: number): NormRect {
  const steps = grid.length / 4
  const f = Math.min(Math.max(t * GRID_HZ, 0), steps - 1)
  const i = Math.floor(f)
  const j = Math.min(i + 1, steps - 1)
  const k = f - i
  const at = (n: number): number => grid[i * 4 + n] + (grid[j * 4 + n] - grid[i * 4 + n]) * k
  return { x: at(0), y: at(1), w: at(2), h: at(3) }
}

function lerpRect(a: NormRect, b: NormRect, f: number): NormRect {
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, w: a.w + (b.w - a.w) * f, h: a.h + (b.h - a.h) * f }
}

function rectFor(windowId: string | null, t: number, rects: WindowRects): NormRect {
  const grid = windowId ? rects.get(windowId) : undefined
  return grid ? sampleRect(grid, t) : FULL_RECT
}

/** Part of the recorded monitor shown at time t, morphing between windows on scene changes. */
export function contentRectAt(t: number, project: Project, rects: WindowRects): NormRect {
  const { scenes } = project
  if (scenes.length === 0) return FULL_RECT
  let index = scenes.findIndex((s) => t < s.end)
  if (index === -1) index = scenes.length - 1
  const scene = scenes[index]
  const target = rectFor(scene.windowId, t, rects)
  const prev = scenes[index - 1]
  const into = (t - scene.start) / TRANSITION
  if (!prev || prev.windowId === scene.windowId || into >= 1) return target
  return lerpRect(rectFor(prev.windowId, t, rects), target, easeInOutCubic(Math.max(0, into)))
}
