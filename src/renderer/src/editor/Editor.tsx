import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Project } from '../../../shared/types'
import { exportProject } from '../engine/export'
import { buildMotion } from '../engine/motion'
import { PersonMatte } from '../engine/personMatte'
import { frameGeometry, renderFrame } from '../engine/render'
import { formatDuration } from '../format'
import { Inspector } from './Inspector'
import { Timeline } from './Timeline'
import { useProjectHistory } from './useProjectHistory'

const PREVIEW_W = 1920
const PREVIEW_H = 1080
const AUTOSAVE_DELAY_MS = 500

interface Props {
  initial: Project
  onClose(): void
}

type ExportState =
  | { phase: 'idle' }
  | { phase: 'running'; progress: number }
  | { phase: 'done'; path: string }
  | { phase: 'error'; message: string }

function useMediaUrl(dir: string, name: 'screen.mp4' | 'camera.mp4', enabled: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled) return
    let objectUrl: string | null = null
    let cancelled = false
    void window.screencraft.readMedia(dir, name).then((buf) => {
      if (cancelled) return
      objectUrl = URL.createObjectURL(new Blob([buf], { type: 'video/mp4' }))
      setUrl(objectUrl)
    })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [dir, name, enabled])
  return url
}

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) && (target as HTMLInputElement).type !== 'range'
}

export function Editor({ initial, onClose }: Props): React.JSX.Element {
  const { project, update, undo, redo } = useProjectHistory(initial)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null)
  const selectZoom = useCallback((id: string | null) => {
    setSelectedId(id)
    if (id) setSelectedSceneId(null)
  }, [])
  const selectScene = useCallback((id: string | null) => {
    setSelectedSceneId(id)
    if (id) setSelectedId(null)
  }, [])
  const [time, setTime] = useState(initial.trim.start)
  const [playing, setPlaying] = useState(false)
  const [exportState, setExportState] = useState<ExportState>({ phase: 'idle' })
  const exportAbort = useRef<AbortController | null>(null)

  const screenUrl = useMediaUrl(project.dir, 'screen.mp4', true)
  const cameraUrl = useMediaUrl(project.dir, 'camera.mp4', project.hasCamera)
  const screenRef = useRef<HTMLVideoElement>(null)
  const cameraRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const { input, duration, windows, windowSamples } = project
  const smoothing = project.settings.cursor.smoothing
  const motion = useMemo(
    () => buildMotion({ input, duration, windows, windowSamples }, smoothing),
    [input, duration, windows, windowSamples, smoothing]
  )

  const latest = useRef({ project, motion })
  latest.current = { project, motion }

  const matteRef = useRef<PersonMatte | null>(null)
  const needsMatte = project.hasCamera && project.settings.camera.enabled && project.settings.camera.shape === 'cutout'
  useEffect(() => {
    if (!needsMatte) return
    let matte: PersonMatte | null = null
    let cancelled = false
    void PersonMatte.create().then((m) => {
      if (cancelled) m.close()
      else matte = matteRef.current = m
    })
    return () => {
      cancelled = true
      matteRef.current = null
      matte?.close()
    }
  }, [needsMatte])

  const selectedZoom = project.zooms.find((z) => z.id === selectedId) ?? null

  useEffect(() => {
    const id = setTimeout(() => void window.screencraft.saveProject(project), AUTOSAVE_DELAY_MS)
    return () => clearTimeout(id)
  }, [project])

  useEffect(() => {
    const ctx = canvasRef.current!.getContext('2d')!
    let frame = 0
    const loop = (): void => {
      frame = requestAnimationFrame(loop)
      const screen = screenRef.current
      if (!screen || screen.readyState < 2) return
      const { project: p, motion: m } = latest.current
      const t = screen.currentTime
      if (!screen.paused && t >= p.trim.end) {
        screen.pause()
        setPlaying(false)
      }
      const cam = cameraRef.current
      if (cam && cam.readyState >= 2) {
        if (screen.paused) {
          if (!cam.paused) cam.pause()
          if (Math.abs(cam.currentTime - t) > 0.04) cam.currentTime = t
        } else {
          if (cam.paused) void cam.play()
          if (Math.abs(cam.currentTime - t) > 0.15) cam.currentTime = t
        }
      }
      setTime(t)
      const camReady = cam && cam.readyState >= 2 ? cam : null
      const matte = matteRef.current
      renderFrame(ctx, PREVIEW_W, PREVIEW_H, t, p, m, {
        screen,
        camera: camReady,
        cameraMatte:
          camReady && matte ? matte.process(camReady, camReady.videoWidth, camReady.videoHeight, camReady.currentTime) : null,
        cameraWidth: cam?.videoWidth ?? 0,
        cameraHeight: cam?.videoHeight ?? 0
      })
    }
    loop()
    return () => cancelAnimationFrame(frame)
  }, [])

  const seek = useCallback((t: number) => {
    const screen = screenRef.current
    if (screen) screen.currentTime = t
  }, [])

  const togglePlay = useCallback(() => {
    const screen = screenRef.current
    if (!screen) return
    if (screen.paused) {
      const { trim } = latest.current.project
      if (screen.currentTime >= trim.end - 0.05 || screen.currentTime < trim.start) screen.currentTime = trim.start
      void screen.play()
      setPlaying(true)
    } else {
      screen.pause()
      setPlaying(false)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isTypingTarget(e.target)) return
      const mod = e.ctrlKey || e.metaKey
      if (e.code === 'Space') {
        e.preventDefault()
        togglePlay()
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        update((p) => ({ ...p, zooms: p.zooms.filter((z) => z.id !== selectedId) }))
        setSelectedId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay, undo, redo, update, selectedId])

  const onMetadata = (): void => {
    const d = screenRef.current?.duration
    if (!d || !Number.isFinite(d) || Math.abs(d - project.duration) < 0.05) return
    update((p) => ({ ...p, duration: d, trim: { start: Math.min(p.trim.start, d), end: Math.min(p.trim.end, d) } }))
  }

  const onPreviewClick = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    if (!selectedZoom || selectedZoom.mode !== 'fixed') return
    const bounds = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - bounds.left) / bounds.width) * PREVIEW_W
    const py = ((e.clientY - bounds.top) / bounds.height) * PREVIEW_H
    const { rect, source } = frameGeometry(time, project, motion, PREVIEW_W, PREVIEW_H)
    const u = (px - rect.x) / rect.w
    const v = (py - rect.y) / rect.h
    if (u < 0 || u > 1 || v < 0 || v > 1) return
    const x = source.x + u * source.w
    const y = source.y + v * source.h
    update((p) => ({ ...p, zooms: p.zooms.map((z) => (z.id === selectedZoom.id ? { ...z, x, y } : z)) }))
  }

  async function runExport(): Promise<void> {
    if (!screenUrl) return
    screenRef.current?.pause()
    setPlaying(false)
    const abort = new AbortController()
    exportAbort.current = abort
    setExportState({ phase: 'running', progress: 0 })
    try {
      const data = await exportProject(
        project,
        motion,
        { screenUrl, cameraUrl: project.settings.camera.enabled ? cameraUrl : null },
        (progress) => setExportState({ phase: 'running', progress }),
        abort.signal
      )
      const path = await window.screencraft.saveExport(data, project.settings.export.format)
      setExportState(path ? { phase: 'done', path } : { phase: 'idle' })
    } catch (err) {
      setExportState(abort.signal.aborted ? { phase: 'idle' } : { phase: 'error', message: String(err) })
    }
  }

  return (
    <div className="editor">
      <header className="editor-header">
        <button onClick={onClose}>← Zurück</button>
        <div className="muted">{new Date(project.createdAt).toLocaleString('de-DE')}</div>
        <button className="primary" disabled={!screenUrl || exportState.phase === 'running'} onClick={() => void runExport()}>
          Exportieren
        </button>
      </header>

      <div className="editor-body">
        <div className="stage">
          <canvas
            ref={canvasRef}
            width={PREVIEW_W}
            height={PREVIEW_H}
            className={`preview ${selectedZoom?.mode === 'fixed' ? 'picking' : ''}`}
            onClick={onPreviewClick}
          />
          <div className="transport">
            <button className="play" onClick={togglePlay}>{playing ? '❚❚' : '▶'}</button>
            <span className="muted">
              {formatDuration(time, true)} / {formatDuration(project.duration, true)}
            </span>
          </div>
        </div>
        <Inspector
          project={project}
          time={time}
          selectedZoom={selectedZoom}
          selectedScene={project.scenes.find((s) => s.id === selectedSceneId) ?? null}
          update={update}
          onSelectZoom={selectZoom}
          onSelectScene={selectScene}
        />
      </div>

      <Timeline
        duration={project.duration}
        time={time}
        trim={project.trim}
        zooms={project.zooms}
        scenes={project.scenes}
        windows={project.windows}
        clicks={project.input.clicks}
        selectedId={selectedId}
        selectedSceneId={selectedSceneId}
        onSeek={seek}
        onTrim={(trim) => update((p) => ({ ...p, trim }))}
        onZooms={(zooms) => update((p) => ({ ...p, zooms }))}
        onScenes={(scenes) => update((p) => ({ ...p, scenes }))}
        onSelect={selectZoom}
        onSelectScene={selectScene}
      />

      {screenUrl && <video ref={screenRef} src={screenUrl} muted preload="auto" onLoadedMetadata={onMetadata} hidden />}
      {cameraUrl && <video ref={cameraRef} src={cameraUrl} muted preload="auto" hidden />}

      {exportState.phase !== 'idle' && (
        <div className="modal-backdrop">
          <div className="modal">
            {exportState.phase === 'running' && (
              <>
                <h3>Exportiere … {Math.round(exportState.progress * 100)} %</h3>
                <progress value={exportState.progress} max={1} />
                <button onClick={() => exportAbort.current?.abort()}>Abbrechen</button>
              </>
            )}
            {exportState.phase === 'done' && (
              <>
                <h3>Export fertig</h3>
                <p className="muted path">{exportState.path}</p>
                <div className="row">
                  <button onClick={() => void window.screencraft.showInFolder(exportState.path)}>Im Ordner zeigen</button>
                  <button className="primary" onClick={() => setExportState({ phase: 'idle' })}>OK</button>
                </div>
              </>
            )}
            {exportState.phase === 'error' && (
              <>
                <h3>Export fehlgeschlagen</h3>
                <p className="error">{exportState.message}</p>
                <button onClick={() => setExportState({ phase: 'idle' })}>Schließen</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
