import { useEffect, useRef, useState } from 'react'
import type { CaptureSource, Project, ProjectSummary } from '../../../shared/types'
import { formatDuration } from '../format'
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
  const activeRef = useRef<ActiveRecording | null>(null)
  const cameraPreviewRef = useRef<HTMLVideoElement>(null)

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

  useEffect(() => {
    if (!cameraId || phase !== 'idle') return
    let stream: MediaStream | null = null
    void navigator.mediaDevices
      .getUserMedia({ video: { deviceId: { exact: cameraId } } })
      .then((s) => {
        stream = s
        if (cameraPreviewRef.current) cameraPreviewRef.current.srcObject = s
      })
    return () => stream?.getTracks().forEach((t) => t.stop())
  }, [cameraId, phase])

  useEffect(() => {
    return window.screencraft.onStopRequested(async () => {
      const active = activeRef.current
      if (!active) return
      activeRef.current = null
      setPhase('processing')
      try {
        onOpen(await active.stop())
      } catch (err) {
        setError(String(err))
        setPhase('idle')
      }
    })
  }, [onOpen])

  async function begin(): Promise<void> {
    if (!sourceId) return
    setError(null)
    setPhase('countdown')
    for (let i = 3; i > 0; i--) {
      setCountdown(i)
      await new Promise((r) => setTimeout(r, 1000))
    }
    try {
      activeRef.current = await startRecording(sourceId, cameraId || null)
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
        <h2>1. Bildschirm wählen</h2>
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
          {cameraId && <video ref={cameraPreviewRef} className="camera-preview" autoPlay muted playsInline />}
        </div>
      </section>

      <button className="record-button" disabled={!sourceId} onClick={() => void begin()}>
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
