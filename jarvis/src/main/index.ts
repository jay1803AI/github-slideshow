import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, protocol, session, shell, systemPreferences, Tray, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PublicSettings, SettingsPatch } from '../shared/types'
import { Brain } from './brain'
import { DEFAULT_TTS_MODEL, URLS } from './config'
import { FAILURES, toServiceError } from './errors'
import { checkVoice } from './fish'
import { Groq } from './groq'
import { SettingsStore } from './settings'
import { Store } from './store'
import type { ApprovedItem } from './tools'

const RATIO = 1888 / 1080
const ORIGIN = 'app://jarvis'
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
const here = import.meta.dirname
// Test runs point at local stand-ins. A packaged app always uses the real services.
const urls = !app.isPackaged && process.env.JARVIS_TEST_URLS ? { ...URLS, ...JSON.parse(process.env.JARVIS_TEST_URLS) } as typeof URLS : URLS

if (!app.isPackaged && process.env.JARVIS_USER_DATA) app.setPath('userData', process.env.JARVIS_USER_DATA)
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
  "img-src 'self' blob: data:; connect-src 'self' blob: data:; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

let main: BrowserWindow | undefined
let settingsWin: BrowserWindow | undefined
let tray: Tray | undefined
let quitting = false
let compact = false
let normalBounds: Electron.Rectangle | undefined
let settings: SettingsStore
let store: Store
let brain: Brain
let reminderTimer: NodeJS.Timeout | undefined
let battery: { level: number | null; charging: boolean } = { level: null, charging: false }

/** Node reports the origin of custom schemes as "null", so build it by hand. */
const originOf = (url: string) => { try { const u = new URL(url); return `${u.protocol}//${u.host}` } catch { return '' } }
const allowedOrigin = devUrl ? originOf(devUrl) : ORIGIN

const asset = (name: string) => join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'build', name)
const userFile = (name: string) => join(app.getPath('userData'), name)

function log(line: string): void {
  let safe = line
  for (const k of ['groq', 'fish'] as const) if (settings?.key(k)) safe = safe.replaceAll(settings.key(k), '[key]')
  const file = userFile('jarvis.log')
  try {
    if (existsSync(file) && statSync(file).size > 1_000_000) writeFileSync(file, '')
    appendFileSync(file, `${new Date().toISOString()} ${safe}\n`)
  } catch { /* logging must never stop the app */ }
  if (!app.isPackaged) console.log(safe)
}

/** Editable copies live in the user's data folder, so an installed app can be customised too. */
function editable(name: string): string {
  const shipped = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), name)
  if (!app.isPackaged) return shipped
  const mine = userFile(name)
  if (!existsSync(mine)) copyFileSync(shipped, mine)
  return mine
}

function approved(): ApprovedItem[] {
  try {
    const list = JSON.parse(readFileSync(editable('approved.json'), 'utf8')) as ApprovedItem[]
    return list.filter((i) => typeof i?.name === 'string')
  } catch (e) { log(`approved.json could not be read: ${(e as Error).message}`); return [] }
}

async function openUrl(url: string): Promise<void> {
  const u = new URL(url)
  if (u.protocol !== 'https:') throw new Error('Only secure web addresses can be opened.')
  await shell.openExternal(u.href)
}

const toMain = (channel: string, ...args: unknown[]) => { if (main && !main.isDestroyed()) main.webContents.send(channel, ...args) }

// ---------- windows ----------

function secure(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => { void openUrl(url).catch(() => {}); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())
}

const load = (win: BrowserWindow, page: 'main' | 'settings') => win.loadURL(devUrl ? `${devUrl}/${page}/index.html` : `${ORIGIN}/${page}/index.html`)
const prefs = (name: string) => ({
  preload: join(here, `../preload/${name}.cjs`), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, autoplayPolicy: 'no-user-gesture-required' as const
})

function createMain(): void {
  main = new BrowserWindow({
    width: 1180, height: Math.round(1180 / RATIO), minWidth: 480, minHeight: Math.round(480 / RATIO),
    frame: false, show: false, backgroundColor: '#000408', title: 'Jarvis', icon: asset('icon.png'), webPreferences: prefs('main')
  })
  main.setAspectRatio(RATIO)
  secure(main)
  main.once('ready-to-show', () => main?.show())
  main.on('close', (e) => { if (!quitting) { e.preventDefault(); main?.hide() } })
  const view = () => {
    if (!main || main.isDestroyed()) return
    toMain('view', { visible: main.isVisible() && !main.isMinimized(), compact })
    refreshTray()
  }
  for (const ev of ['show', 'hide', 'minimize', 'restore'] as const) main.on(ev as 'show', view)
  main.webContents.on('render-process-gone', (_e, d) => { log(`renderer gone: ${d.reason}`); if (!quitting) main?.reload() })
  void load(main, 'main')
}

function summon(): void {
  if (!main) return
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
}

function openSettings(): void {
  if (settingsWin) { settingsWin.show(); settingsWin.focus(); return }
  settingsWin = new BrowserWindow({ width: 520, height: 720, resizable: true, show: false, title: 'Jarvis Settings', icon: asset('icon.png'), autoHideMenuBar: true, backgroundColor: '#06121c', webPreferences: prefs('settings') })
  secure(settingsWin)
  settingsWin.once('ready-to-show', () => settingsWin?.show())
  settingsWin.on('closed', () => { settingsWin = undefined })
  void load(settingsWin, 'settings')
}

function setCompact(on: boolean): void {
  if (!main || on === compact) return
  compact = on
  if (main.isFullScreen()) main.setFullScreen(false)
  if (on) {
    normalBounds = main.getBounds()
    main.setAspectRatio(1)
    main.setMinimumSize(140, 140)
    main.setBounds({ x: normalBounds.x + normalBounds.width - 240, y: normalBounds.y, width: 240, height: 240 })
  } else {
    main.setAspectRatio(RATIO)
    if (normalBounds) main.setBounds(normalBounds)
    main.setMinimumSize(480, Math.round(480 / RATIO))
  }
  main.setAlwaysOnTop(on, 'floating')
  main.show()
  toMain('view', { visible: true, compact })
  refreshTray()
}

// ---------- tray, shortcut, login ----------

function refreshTray(): void {
  if (!tray) return
  const { muted } = settings.values
  tray.setImage(nativeImage.createFromPath(asset(muted ? 'tray-muted.png' : 'tray-live.png')))
  tray.setToolTip(muted ? 'Jarvis: microphone muted' : 'Jarvis: microphone live')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: main?.isVisible() ? 'Hide Jarvis' : 'Show Jarvis', click: () => (main?.isVisible() ? main.hide() : summon()) },
    { label: 'Mute microphone', type: 'checkbox', checked: muted, click: () => setMuted(!muted) },
    { label: 'Compact mode', type: 'checkbox', checked: compact, click: () => setCompact(!compact) },
    { label: 'Settings', click: openSettings },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ]))
}

function sendAudioPrefs(): void {
  const { micId, speakerId, handsFree, muted, homeCity } = settings.values
  toMain('audioPrefs', { micId, speakerId, handsFree, muted, homeCity })
}

function setMuted(muted: boolean): void {
  settings.update({ muted })
  if (muted) brain.cancelListening()
  sendAudioPrefs()
  refreshTray()
}

function toggleListening(): void {
  if (brain.state === 'listening') { toMain('finishListening'); return }
  if (!compact) summon(); else main?.show()
  if (settings.values.muted) setMuted(false)
  brain.listen('vad')
}

function registerShortcut(accelerator: string): boolean {
  globalShortcut.unregisterAll()
  try { return globalShortcut.register(accelerator, toggleListening) } catch { return false }
}

// ---------- reminders ----------

function rescheduleReminders(): void {
  clearTimeout(reminderTimer)
  const now = Date.now()
  for (const r of store.reminders().filter((x) => x.due <= now)) {
    store.remove('reminders', r.id)
    const late = now - r.due > 120_000 ? ' This one came due while I was away.' : ''
    const line = r.kind === 'timer' ? (r.text === 'timer' ? 'Your timer is finished.' : `Your ${r.text} timer is finished.`) : `A reminder, sir: ${r.text}.`
    if (Notification.isSupported()) new Notification({ title: 'Jarvis', body: line }).show()
    brain.announce(line + late)
  }
  const upcoming = store.reminders()[0]
  if (upcoming) reminderTimer = setTimeout(rescheduleReminders, Math.min(upcoming.due - now, 3_600_000))
}

// ---------- messages from the windows ----------

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

function wireMessages(groq: Groq): void {
  const from = (e: IpcMainEvent | IpcMainInvokeEvent, win?: BrowserWindow) =>
    !!win && !win.isDestroyed() && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame &&
    originOf(e.senderFrame.url) === allowedOrigin
  const on = (channel: string, fn: (...a: unknown[]) => void) => ipcMain.on(channel, (e, ...a) => { if (from(e, main)) fn(...a) })
  const handle = (channel: string, fn: (...a: unknown[]) => unknown) => ipcMain.handle(channel, (e, ...a) => {
    if (!from(e, settingsWin)) throw new Error('Not allowed')
    return fn(...a)
  })

  on('ready', () => {
    sendAudioPrefs()
    toMain('view', { visible: main?.isVisible() ?? true, compact })
    toMain('state', { state: brain.state })
  })
  on('bootDone', () => {
    if (brain.state !== 'boot') return
    brain.booted()
    rescheduleReminders()
    if (!settings.key('groq') || !settings.key('fish') || !settings.values.voiceId) openSettings()
    else void checkModels(groq)
  })
  on('startListening', () => { brain.listen('hold') })
  on('stopListening', () => brain.cancelListening())
  on('wake', () => { if (brain.state === 'idle') brain.listen('vad') })
  on('interrupt', (turn, ms, then) => { if (isNum(turn) && isNum(ms) && typeof then === 'boolean') brain.interrupt(ms, then, turn) })
  on('utterance', (pcm, at) => {
    // 16 kHz, 16-bit: up to two minutes.
    if (!(pcm instanceof ArrayBuffer) || pcm.byteLength > 3_840_000 || pcm.byteLength % 2 || !isNum(at)) return
    void brain.heard(new Uint8Array(pcm), Math.min(at, Date.now()))
  })
  on('typed', (text) => { if (isText(text, 2000) && text.trim()) void brain.typed(text.trim()) })
  on('playback', (e) => {
    const p = e as { turn: number; type: string; playedMs: number }
    if (p && isNum(p.turn) && isNum(p.playedMs) && ['start', 'drain', 'done'].includes(p.type)) brain.playback(p as never)
  })
  on('battery', (level, charging) => { if ((level === null || (isNum(level) && level <= 1)) && typeof charging === 'boolean') battery = { level, charging } })
  on('micProblem', (kind) => { if (kind === 'denied' || kind === 'missing') brain.fail(`mic-${kind}`) })
  on('command', (name) => {
    if (name === 'hide') { if (main?.isFullScreen()) main.setFullScreen(false); else main?.hide() }
    else if (name === 'fullscreen' && !compact) main?.setFullScreen(!main.isFullScreen())
    else if (name === 'mute') setMuted(!settings.values.muted)
    else if (name === 'compact') setCompact(!compact)
    else if (name === 'settings') openSettings()
  })

  handle('settings:get', (): PublicSettings => {
    const { muted: _m, ...v } = settings.values
    return { ...v, hasGroq: !!settings.key('groq'), hasFish: !!settings.key('fish'), canEncrypt: settings.canEncrypt(), isMac: process.platform === 'darwin' }
  })
  handle('settings:key', (which, value) => {
    if ((which !== 'groq' && which !== 'fish') || !isText(value, 300) || !/^[\x21-\x7e]*$/.test(value.trim())) return { ok: false, message: 'That does not look like a key.' }
    return settings.setKey(which, value.trim())
      ? { ok: true, message: 'Saved, encrypted on this computer.' }
      : { ok: false, message: 'This computer cannot encrypt keys, so it was NOT saved. It will work until you quit.' }
  })
  handle('settings:save', (raw) => {
    const patch: SettingsPatch = {}
    const p = (raw ?? {}) as Record<string, unknown>
    for (const k of ['voiceId', 'ttsModel', 'micId', 'speakerId', 'homeCity'] as const) if (isText(p[k], 200)) patch[k] = p[k].trim()
    for (const k of ['handsFree', 'startAtLogin'] as const) if (typeof p[k] === 'boolean') patch[k] = p[k]
    if (patch.voiceId && !/^[A-Za-z0-9_-]+$/.test(patch.voiceId)) return { ok: false, message: 'A voice ID contains only letters and numbers.' }
    if (patch.ttsModel === '') patch.ttsModel = DEFAULT_TTS_MODEL
    if (isText(p.shortcut, 60) && p.shortcut !== settings.values.shortcut) {
      if (!registerShortcut(p.shortcut)) {
        registerShortcut(settings.values.shortcut)
        return { ok: false, message: 'That shortcut is not valid, or another app is using it.' }
      }
      patch.shortcut = p.shortcut
    }
    settings.update(patch)
    if (patch.startAtLogin !== undefined && app.isPackaged) app.setLoginItemSettings({ openAtLogin: patch.startAtLogin })
    sendAudioPrefs()
    return { ok: true, message: 'Saved.' }
  })
  handle('settings:test', async () => {
    const say = async (name: string, job: () => Promise<string>) => {
      try { return `✓ ${name}: ${await job()}` } catch (e) { const f = toServiceError(e); return `✗ ${name}: ${FAILURES[f.kind].screen}` }
    }
    return Promise.all([
      say('Groq', async () => { const m = await groq.missingModels(); return m.length ? `key works, but these models are missing: ${m.join(', ')}` : 'key works, all models available' }),
      say('Fish Audio', async () => `voice found: ${await checkVoice(fishConfig(), urls)}`)
    ])
  })
}

const fishConfig = () => ({ key: settings.key('fish'), voiceId: settings.values.voiceId, model: settings.values.ttsModel })

async function checkModels(groq: Groq): Promise<void> {
  try {
    const missing = await groq.missingModels()
    if (!missing.length) return
    log(`missing models: ${missing.join(', ')}`)
    toMain('transcript', { who: 'notice', text: `Groq no longer offers: ${missing.join(', ')}. Update src/main/config.ts.` })
  } catch (e) { const f = toServiceError(e); if (brain.state === 'idle') brain.fail(f.kind, f.message) }
}

// ---------- start ----------

function serveFiles(): void {
  const root = join(here, '../renderer')
  protocol.handle('app', async (req) => {
    const url = new URL(req.url)
    const file = normalize(join(root, decodeURIComponent(url.pathname)))
    if (url.host !== 'jarvis' || !file.startsWith(root + sep)) return new Response('Not found', { status: 404 })
    const res = await net.fetch(pathToFileURL(file).href).catch(() => null)
    if (!res?.ok) return new Response('Not found', { status: 404 })
    const headers = new Headers(res.headers)
    headers.set('Content-Security-Policy', CSP)
    headers.set('X-Content-Type-Options', 'nosniff')
    if (/\.m?js$/.test(file)) headers.set('Content-Type', 'text/javascript')
    if (file.endsWith('.wasm')) headers.set('Content-Type', 'application/wasm')
    return new Response(res.body, { headers })
  })
}

function lockPermissions(): void {
  const ok = (permission: string, origin: string, media?: readonly string[]) =>
    originOf(origin) === allowedOrigin && (permission === 'speaker-selection' || (permission === 'media' && !media?.includes('video')))
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    cb(ok(permission, originOf(details.requestingUrl || wc.getURL()), (details as { mediaTypes?: string[] }).mediaTypes))
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin, details) => ok(permission, origin, details.mediaType ? [details.mediaType] : []))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', summon)
  app.on('activate', summon)
  app.on('before-quit', () => { quitting = true })
  app.on('window-all-closed', () => { /* stays in the tray */ })
  app.on('will-quit', () => { globalShortcut.unregisterAll(); clearTimeout(reminderTimer); brain?.shutdown(); store?.close() })
  process.on('unhandledRejection', (e) => log(`unhandled ${(e as Error)?.stack ?? e}`))

  void app.whenReady().then(async () => {
    mkdirSync(app.getPath('userData'), { recursive: true })
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null)
    settings = new SettingsStore()
    store = new Store(userFile('jarvis.db'))
    const groq = new Groq(() => settings.key('groq'), urls.groq)
    brain = new Brain({
      groq, urls, log, fish: fishConfig,
      persona: () => readFileSync(editable('persona.md'), 'utf8'),
      handsFree: () => settings.values.handsFree && !settings.values.muted,
      context: (signal) => ({ store, groq, signal, homeCity: settings.values.homeCity, battery, rescheduleReminders, openUrl, approved }),
      emit: {
        state: (m) => toMain('state', m),
        audio: (turn, pcm) => toMain('audio', turn, pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength)),
        audioEnd: (turn) => toMain('audioEnd', turn),
        stopAudio: () => toMain('stopAudio'),
        transcript: (m) => toMain('transcript', m),
        timing: (t) => toMain('timing', t)
      }
    })
    if (!devUrl) serveFiles()
    lockPermissions()
    wireMessages(groq)
    if (process.platform === 'darwin') await systemPreferences.askForMediaAccess('microphone').catch(() => false)
    createMain()
    tray = new Tray(nativeImage.createFromPath(asset('tray-live.png')))
    tray.on('click', () => { if (process.platform !== 'darwin') summon() })
    refreshTray()
    if (!registerShortcut(settings.values.shortcut)) log(`shortcut ${settings.values.shortcut} is in use by another app`)
  }).catch((e) => { dialog.showErrorBox('Jarvis could not start', String((e as Error)?.message ?? e)); app.exit(1) })
}
