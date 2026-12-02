import { useCallback, useEffect, useRef, useState } from 'react'
import type { CaptureSource, Project, ProjectSummary, RecordingTarget, WindowSource } from '../../../shared/types'
import { CUTOUT_SIZE } from '../../../shared/defaults'
import { Segmented, Toggle } from '../editor/controls'
import { formatDuration } from '../format'
import { CameraPreview } from './CameraPreview'
import { startRecording, type ActiveRecording } from './recording'

type Phase = 'idle' | 'countdown' | 'recording' | 'processing'

interface Props {
  onOpen(project: Project): void
}

export function Recorder({ onOpen }: Props): React.JSX.Element {
  const [sources, setSources] = useState<CaptureSource[]>([])
  const [sourceId, setSourceId] = useState<string | null>(null)
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [cameraId, setCameraId] = useState<string>('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [countdown, setCountdown] = useState(3)
  const [error, setError] = useState<string | null>(null)
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [mode, setMode] = useState<'screen' | 'windows'>('screen')
  const [windowSources, setWindowSources] = useState<WindowSource[]>([])
  const [selectedWindows, setSelectedWindows] = useState<string[]>([])
  const [cutout, setCutout] = useState(false)
  const activeRef = useRef<ActiveRecording | null>(null)

  const refreshWindows = useCallback(() => {
    void window.screencraft.listWindows().then((list) => {
      setWindowSources(list)
      setSelectedWindows((prev) => prev.filter((id) => list.some((w) => w.id === id)))
    })
  }, [])

  useEffect(() => {
    if (mode === 'windows') refreshWindows()
  }, [mode, refreshWindows])

  const toggleWindow = (id: string): void =>
    setSelectedWindows((prev) => (prev.includes(id) ? prev.filter((w) => w !== id) : [...prev, id]))

  useEffect(() => {
    void window.screencraft.listSources().then((s) => {
      setSources(s)
      setSourceId((prev) => prev ?? s[0]?.id ?? null)
    })
    void window.screencraft.listProjects().then(setProjects)
    void navigator.mediaDevices.enumerateDevices().then((devices) => {
      setCameras(devices.filter((d) => d.kind === 'videoinput'))
    })
  }, [])

  const cutoutRef = useRef(cutout)
  cutoutRef.current = cutout

  useEffect(() => {
    return window.screencraft.onStopRequested(async () => {
      const active = activeRef.current
      if (!active) return
      activeRef.current = null
      setPhase('processing')
      try {
        let project = await active.stop()
        if (project.hasCamera && cutoutRef.current) {
          const camera = project.settings.camera
          project = {
            ...project,
            settings: { ...project.settings, camera: { ...camera, shape: 'cutout', size: Math.max(camera.size, CUTOUT_SIZE) } }
          }
          await window.screencraft.saveProject(project)
        }
        onOpen(project)
      } catch (err) {
        setError(String(err))
        setPhase('idle')
      }
    })
  }, [onOpen])

  const target: RecordingTarget | null =
    mode === 'screen'
      ? sourceId
        ? { kind: 'screen', sourceId }
        : null
      : selectedWindows.length > 0
        ? { kind: 'windows', sourceIds: selectedWindows }
        : null

  async function begin(): Promise<void> {
    if (!target) return
    setError(null)
    setPhase('countdown')
    for (let i = 3; i > 0; i--) {
      setCountdown(i)
      await new Promise((r) => setTimeout(r, 1000))
    }
    try {
      activeRef.current = await startRecording(target, cameraId || null)
      setPhase('recording')
    } catch (err) {
      setError(String(err))
      setPhase('idle')
    }
  }

  async function openProject(dir: string): Promise<void> {
    onOpen(await window.screencraft.loadProject(dir))
  }

  if (phase === 'countdown') return <div className="overlay-number">{countdown}</div>
  if (phase === 'recording')
    return (
      <div className="center-message">
        Aufnahme läuft … Stoppen über die Leiste oben oder mit <kbd>Strg</kbd>+<kbd>Shift</kbd>+<kbd>2</kbd>
      </div>
    )
  if (phase === 'processing') return <div className="center-message">Aufnahme wird verarbeitet …</div>

  return (
    <div className="home">
      <header className="home-header">
        <h1>Screencraft</h1>
        <p>Nimm deinen Bildschirm auf und erhalte automatisch ein poliertes Produktvideo.</p>
      </header>

      <section>
        <h2>1. Was soll aufgenommen werden?</h2>
        <div className="mode-row">
          <Segmented<'screen' | 'windows'>
            value={mode}
            options={[
              { value: 'screen', label: 'Ganzer Bildschirm' },
              { value: 'windows', label: 'Fenster' }
            ]}
            onChange={setMode}
          />
          {mode === 'windows' && (
            <button onClick={refreshWindows} title="Fensterliste aktualisieren">
              ↻ Aktualisieren
            </button>
          )}
        </div>

        {mode === 'screen' ? (
          <div className="source-grid">
            {sources.map((s) => (
              <button
                key={s.id}
                className={`source ${s.id === sourceId ? 'selected' : ''}`}
                onClick={() => setSourceId(s.id)}
              >
                <img src={s.thumbnail} alt="" />
                <span>{s.name}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            <p className="hint">
              Wähle ein oder mehrere Fenster, z. B. deine App und ein PDF. Wechsle während der Aufnahme einfach per
              Klick oder Alt+Tab – das Video folgt automatisch dem aktiven Fenster und blendet weich über. Das erste
              Fenster wird beim Start nach vorne geholt.
            </p>
            <div className="source-grid">
              {windowSources.map((w) => {
                const order = selectedWindows.indexOf(w.id)
                return (
                  <button
                    key={w.id}
                    className={`source ${order !== -1 ? 'selected' : ''}`}
                    onClick={() => toggleWindow(w.id)}
                  >
                    {order !== -1 && <span className="order-badge">{order + 1}</span>}
                    <img src={w.thumbnail} alt="" />
                    <span className="source-name">{w.name}</span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </section>

      <section>
        <h2>2. Kamera (optional)</h2>
        <div className="camera-row">
          <select value={cameraId} onChange={(e) => setCameraId(e.target.value)}>
            <option value="">Keine Kamera</option>
            {cameras.map((c, i) => (
              <option key={c.deviceId} value={c.deviceId}>
                {c.label || `Kamera ${i + 1}`}
              </option>
            ))}
          </select>
          {cameraId && (
            <Toggle label="Mich freistellen (Hintergrund entfernen)" checked={cutout} onChange={setCutout} />
          )}
        </div>
        {cameraId && <CameraPreview deviceId={cameraId} cutout={cutout} />}
      </section>

      <button className="record-button" disabled={!target} onClick={() => void begin()}>
        <span className="dot" /> Aufnahme starten
      </button>
      {error && <p className="error">{error}</p>}

      {projects.length > 0 && (
        <section>
          <h2>Letzte Projekte</h2>
          <ul className="project-list">
            {projects.map((p) => (
              <li key={p.dir}>
                <button onClick={() => void openProject(p.dir)}>
                  <span>{new Date(p.createdAt).toLocaleString('de-DE')}</span>
                  <span className="muted">{formatDuration(p.duration)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
