export interface CaptureSource {
  id: string
  name: string
  displayId: string
  thumbnail: string
}

export interface WindowSource {
  id: string
  name: string
  thumbnail: string
}

export type RecordingTarget =
  | { kind: 'screen'; sourceId: string }
  | { kind: 'windows'; sourceIds: string[] }

/** Rectangle normalized to the recorded monitor (0..1). */
export interface NormRect {
  x: number
  y: number
  w: number
  h: number
}

export interface TrackedWindow {
  id: string
  name: string
}

/** Bounds of every tracked window at time t; null while minimized or closed. */
export interface WindowSample {
  t: number
  focused: string | null
  rects: Record<string, NormRect | null>
}

/** Which window the video shows during [start, end]; windowId null shows the whole screen. */
export interface SceneSegment {
  id: string
  start: number
  end: number
  windowId: string | null
}

/** Mouse position normalized to the recorded display (0..1), t in seconds since recording start. */
export interface MouseSample {
  t: number
  x: number
  y: number
}

export interface ClickEvent {
  t: number
  x: number
  y: number
  button: number
}

export interface InputTrack {
  moves: MouseSample[]
  clicks: ClickEvent[]
}

export interface ZoomSegment {
  id: string
  start: number
  end: number
  scale: number
  /** 'follow' tracks the cursor, 'fixed' stays on (x, y). */
  mode: 'follow' | 'fixed'
  x: number
  y: number
}

export type BackgroundStyle =
  | { type: 'gradient'; preset: string }
  | { type: 'color'; color: string }

export type CameraPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left'

export interface ProjectSettings {
  background: BackgroundStyle
  /** Padding around the screen as a fraction of the output height. */
  padding: number
  radius: number
  shadow: number
  cursor: {
    mode: 'custom' | 'system'
    size: number
    smoothing: number
    clickEffect: boolean
  }
  camera: {
    enabled: boolean
    size: number
    position: CameraPosition
    /** 'cutout' removes the background so only the presenter is visible. */
    shape: 'circle' | 'rounded' | 'cutout'
  }
  export: {
    resolution: '720p' | '1080p' | '4k'
    fps: 30 | 60
    format: 'mp4' | 'gif'
  }
}

export interface Project {
  version: 1
  dir: string
  createdAt: string
  duration: number
  videoWidth: number
  videoHeight: number
  hasCamera: boolean
  trim: { start: number; end: number }
  zooms: ZoomSegment[]
  settings: ProjectSettings
  input: InputTrack
  /** Empty for full-screen recordings. */
  windows: TrackedWindow[]
  windowSamples: WindowSample[]
  scenes: SceneSegment[]
}

export interface ProjectSummary {
  dir: string
  createdAt: string
  duration: number
}

export interface ScreencraftApi {
  listSources(): Promise<CaptureSource[]>
  listWindows(): Promise<WindowSource[]>
  /** Minimizes the app, shows the stop toolbar and resolves once the first frame is captured. */
  startRecording(target: RecordingTarget): Promise<void>
  finishRecording(camera: ArrayBuffer | null): Promise<Project>
  listProjects(): Promise<ProjectSummary[]>
  loadProject(dir: string): Promise<Project>
  saveProject(project: Project): Promise<void>
  readMedia(dir: string, name: 'screen.mp4' | 'camera.mp4'): Promise<ArrayBuffer>
  saveExport(data: ArrayBuffer, format: 'mp4' | 'gif'): Promise<string | null>
  showInFolder(path: string): Promise<void>
  onStopRequested(cb: () => void): () => void
  requestStop(): void
}
