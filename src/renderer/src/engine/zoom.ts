import type { NormRect, ZoomSegment } from '../../../shared/types'
import { easeInOutCubic } from './easing'
import { sampleTrack, type Motion, type Point } from './motion'

const MAX_TRANSITION = 0.8

/** Visible part of the content rect, in coordinates relative to that rect (0..1). */
export interface Viewport {
  x: number
  y: number
  w: number
  h: number
  scale: number
}

function segmentAmount(seg: ZoomSegment, t: number): number {
  if (t < seg.start || t > seg.end) return 0
  const transition = Math.min(MAX_TRANSITION, (seg.end - seg.start) / 2)
  const into = (t - seg.start) / transition
  const out = (seg.end - t) / transition
  return easeInOutCubic(Math.min(1, into, out))
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max)
}

/** `content` is the shown part of the screen; zoom focus points are given in screen coordinates. */
export function viewportAt(t: number, zooms: ZoomSegment[], motion: Motion, content: NormRect): Viewport {
  let active: ZoomSegment | null = null
  let amount = 0
  for (const seg of zooms) {
    const a = segmentAmount(seg, t)
    if (a > amount) {
      amount = a
      active = seg
    }
  }
  if (!active) return { x: 0, y: 0, w: 1, h: 1, scale: 1 }

  const scale = 1 + (active.scale - 1) * amount
  const focus: Point =
    active.mode === 'follow' && motion.hasCursor ? sampleTrack(motion.focus, t) : active
  const fx = (focus.x - content.x) / content.w
  const fy = (focus.y - content.y) / content.h
  const w = 1 / scale
  const h = 1 / scale
  const cx = clamp(fx, w / 2, 1 - w / 2)
  const cy = clamp(fy, h / 2, 1 - h / 2)
  return { x: cx - w / 2, y: cy - h / 2, w, h, scale }
}
