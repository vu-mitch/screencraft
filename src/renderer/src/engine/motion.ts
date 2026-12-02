import type { MouseSample, Project } from '../../../shared/types'
import { buildWindowRects, type WindowRects } from './scenes'

const GRID_HZ = 120
const CAMERA_OMEGA = 3.2

export interface Point {
  x: number
  y: number
}

/** Pre-simulated cursor and camera paths on a fixed time grid, so preview and export are deterministic. */
export interface Motion {
  hasCursor: boolean
  cursor: Float32Array
  focus: Float32Array
  windowRects: WindowRects
}

function rawPositionAt(moves: MouseSample[], t: number): Point {
  if (t <= moves[0].t) return moves[0]
  const last = moves[moves.length - 1]
  if (t >= last.t) return last
  let lo = 0
  let hi = moves.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (moves[mid].t <= t) lo = mid
    else hi = mid
  }
  const a = moves[lo]
  const b = moves[hi]
  const f = (t - a.t) / (b.t - a.t || 1)
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }
}

/** Critically damped spring; higher omega follows the target more tightly. */
function simulateSpring(target: Float32Array, omega: number): Float32Array {
  const out = new Float32Array(target.length)
  const dt = 1 / GRID_HZ
  let px = target[0]
  let py = target[1]
  let vx = 0
  let vy = 0
  for (let i = 0; i < target.length; i += 2) {
    vx += (omega * omega * (target[i] - px) - 2 * omega * vx) * dt
    vy += (omega * omega * (target[i + 1] - py) - 2 * omega * vy) * dt
    px += vx * dt
    py += vy * dt
    out[i] = px
    out[i + 1] = py
  }
  return out
}

export function buildMotion(
  project: Pick<Project, 'input' | 'duration' | 'windows' | 'windowSamples'>,
  smoothing: number
): Motion {
  const { input, duration } = project
  const windowRects = buildWindowRects(project.windowSamples, project.windows, duration)
  const steps = Math.max(2, Math.ceil(duration * GRID_HZ) + 1)
  const raw = new Float32Array(steps * 2)
  if (input.moves.length === 0) {
    raw.fill(0.5)
    return { hasCursor: false, cursor: raw, focus: raw, windowRects }
  }
  for (let i = 0; i < steps; i++) {
    const p = rawPositionAt(input.moves, i / GRID_HZ)
    raw[i * 2] = p.x
    raw[i * 2 + 1] = p.y
  }
  const cursorOmega = 60 - smoothing * 50
  const cursor = smoothing <= 0.01 ? raw : simulateSpring(raw, cursorOmega)
  return { hasCursor: true, cursor, focus: simulateSpring(raw, CAMERA_OMEGA), windowRects }
}

export function sampleTrack(track: Float32Array, t: number): Point {
  const steps = track.length / 2
  const f = Math.min(Math.max(t * GRID_HZ, 0), steps - 1)
  const i = Math.floor(f)
  const j = Math.min(i + 1, steps - 1)
  const k = f - i
  return {
    x: track[i * 2] + (track[j * 2] - track[i * 2]) * k,
    y: track[i * 2 + 1] + (track[j * 2 + 1] - track[i * 2 + 1]) * k
  }
}
