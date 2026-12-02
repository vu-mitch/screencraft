import { CUTOUT_SIZE, generateAutoZooms, generateScenes, newId } from '../../../shared/defaults'
import type { Project, ProjectSettings, SceneSegment, ZoomSegment } from '../../../shared/types'
import { GRADIENTS } from '../engine/render'
import { Section, Segmented, Slider, Toggle } from './controls'
import { windowColor, windowLabel } from './windowStyle'

interface Props {
  project: Project
  time: number
  selectedZoom: ZoomSegment | null
  selectedScene: SceneSegment | null
  update(fn: (p: Project) => Project): void
  onSelectZoom(id: string | null): void
  onSelectScene(id: string | null): void
}

const percent = (v: number): string => `${Math.round(v * 100)} %`
const MIN_SCENE = 0.5

function SceneSection({ project, time, selectedScene, update, onSelectScene }: Props): React.JSX.Element | null {
  const { scenes, windows } = project
  if (windows.length === 0) return null

  if (!selectedScene) {
    return (
      <Section title="Fenster-Szenen">
        <p className="hint">
          Die farbige Spur zeigt, welches Fenster wann zu sehen ist. Klicke eine Szene an, um das Fenster zu ändern
          oder sie zu teilen. Ziehe die Grenzen, um den Wechsel zu verschieben.
        </p>
        <button
          onClick={() => update((p) => ({ ...p, scenes: generateScenes(p.windowSamples, p.windows, p.duration) }))}
        >
          Szenen aus Fensterwechseln neu erzeugen
        </button>
      </Section>
    )
  }

  const index = scenes.findIndex((s) => s.id === selectedScene.id)
  const canSplit = time > selectedScene.start + MIN_SCENE && time < selectedScene.end - MIN_SCENE

  const setWindow = (windowId: string | null): void =>
    update((p) => ({ ...p, scenes: p.scenes.map((s) => (s.id === selectedScene.id ? { ...s, windowId } : s)) }))

  const split = (): void => {
    const second: SceneSegment = { ...selectedScene, id: newId(), start: time }
    update((p) => ({
      ...p,
      scenes: p.scenes.flatMap((s) => (s.id === selectedScene.id ? [{ ...s, end: time }, second] : [s]))
    }))
    onSelectScene(second.id)
  }

  const remove = (): void => {
    update((p) => ({
      ...p,
      scenes: p.scenes
        .map((s, i) => {
          if (index > 0 && i === index - 1) return { ...s, end: selectedScene.end }
          if (index === 0 && i === 1) return { ...s, start: 0 }
          return s
        })
        .filter((s) => s.id !== selectedScene.id)
    }))
    onSelectScene(null)
  }

  return (
    <Section title="Ausgewählte Szene">
      <div className="window-choices">
        {[...windows.map((w) => w.id), null].map((id) => (
          <button
            key={id ?? 'screen'}
            className={selectedScene.windowId === id ? 'active' : ''}
            onClick={() => setWindow(id)}
          >
            <span className="window-dot" style={{ background: windowColor(windows, id) }} />
            {windowLabel(windows, id)}
          </button>
        ))}
      </div>
      <button disabled={!canSplit} onClick={split}>
        An Abspielposition teilen
      </button>
      <button className="danger" disabled={scenes.length < 2} onClick={remove}>
        Szene entfernen
      </button>
    </Section>
  )
}

export function Inspector(props: Props): React.JSX.Element {
  const { project, selectedZoom, update } = props
  const onSelect = props.onSelectZoom
  const { settings } = project

  const setSettings = (patch: (s: ProjectSettings) => ProjectSettings): void =>
    update((p) => ({ ...p, settings: patch(p.settings) }))

  const setZoom = (patch: Partial<ZoomSegment>): void =>
    update((p) => ({ ...p, zooms: p.zooms.map((z) => (z.id === selectedZoom?.id ? { ...z, ...patch } : z)) }))

  return (
    <aside className="inspector">
      <SceneSection {...props} />
      {selectedZoom ? (
        <Section title="Ausgewählter Zoom">
          <Slider
            label="Zoomstufe"
            value={selectedZoom.scale}
            min={1.2}
            max={4}
            step={0.1}
            format={(v) => `${v.toFixed(1)}×`}
            onChange={(scale) => setZoom({ scale })}
          />
          <Segmented
            value={selectedZoom.mode}
            options={[
              { value: 'follow', label: 'Cursor folgen' },
              { value: 'fixed', label: 'Fester Punkt' }
            ]}
            onChange={(mode) => setZoom({ mode })}
          />
          {selectedZoom.mode === 'fixed' && (
            <p className="hint">Klicke in die Vorschau, um den Zoompunkt festzulegen.</p>
          )}
          <button
            className="danger"
            onClick={() => {
              update((p) => ({ ...p, zooms: p.zooms.filter((z) => z.id !== selectedZoom.id) }))
              onSelect(null)
            }}
          >
            Zoom löschen
          </button>
        </Section>
      ) : (
        <Section title="Zooms">
          <p className="hint">
            Doppelklick auf die Zoom-Spur fügt einen Zoom hinzu. Ziehe Segmente zum Verschieben, die Ränder zum Ändern der Länge.
          </p>
          <button
            onClick={() =>
              update((p) => ({ ...p, zooms: generateAutoZooms(p.input.clicks, p.duration) }))
            }
          >
            Auto-Zooms aus Klicks neu erzeugen
          </button>
        </Section>
      )}

      <Section title="Hintergrund">
        <div className="swatches">
          {Object.entries(GRADIENTS).map(([name, [a, b, c]]) => (
            <button
              key={name}
              title={name}
              className={`swatch ${settings.background.type === 'gradient' && settings.background.preset === name ? 'selected' : ''}`}
              style={{ background: `linear-gradient(135deg, ${a}, ${b}, ${c})` }}
              onClick={() => setSettings((s) => ({ ...s, background: { type: 'gradient', preset: name } }))}
            />
          ))}
          <label className="swatch color-swatch" title="Eigene Farbe">
            <input
              type="color"
              value={settings.background.type === 'color' ? settings.background.color : '#1e1e2e'}
              onChange={(e) => setSettings((s) => ({ ...s, background: { type: 'color', color: e.target.value } }))}
            />
          </label>
        </div>
        <Slider label="Abstand" value={settings.padding} min={0} max={0.2} step={0.005} format={percent}
          onChange={(padding) => setSettings((s) => ({ ...s, padding }))} />
        <Slider label="Eckenradius" value={settings.radius} min={0} max={48} step={1} format={(v) => `${v} px`}
          onChange={(radius) => setSettings((s) => ({ ...s, radius }))} />
        <Slider label="Schatten" value={settings.shadow} min={0} max={1} step={0.05} format={percent}
          onChange={(shadow) => setSettings((s) => ({ ...s, shadow }))} />
      </Section>

      <Section title="Cursor">
        <Segmented
          value={settings.cursor.mode}
          options={[
            { value: 'custom', label: 'Geglättet' },
            { value: 'system', label: 'Original' }
          ]}
          onChange={(mode) => setSettings((s) => ({ ...s, cursor: { ...s.cursor, mode } }))}
        />
        <Slider label="Größe" value={settings.cursor.size} min={0.8} max={3} step={0.1} format={(v) => `${v.toFixed(1)}×`}
          onChange={(size) => setSettings((s) => ({ ...s, cursor: { ...s.cursor, size } }))} />
        <Slider label="Glättung" value={settings.cursor.smoothing} min={0} max={1} step={0.05} format={percent}
          onChange={(smoothing) => setSettings((s) => ({ ...s, cursor: { ...s.cursor, smoothing } }))} />
        <Toggle label="Klick-Effekt" checked={settings.cursor.clickEffect}
          onChange={(clickEffect) => setSettings((s) => ({ ...s, cursor: { ...s.cursor, clickEffect } }))} />
      </Section>

      {project.hasCamera && (
        <Section title="Kamera">
          <Toggle label="Kamera anzeigen" checked={settings.camera.enabled}
            onChange={(enabled) => setSettings((s) => ({ ...s, camera: { ...s.camera, enabled } }))} />
          <Slider label="Größe" value={settings.camera.size} min={0.12} max={0.7} step={0.01} format={percent}
            onChange={(size) => setSettings((s) => ({ ...s, camera: { ...s.camera, size } }))} />
          <Segmented
            value={settings.camera.shape}
            options={[
              { value: 'circle', label: 'Kreis' },
              { value: 'rounded', label: 'Abgerundet' },
              { value: 'cutout', label: 'Freigestellt' }
            ]}
            onChange={(shape) =>
              setSettings((s) => ({
                ...s,
                camera: { ...s.camera, shape, size: shape === 'cutout' ? Math.max(s.camera.size, CUTOUT_SIZE) : s.camera.size }
              }))
            }
          />
          {settings.camera.shape === 'cutout' && (
            <p className="hint">Nur du bist sichtbar – der Hintergrund wird per KI lokal entfernt.</p>
          )}
          <Segmented
            value={settings.camera.position}
            options={[
              { value: 'top-left', label: '↖' },
              { value: 'top-right', label: '↗' },
              { value: 'bottom-left', label: '↙' },
              { value: 'bottom-right', label: '↘' }
            ]}
            onChange={(position) => setSettings((s) => ({ ...s, camera: { ...s.camera, position } }))}
          />
        </Section>
      )}

      <Section title="Export">
        <Segmented
          value={settings.export.resolution}
          options={[
            { value: '720p', label: '720p' },
            { value: '1080p', label: '1080p' },
            { value: '4k', label: '4K' }
          ]}
          onChange={(resolution) => setSettings((s) => ({ ...s, export: { ...s.export, resolution } }))}
        />
        <Segmented
          value={String(settings.export.fps) as '30' | '60'}
          options={[
            { value: '30', label: '30 fps' },
            { value: '60', label: '60 fps' }
          ]}
          onChange={(fps) => setSettings((s) => ({ ...s, export: { ...s.export, fps: fps === '30' ? 30 : 60 } }))}
        />
        <Segmented
          value={settings.export.format}
          options={[
            { value: 'mp4', label: 'MP4' },
            { value: 'gif', label: 'GIF' }
          ]}
          onChange={(format) => setSettings((s) => ({ ...s, export: { ...s.export, format } }))}
        />
      </Section>
    </aside>
  )
}
