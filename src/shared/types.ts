export interface CaptureSource {
  id: string
  name: string
  displayId: string
  thumbnail: string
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
    shape: 'circle' | 'rounded'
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
}

export interface ProjectSummary {
  dir: string
  createdAt: string
  duration: number
}

export interface ScreencraftApi {
  listSources(): Promise<CaptureSource[]>
  /** Minimizes the app, shows the stop toolbar and resolves once the first frame is captured. */
  startRecording(sourceId: string): Promise<void>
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
