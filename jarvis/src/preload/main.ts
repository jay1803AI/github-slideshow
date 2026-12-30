import { contextBridge, ipcRenderer } from 'electron'
import type { JarvisApi } from '../shared/types'

const on = (channel: string, cb: (...a: any[]) => void) => { ipcRenderer.on(channel, (_e, ...a) => cb(...a)) }

const api: JarvisApi = {
  ready: () => ipcRenderer.send('ready'),
  bootDone: () => ipcRenderer.send('bootDone'),
  startListening: () => ipcRenderer.send('startListening'),
  stopListening: () => ipcRenderer.send('stopListening'),
  interrupt: (turn, ms, then) => ipcRenderer.send('interrupt', turn, ms, then),
  wake: () => ipcRenderer.send('wake'),
  utterance: (pcm, at) => ipcRenderer.send('utterance', pcm, at),
  typed: (text) => ipcRenderer.send('typed', text),
  playback: (e) => ipcRenderer.send('playback', e),
  battery: (level, charging) => ipcRenderer.send('battery', level, charging),
  micProblem: (kind) => ipcRenderer.send('micProblem', kind),
  command: (name) => ipcRenderer.send('command', name),
  onState: (cb) => on('state', cb),
  onAudio: (cb) => on('audio', cb),
  onAudioEnd: (cb) => on('audioEnd', cb),
  onFinishListening: (cb) => on('finishListening', cb),
  onStopAudio: (cb) => on('stopAudio', cb),
  onTranscript: (cb) => on('transcript', cb),
  onTiming: (cb) => on('timing', cb),
  onView: (cb) => on('view', cb),
  onAudioPrefs: (cb) => on('audioPrefs', cb)
}
contextBridge.exposeInMainWorld('jarvis', api)
