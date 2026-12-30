import '@fontsource/orbitron/latin-400.css'
import '@fontsource/orbitron/latin-500.css'
import '@fontsource/rajdhani/latin-400.css'
import '@fontsource/rajdhani/latin-500.css'
import type { JarvisApi, State } from '../../shared/types'
import { Ears } from './ears'
import { Player } from './player'
import { Scene } from './scene'

const api = (window as unknown as { jarvis: JarvisApi }).jarvis
const box = document.getElementById('type') as HTMLInputElement
const scene = new Scene()
const player = new Player(api)
let state: State = 'boot'
let holding = false

const ears = new Ears(api, () => {
  const { turn, playedMs } = player
  player.stop() // silence first, then tell everyone else
  api.interrupt(turn, playedMs, true)
})

api.onState((m) => {
  state = m.state
  ears.setState(m.state, m.mode)
  scene.setState(m)
  document.getElementById('status')!.textContent = m.label ?? m.state
})
api.onAudio((turn, pcm) => player.push(turn, pcm))
api.onAudioEnd((turn) => player.end(turn))
api.onStopAudio(() => player.stop())
api.onFinishListening(() => ears.finish())
api.onTranscript((m) => { scene.say(m); if (m.who !== 'user') document.getElementById('spoken')!.textContent = m.text })
api.onTiming((t) => scene.setTiming(t))
api.onView((v) => scene.setView(v))
api.onAudioPrefs((p) => {
  scene.live.muted = p.muted
  scene.live.city = p.homeCity
  void ears.apply(p)
  void player.setSpeaker(p.speakerId)
})

const typing = () => document.activeElement === box
const stopTyping = () => { box.value = ''; box.blur(); scene.setTyping(null) }

window.addEventListener('keydown', (e) => {
  if (state === 'boot') { scene.skipBoot(); return }
  if (typing()) {
    if (e.key === 'Escape') stopTyping()
    else if (e.key === 'Enter') { const text = box.value; stopTyping(); if (text.trim()) api.typed(text) }
    return
  }
  if (e.repeat) { if (e.code === 'Space') e.preventDefault(); return }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (e.code === 'Space') { e.preventDefault(); holding = true; api.startListening() }
  else if (e.key === 'Enter') { e.preventDefault(); box.focus(); scene.setTyping('') }
  else if (e.key === 'Escape') api.command('hide')
  else if (e.key === 'F11') { e.preventDefault(); api.command('fullscreen') }
  else if (e.key === ',') api.command('settings')
  else if (e.code === 'KeyD') scene.toggleDebug()
  else if (e.code === 'KeyM') api.command('mute')
  else if (e.code === 'KeyC') api.command('compact')
})
const release = () => { if (holding) { holding = false; ears.finish() } }
window.addEventListener('keyup', (e) => { if (e.code === 'Space') release() })
window.addEventListener('blur', release)
box.addEventListener('input', () => scene.setTyping(box.value))
window.addEventListener('contextmenu', (e) => { e.preventDefault(); api.command('settings') })

setInterval(() => {
  scene.live.mic = ears.level
  player.measure()
  scene.live.amplitude = player.amplitude
  scene.live.spectrum = player.spectrum
}, 16)

interface Battery extends EventTarget { level: number; charging: boolean }
const nav = navigator as Navigator & { getBattery?(): Promise<Battery> }
void nav.getBattery?.().then((b) => {
  const report = () => {
    // A computer with no battery reports "full, charging, zero minutes left". Show mains power, not a made-up 100%.
    const none = b.level === 1 && b.charging && (b as unknown as { chargingTime: number }).chargingTime === 0
    scene.live.battery = none ? null : b.level
    api.battery(scene.live.battery, b.charging)
  }
  report()
  b.addEventListener('levelchange', report)
  b.addEventListener('chargingchange', report)
}).catch(() => {})

scene.onBooted = () => api.bootDone()
scene.start(document.getElementById('stage')!).then(() => api.ready())
  .catch((e) => { console.error(e); api.ready(); api.bootDone() })
