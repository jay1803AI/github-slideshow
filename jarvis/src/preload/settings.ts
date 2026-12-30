import { contextBridge, ipcRenderer } from 'electron'
import type { SettingsApi } from '../shared/types'

const api: SettingsApi = {
  get: () => ipcRenderer.invoke('settings:get'),
  save: (patch) => ipcRenderer.invoke('settings:save', patch),
  setKey: (which, value) => ipcRenderer.invoke('settings:key', which, value),
  test: () => ipcRenderer.invoke('settings:test')
}
contextBridge.exposeInMainWorld('settings', api)
