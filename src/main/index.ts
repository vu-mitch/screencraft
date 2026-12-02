import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, screen, shell } from 'electron'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rm, writeFile } from 'node:fs/promises'
import type { CaptureSource, Project } from '../shared/types'
import { mp4ToGif } from './ffmpeg'
import { createProjectDir, finalizeProject, listProjects, loadProject, readMedia, saveProject } from './projects'
import { prepareScreenRecorder, ScreenRecorder } from './screenRecorder'
import { InputTracker } from './tracker'

const STOP_SHORTCUT = 'CommandOrControl+Shift+2'

let mainWindow: BrowserWindow | null = null
let toolbarWindow: BrowserWindow | null = null
const tracker = new InputTracker()
const screenRecorder = new ScreenRecorder()
let activeRecording: { dir: string; createdAt: string; rawScreen: string } | null = null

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

function showToolbar(displayId: string): void {
  const display = screen.getAllDisplays().find((d) => String(d.id) === displayId)
  const area = (display ?? screen.getPrimaryDisplay()).workArea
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

function setRecordingUi(recording: boolean, displayId = ''): void {
  if (recording) {
    mainWindow?.minimize()
    showToolbar(displayId)
    globalShortcut.register(STOP_SHORTCUT, requestStop)
  } else {
    globalShortcut.unregister(STOP_SHORTCUT)
    toolbarWindow?.close()
    toolbarWindow = null
    mainWindow?.restore()
    mainWindow?.focus()
  }
}

async function startRecording(sourceId: string): Promise<void> {
  const sources = await desktopCapturer.getSources({ types: ['screen'] })
  const source = sources.find((s) => s.id === sourceId)
  if (!source) throw new Error(`Unbekannter Bildschirm ${sourceId}`)
  // Assumes Desktop Duplication enumerates outputs in the same order as Electron's displays.
  const outputIndex = Math.max(0, screen.getAllDisplays().findIndex((d) => String(d.id) === source.display_id))

  const { dir, createdAt } = await createProjectDir()
  const rawScreen = join(dir, 'screen-raw.mkv')
  setRecordingUi(true, source.display_id)
  // Let the minimize animation finish so the main window is not in the first frames.
  await new Promise((r) => setTimeout(r, 350))
  tracker.start(source.display_id)
  try {
    await screenRecorder.start(outputIndex, rawScreen)
  } catch (err) {
    tracker.stop()
    setRecordingUi(false)
    throw err
  }
  activeRecording = { dir, createdAt, rawScreen }
}

async function finishRecording(camera: ArrayBuffer | null): Promise<Project> {
  const recording = activeRecording
  if (!recording) throw new Error('Keine aktive Aufnahme')
  activeRecording = null
  await screenRecorder.stop()
  const { track, elapsed } = tracker.stop()
  setRecordingUi(false)
  return finalizeProject({ ...recording, camera, input: track, trackedSeconds: elapsed })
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

  ipcMain.handle('recording:start', (_e, sourceId: string) => startRecording(sourceId))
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
