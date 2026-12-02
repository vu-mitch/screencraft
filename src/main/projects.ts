import { app } from 'electron'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { defaultSettings, generateAutoZooms, generateScenes } from '../shared/defaults'
import type { InputTrack, Project, ProjectSummary, TrackedWindow, WindowSample } from '../shared/types'
import { probe, remuxToMp4, toEditableMp4 } from './ffmpeg'

const PROJECT_FILE = 'project.json'

export function projectsRoot(): string {
  return join(app.getPath('videos'), 'Screencraft')
}

function assertInsideRoot(dir: string): string {
  const root = resolve(projectsRoot())
  const full = resolve(dir)
  if (!full.startsWith(root + sep)) throw new Error(`Path outside project root: ${dir}`)
  return full
}

export async function createProjectDir(): Promise<{ dir: string; createdAt: string }> {
  const createdAt = new Date().toISOString()
  const dir = join(projectsRoot(), createdAt.replace(/[:.]/g, '-'))
  await mkdir(dir, { recursive: true })
  return { dir, createdAt }
}

/** Shifts timed events so t=0 matches the first video frame (ffmpeg needs a moment to start). */
function shiftTimes<T extends { t: number }>(events: T[], offset: number): T[] {
  return events.map((e) => ({ ...e, t: e.t - offset })).filter((e) => e.t >= 0)
}

export async function finalizeProject(opts: {
  dir: string
  createdAt: string
  rawScreen: string
  camera: ArrayBuffer | null
  input: InputTrack
  windows: TrackedWindow[]
  windowSamples: WindowSample[]
  trackedSeconds: number
}): Promise<Project> {
  const { dir } = opts
  await remuxToMp4(opts.rawScreen, join(dir, 'screen.mp4'))
  await rm(opts.rawScreen)
  const video = await probe(join(dir, 'screen.mp4'))

  if (opts.camera) {
    await writeFile(join(dir, 'camera.webm'), Buffer.from(opts.camera))
    await toEditableMp4(join(dir, 'camera.webm'), join(dir, 'camera.mp4'))
    await rm(join(dir, 'camera.webm'))
  }

  const offset = Math.max(0, opts.trackedSeconds - video.duration)
  const input = { moves: shiftTimes(opts.input.moves, offset), clicks: shiftTimes(opts.input.clicks, offset) }
  const windowSamples = shiftTimes(opts.windowSamples, offset)
  const project: Project = {
    version: 1,
    dir,
    createdAt: opts.createdAt,
    duration: video.duration,
    videoWidth: video.width,
    videoHeight: video.height,
    hasCamera: opts.camera !== null,
    trim: { start: 0, end: video.duration },
    zooms: generateAutoZooms(input.clicks, video.duration),
    settings: structuredClone(defaultSettings),
    input,
    windows: opts.windows,
    windowSamples,
    scenes: generateScenes(windowSamples, opts.windows, video.duration)
  }
  await saveProject(project)
  return project
}

export async function saveProject(project: Project): Promise<void> {
  const dir = assertInsideRoot(project.dir)
  await writeFile(join(dir, PROJECT_FILE), JSON.stringify(project))
}

export async function loadProject(dir: string): Promise<Project> {
  const full = assertInsideRoot(dir)
  const project = JSON.parse(await readFile(join(full, PROJECT_FILE), 'utf8')) as Omit<
    Project,
    'windows' | 'windowSamples' | 'scenes'
  > &
    Partial<Project>
  // Projects recorded before window tracking existed lack these fields.
  return { windows: [], windowSamples: [], scenes: [], ...project, dir: full }
}

export async function listProjects(): Promise<ProjectSummary[]> {
  await mkdir(projectsRoot(), { recursive: true })
  const entries = await readdir(projectsRoot(), { withFileTypes: true })
  const summaries: ProjectSummary[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const p = await loadProject(join(projectsRoot(), entry.name))
      summaries.push({ dir: p.dir, createdAt: p.createdAt, duration: p.duration })
    } catch {
      // Incomplete recordings without project.json are skipped.
    }
  }
  return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function readMedia(dir: string, name: 'screen.mp4' | 'camera.mp4'): Promise<Buffer> {
  return readFile(join(assertInsideRoot(dir), name))
}
