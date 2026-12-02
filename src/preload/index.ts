import { contextBridge, ipcRenderer } from 'electron'
import type { ScreencraftApi } from '../shared/types'

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
}

function subscribe(channel: string, listener: (...args: unknown[]) => void): () => void {
  const wrapped = (_e: Electron.IpcRendererEvent, ...args: unknown[]): void => listener(...args)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const api: ScreencraftApi = {
  listSources: () => ipcRenderer.invoke('sources:list'),
  listWindows: () => ipcRenderer.invoke('windows:list'),
  startRecording: (target) => ipcRenderer.invoke('recording:start', target),
  finishRecording: (camera) => ipcRenderer.invoke('recording:finish', camera),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  loadProject: (dir) => ipcRenderer.invoke('projects:load', dir),
  saveProject: (project) => ipcRenderer.invoke('projects:save', project),
  readMedia: async (dir, name) => toArrayBuffer(await ipcRenderer.invoke('media:read', dir, name)),
  saveExport: (data, format) => ipcRenderer.invoke('export:save', data, format),
  showInFolder: (path) => ipcRenderer.invoke('shell:show', path),
  onStopRequested: (cb) => subscribe('recording:stop-requested', cb),
  requestStop: () => ipcRenderer.send('recording:request-stop')
}

contextBridge.exposeInMainWorld('screencraft', api)
