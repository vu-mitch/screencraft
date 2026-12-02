import { useEffect, useRef, useState } from 'react'
import { newId } from '../../../shared/defaults'
import type { ClickEvent, SceneSegment, TrackedWindow, ZoomSegment } from '../../../shared/types'
import { formatDuration } from '../format'
import { windowColor, windowLabel } from './windowStyle'

const MIN_SEGMENT = 0.5
const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120]

interface Props {
  duration: number
  time: number
  trim: { start: number; end: number }
  zooms: ZoomSegment[]
  scenes: SceneSegment[]
  windows: TrackedWindow[]
  clicks: ClickEvent[]
  selectedId: string | null
  selectedSceneId: string | null
  onSeek(t: number): void
  onTrim(trim: { start: number; end: number }): void
  onZooms(zooms: ZoomSegment[]): void
  onScenes(scenes: SceneSegment[]): void
  onSelect(id: string | null): void
  onSelectScene(id: string | null): void
}

type Drag =
  | { kind: 'seek' }
  | { kind: 'trim'; edge: 'start' | 'end' }
  | { kind: 'zoom'; edge: 'move' | 'start' | 'end'; startX: number; orig: ZoomSegment }
  /** Boundary between scenes[index - 1] and scenes[index]. */
  | { kind: 'scene'; index: number }

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max)
}

/** Free space around a segment (or a time point) that does not overlap other segments. */
function neighborBounds(zooms: ZoomSegment[], from: number, to: number, excludeId: string | null, duration: number) {
  let prevEnd = 0
  let nextStart = duration
  for (const z of zooms) {
    if (z.id === excludeId) continue
    if (z.end <= from) prevEnd = Math.max(prevEnd, z.end)
    if (z.start >= to) nextStart = Math.min(nextStart, z.start)
  }
  return { prevEnd, nextStart }
}

export function Timeline(props: Props): React.JSX.Element {
  const { duration, time, trim, zooms, scenes, windows, clicks, selectedId, selectedSceneId } = props
  const containerRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const [width, setWidth] = useState(800)

  useEffect(() => {
    const el = containerRef.current!
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const pps = width / Math.max(duration, 0.001)
  const x = (t: number): number => t * pps

  const timeFromClientX = (clientX: number): number => {
    const rect = containerRef.current!.getBoundingClientRect()
    return clamp(((clientX - rect.left) / rect.width) * duration, 0, duration)
  }

  const beginDrag = (e: React.PointerEvent, drag: Drag): void => {
    e.stopPropagation()
    dragRef.current = drag
    containerRef.current!.setPointerCapture(e.pointerId)
    if (drag.kind === 'seek') props.onSeek(timeFromClientX(e.clientX))
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    const drag = dragRef.current
    if (!drag) return
    const t = timeFromClientX(e.clientX)
    switch (drag.kind) {
      case 'seek':
        props.onSeek(t)
        break
      case 'trim':
        props.onTrim(
          drag.edge === 'start'
            ? { start: Math.min(t, trim.end - MIN_SEGMENT), end: trim.end }
            : { start: trim.start, end: Math.max(t, trim.start + MIN_SEGMENT) }
        )
        break
      case 'zoom': {
        const { orig } = drag
        const delta = (e.clientX - drag.startX) / pps
        const { prevEnd, nextStart } = neighborBounds(zooms, orig.start, orig.end, orig.id, duration)
        let { start, end } = orig
        if (drag.edge === 'move') {
          start = clamp(orig.start + delta, prevEnd, nextStart - (orig.end - orig.start))
          end = start + (orig.end - orig.start)
        } else if (drag.edge === 'start') {
          start = clamp(orig.start + delta, prevEnd, orig.end - MIN_SEGMENT)
        } else {
          end = clamp(orig.end + delta, orig.start + MIN_SEGMENT, nextStart)
        }
        props.onZooms(zooms.map((z) => (z.id === orig.id ? { ...z, start, end } : z)))
        break
      }
      case 'scene': {
        const before = scenes[drag.index - 1]
        const after = scenes[drag.index]
        const boundary = clamp(t, before.start + MIN_SEGMENT, after.end - MIN_SEGMENT)
        props.onScenes(
          scenes.map((s, i) =>
            i === drag.index - 1 ? { ...s, end: boundary } : i === drag.index ? { ...s, start: boundary } : s
          )
        )
        break
      }
      default: {
        const exhaustive: never = drag
        throw new Error(`Unhandled drag ${JSON.stringify(exhaustive)}`)
      }
    }
  }

  const endDrag = (): void => {
    dragRef.current = null
  }

  const addZoomAt = (clientX: number): void => {
    const t = timeFromClientX(clientX)
    if (zooms.some((z) => t >= z.start && t <= z.end)) return
    const { nextStart } = neighborBounds(zooms, t, t, null, duration)
    const end = Math.min(t + 2, nextStart)
    if (end - t < MIN_SEGMENT) return
    const seg: ZoomSegment = { id: newId(), start: t, end, scale: 2, mode: 'follow', x: 0.5, y: 0.5 }
    props.onZooms([...zooms, seg].sort((a, b) => a.start - b.start))
    props.onSelect(seg.id)
  }

  const tickStep = TICK_STEPS.find((s) => s * pps >= 70) ?? 300
  const ticks: number[] = []
  for (let t = 0; t <= duration; t += tickStep) ticks.push(t)

  return (
    <div
      className="timeline"
      ref={containerRef}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div className="tl-ruler" onPointerDown={(e) => beginDrag(e, { kind: 'seek' })}>
        {ticks.map((t) => (
          <span key={t} className="tl-tick" style={{ left: x(t) }}>
            {formatDuration(t, tickStep < 1)}
          </span>
        ))}
      </div>

      <div className="tl-track tl-clip" onPointerDown={(e) => beginDrag(e, { kind: 'seek' })}>
        <div className="tl-trimmed" style={{ left: 0, width: x(trim.start) }} />
        <div className="tl-trimmed" style={{ left: x(trim.end), right: 0 }} />
        <div className="tl-clip-body" style={{ left: x(trim.start), width: x(trim.end - trim.start) }}>
          <div className="tl-handle left" onPointerDown={(e) => beginDrag(e, { kind: 'trim', edge: 'start' })} />
          <span className="tl-label">Clip</span>
          <div className="tl-handle right" onPointerDown={(e) => beginDrag(e, { kind: 'trim', edge: 'end' })} />
        </div>
        {clicks.map((c, i) => (
          <span key={i} className="tl-click" style={{ left: x(c.t) }} />
        ))}
      </div>

      {scenes.length > 0 && (
        <div className="tl-track tl-scenes">
          {scenes.map((s, i) => (
            <div
              key={s.id}
              className={`tl-scene ${s.id === selectedSceneId ? 'selected' : ''}`}
              style={{ left: x(s.start), width: x(s.end - s.start), background: windowColor(windows, s.windowId) }}
              onPointerDown={(e) => {
                e.stopPropagation()
                props.onSelectScene(s.id)
              }}
              title={windowLabel(windows, s.windowId)}
            >
              {i > 0 && (
                <div className="tl-handle left" onPointerDown={(e) => beginDrag(e, { kind: 'scene', index: i })} />
              )}
              <span className="tl-label">{windowLabel(windows, s.windowId)}</span>
            </div>
          ))}
        </div>
      )}

      <div
        className="tl-track tl-zooms"
        onPointerDown={() => props.onSelect(null)}
        onDoubleClick={(e) => addZoomAt(e.clientX)}
        title="Doppelklick fügt einen Zoom hinzu"
      >
        {zooms.map((z) => (
          <div
            key={z.id}
            className={`tl-zoom ${z.id === selectedId ? 'selected' : ''}`}
            style={{ left: x(z.start), width: x(z.end - z.start) }}
            onPointerDown={(e) => {
              props.onSelect(z.id)
              beginDrag(e, { kind: 'zoom', edge: 'move', startX: e.clientX, orig: z })
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <div
              className="tl-handle left"
              onPointerDown={(e) => {
                props.onSelect(z.id)
                beginDrag(e, { kind: 'zoom', edge: 'start', startX: e.clientX, orig: z })
              }}
            />
            <span className="tl-label">
              {z.scale.toFixed(1)}× {z.mode === 'follow' ? 'Cursor' : 'Fix'}
            </span>
            <div
              className="tl-handle right"
              onPointerDown={(e) => {
                props.onSelect(z.id)
                beginDrag(e, { kind: 'zoom', edge: 'end', startX: e.clientX, orig: z })
              }}
            />
          </div>
        ))}
      </div>

      <div className="tl-playhead" style={{ left: x(time) }} />
    </div>
  )
}
