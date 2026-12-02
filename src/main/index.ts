import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  screen,
  shell,
  type Display
} from 'electron'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rm, writeFile } from 'node:fs/promises'
import type { CaptureSource, Project, RecordingTarget, TrackedWindow, WindowSource } from '../shared/types'
import { mp4ToGif } from './ffmpeg'
import { createProjectDir, finalizeProject, listProjects, loadProject, readMedia, saveProject } from './projects'
import { prepareScreenRecorder, ScreenRecorder } from './screenRecorder'
import { InputTracker, type TrackedHwnd } from './tracker'
import { bringToFront, hwndFromSourceId, windowBounds } from './win32'

const STOP_SHORTCUT = 'CommandOrControl+Shift+2'

let mainWindow: BrowserWindow | null = null
let toolbarWindow: BrowserWindow | null = null
const tracker = new InputTracker()
const screenRecorder = new ScreenRecorder()
let activeRecording: { dir: string; createdAt: string; rawScreen: string; windows: TrackedWindow[] } | null = null

function loadPage(win: BrowserWindow, page: 'index.html' | 'toolbar.html'): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(`${devUrl}/${page}`)
  else void win.loadFile(join(__dirname, '../renderer', page))
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#111216',
    title: 'Screencraft',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // The webcam keeps recording while this window is minimized.
      backgroundThrottling: false
    }
  })
  loadPage(mainWindow, 'index.html')
  mainWindow.on('closed', () => (mainWindow = null))
}

function showToolbar(display: Display): void {
  const area = display.workArea
  const width = 240
  toolbarWindow = new BrowserWindow({
    width,
    height: 56,
    x: Math.round(area.x + area.width / 2 - width / 2),
    y: area.y + 16,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    transparent: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false }
  })
  // Keeps the toolbar out of the recording.
  toolbarWindow.setContentProtection(true)
  loadPage(toolbarWindow, 'toolbar.html')
}

function requestStop(): void {
  mainWindow?.webContents.send('recording:stop-requested')
}

function setRecordingUi(recording: true, display: Display): void
function setRecordingUi(recording: false): void
function setRecordingUi(recording: boolean, display?: Display): void {
  if (recording) {
    mainWindow?.minimize()
    showToolbar(display!)
    globalShortcut.register(STOP_SHORTCUT, requestStop)
  } else {
    globalShortcut.unregister(STOP_SHORTCUT)
    toolbarWindow?.close()
    toolbarWindow = null
    mainWindow?.restore()
    mainWindow?.focus()
  }
}

interface ResolvedTarget {
  display: Display
  windows: (TrackedWindow & TrackedHwnd)[]
}

async function resolveTarget(target: RecordingTarget): Promise<ResolvedTarget> {
  switch (target.kind) {
    case 'screen': {
      const sources = await desktopCapturer.getSources({ types: ['screen'] })
      const source = sources.find((s) => s.id === target.sourceId)
      if (!source) throw new Error(`Unbekannter Bildschirm ${target.sourceId}`)
      const display = screen.getAllDisplays().find((d) => String(d.id) === source.display_id)
      return { display: display ?? screen.getPrimaryDisplay(), windows: [] }
    }
    case 'windows': {
      if (target.sourceIds.length === 0) throw new Error('Kein Fenster ausgewählt')
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })
      const windows = target.sourceIds.map((id) => ({
        id,
        name: sources.find((s) => s.id === id)?.name ?? 'Fenster',
        hwnd: hwndFromSourceId(id)
      }))
      bringToFront(windows[0].hwnd)
      const bounds = windowBounds(windows[0].hwnd)
      const display = bounds
        ? screen.getDisplayMatching(screen.screenToDipRect(null, bounds))
        : screen.getPrimaryDisplay()
      return { display, windows }
    }
    default: {
      const exhaustive: never = target
      throw new Error(`Unbekanntes Aufnahmeziel ${JSON.stringify(exhaustive)}`)
    }
  }
}

async function startRecording(target: RecordingTarget): Promise<void> {
  const { display, windows } = await resolveTarget(target)
  // Assumes Desktop Duplication enumerates outputs in the same order as Electron's displays.
  const outputIndex = Math.max(0, screen.getAllDisplays().findIndex((d) => d.id === display.id))

  const { dir, createdAt } = await createProjectDir()
  const rawScreen = join(dir, 'screen-raw.mkv')
  setRecordingUi(true, display)
  if (windows.length > 0) bringToFront(windows[0].hwnd)
  // Let the minimize animation finish so the main window is not in the first frames.
  await new Promise((r) => setTimeout(r, 350))
  tracker.start(display, windows)
  try {
    await screenRecorder.start(outputIndex, rawScreen)
  } catch (err) {
    tracker.stop()
    setRecordingUi(false)
    throw err
  }
  activeRecording = { dir, createdAt, rawScreen, windows: windows.map(({ id, name }) => ({ id, name })) }
}

async function finishRecording(camera: ArrayBuffer | null): Promise<Project> {
  const recording = activeRecording
  if (!recording) throw new Error('Keine aktive Aufnahme')
  activeRecording = null
  await screenRecorder.stop()
  const { track, windowSamples, elapsed } = tracker.stop()
  setRecordingUi(false)
  return finalizeProject({ ...recording, camera, input: track, windowSamples, trackedSeconds: elapsed })
}

function registerIpc(): void {
  ipcMain.handle('sources:list', async (): Promise<CaptureSource[]> => {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 480, height: 270 }
    })
    return sources.map((s) => ({
      id: s.id,
      name: s.name,
      displayId: s.display_id,
      thumbnail: s.thumbnail.toDataURL()
    }))
  })

  ipcMain.handle('windows:list', async (): Promise<WindowSource[]> => {
    const own = new Set(BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId()))
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 400, height: 250 }
    })
    return sources
      .filter((s) => s.name.trim() && !own.has(s.id) && !s.thumbnail.isEmpty())
      .map((s) => ({ id: s.id, name: s.name, thumbnail: s.thumbnail.toDataURL() }))
  })

  ipcMain.handle('recording:start', (_e, target: RecordingTarget) => startRecording(target))
  ipcMain.handle('recording:finish', (_e, camera: ArrayBuffer | null) => finishRecording(camera))
  ipcMain.on('recording:request-stop', requestStop)

  ipcMain.handle('projects:list', () => listProjects())
  ipcMain.handle('projects:load', (_e, dir: string) => loadProject(dir))
  ipcMain.handle('projects:save', (_e, project: Project) => saveProject(project))
  ipcMain.handle('media:read', (_e, dir: string, name: 'screen.mp4' | 'camera.mp4') =>
    readMedia(dir, name)
  )

  ipcMain.handle('export:save', async (_e, data: ArrayBuffer, format: 'mp4' | 'gif') => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow!, {
      defaultPath: join(app.getPath('videos'), `screencraft-${Date.now()}.${format}`),
      filters: [{ name: format.toUpperCase(), extensions: [format] }]
    })
    if (canceled || !filePath) return null
    if (format === 'mp4') {
      await writeFile(filePath, Buffer.from(data))
    } else {
      const tmp = join(tmpdir(), `screencraft-${Date.now()}.mp4`)
      await writeFile(tmp, Buffer.from(data))
      try {
        await mp4ToGif(tmp, filePath)
      } finally {
        await rm(tmp, { force: true })
      }
    }
    return filePath
  })

  ipcMain.handle('shell:show', (_e, path: string) => shell.showItemInFolder(path))
}

app.whenReady().then(() => {
  prepareScreenRecorder()
  registerIpc()
  createMainWindow()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  tracker.dispose()
  void screenRecorder.stop()
})

app.on('window-all-closed', () => app.quit())
