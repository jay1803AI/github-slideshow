// Drives the real Electron app against local stand-ins. Usage: node tests/e2e.mjs
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { startMocks } from './mocks.mjs'

const require = createRequire(import.meta.url)
const { _electron } = require(process.env.PLAYWRIGHT ?? 'playwright')
const shots = 'test-output'
mkdirSync(shots, { recursive: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(fn, what, ms = 12000) {
  const end = Date.now() + ms
  let v
  while (Date.now() < end) { v = await fn(); if (v) return v; await wait(40) }
  throw new Error(`Timed out: ${what}`)
}

async function launch({ audio, settings = {}, mocks, keys = true, extra = [] }) {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-'))
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(settings))
  const { ELECTRON_RUN_AS_NODE, NODE_OPTIONS, ...env } = process.env
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream',
      ...(audio ? [`--use-file-for-fake-audio-capture=${join(process.cwd(), 'tests/fixtures', audio)}%noloop`] : []), ...extra, '.'],
    env: { ...env, JARVIS_USER_DATA: dir, JARVIS_TEST_URLS: JSON.stringify(mocks.urls),
      ...(keys ? { GROQ_API_KEY: 'gsk_test_secret_1', FISH_API_KEY: 'fish_test_secret_2', FISH_VOICE_ID: 'voice123' } : { GROQ_API_KEY: '', FISH_API_KEY: '', FISH_VOICE_ID: '' }) }
  })
  const page = await until(() => app.windows().find((w) => w.url().includes('/main/')), 'main window')
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))
  const state = () => page.locator('#status').textContent()
  const is = (s, ms) => until(async () => (await state()) === s, `state ${s}`, ms)
  const shot = (name) => page.screenshot({ path: `${shots}/${name}.png` })
  current = { app, errors, log: () => existsSync(join(dir, 'jarvis.log')) ? readFileSync(join(dir, 'jarvis.log'), 'utf8') : '(no log)' }
  return { app, page, errors, state, is, shot, dir, log: () => readFileSync(join(dir, 'jarvis.log'), 'utf8') }
}

let current
const tests = {
  async interface() {
    const mocks = await startMocks({ msPerChar: 55 })
    const j = await launch({ mocks })
    await wait(1300); await j.shot('1-boot')
    await j.is('idle', 20000); await wait(900); await j.shot('2-idle')
    await j.page.keyboard.press('d'); await wait(400); await j.shot('3-debug'); await j.page.keyboard.press('d')
    mocks.options.llmDelay = 250
    await j.page.keyboard.press('Enter'); await j.page.keyboard.type('What time is it?'); await wait(200)
    await j.page.keyboard.press('Enter')
    await j.is('thinking'); await wait(700); await j.shot('4-thinking')
    await j.is('speaking'); await wait(1500); await j.shot('5-speaking')
    await j.is('idle', 25000)
    // Locked down: no Node, no raw IPC, keys nowhere in the page.
    const seen = await j.page.evaluate(() => ({ node: typeof globalThis.process, req: typeof globalThis.require, api: Object.keys(window.jarvis), html: document.documentElement.outerHTML }))
    assert.equal(seen.node, 'undefined'); assert.equal(seen.req, 'undefined')
    assert(!seen.api.includes('ipcRenderer')); assert(!/secret/.test(seen.html))
    assert(!/secret/.test(j.log()), 'a key reached the log')
    assert.equal(await j.page.evaluate(() => new Promise((r) => setTimeout(() => { try { r(new Function('return 1')()) } catch { r('blocked') } }, 0))), 'blocked')
    assert.equal(await j.page.evaluate(() => fetch('https://example.com').then(() => 'open', () => 'blocked')), 'blocked')
    // Resized, compact, hidden.
    const size = (w, h) => j.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h])
    await size(620, 355); await wait(500); await j.shot('6-small')
    await size(1000, 900); await wait(500); await j.shot('7-tall')
    await j.page.keyboard.press('c'); await wait(1300); await j.shot('8-compact')
    assert.equal(await j.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop()), true)
    await j.page.keyboard.press('c')
    await j.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await wait(200)
    assert.equal(await j.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()), false, 'close hides to the tray')
    assert.deepEqual(j.errors.filter((e) => !/example\.com|Content Security|unsafe-eval/.test(e)), [])
    const pid = j.app.process().pid
    await j.app.evaluate(({ app }) => { setTimeout(() => app.quit(), 10) }).catch(() => {})
    await until(() => { try { process.kill(pid, 0); return false } catch { return true } }, 'full exit', 8000)
    mocks.close()
  },

  async holdToTalk() {
    const mocks = await startMocks({ msPerChar: 30 })
    const j = await launch({ mocks, audio: 'question.wav' })
    await j.page.keyboard.press('x') // skip the boot sequence
    await j.is('idle', 20000)
    await j.page.keyboard.down('Space'); await j.is('listening'); await wait(1500); await j.shot('9-listening')
    await j.page.keyboard.up('Space')
    await j.is('speaking'); await j.is('idle', 20000)
    assert.equal(mocks.seen.stt.length, 1)
    assert(mocks.seen.stt[0].length > 16000 * 2, 'more than a second of audio was sent')
    console.log('   ', j.log().split('\n').find((l) => l.includes('timing')))
    await j.app.close(); mocks.close()
  },

  async handsFree() {
    // One recording: "Hey Jarvis", then a question, all heard through the microphone.
    const mocks = await startMocks({ msPerChar: 30 })
    const j = await launch({ mocks, audio: 'conversation.wav', settings: { handsFree: true } })
    await j.page.keyboard.press('x')
    await j.is('listening', 30000)
    assert.equal(mocks.seen.stt.length, 0, 'nothing is sent before the wake word')
    await j.is('speaking', 20000)
    assert.equal(mocks.seen.stt.length, 1)
    console.log('   ', j.log().split('\n').find((l) => l.includes('timing')))
    await j.is('listening', 20000) // follow-up window
    await j.is('idle', 12000)
    await j.app.close(); mocks.close()
  },

  async interruption() {
    const mocks = await startMocks({ msPerChar: 120, transcript: 'Stop, one moment.' })
    const j = await launch({ mocks, audio: 'late_speech.wav', settings: { handsFree: true } })
    await j.page.keyboard.press('x'); await j.is('idle', 20000)
    await j.page.keyboard.press('Enter'); await j.page.keyboard.type('Tell me a story'); await j.page.keyboard.press('Enter')
    await j.is('speaking')
    await j.is('listening', 20000)
    await until(() => mocks.seen.stt.length === 1, 'the interruption is transcribed')
    await until(() => mocks.seen.chat.length === 2, 'and answered')
    const kept = mocks.seen.chat[1].messages.filter((m) => m.role === 'assistant').at(-1)?.content ?? ''
    console.log('    remembered:', JSON.stringify(kept))
    assert(kept.length < 90, 'only the words that were heard are kept')
    await j.app.close(); mocks.close()
  },

  async firstRun() {
    const mocks = await startMocks()
    const j = await launch({ mocks, keys: false })
    await j.page.keyboard.press('x'); await j.is('idle', 20000)
    const s = await until(() => j.app.windows().find((w) => w.url().includes('/settings/')), 'settings opens by itself')
    await s.waitForSelector('#groqState:has-text("Not set")')
    await s.fill('#groq', 'gsk_typed_secret'); await s.fill('#fish', 'fish_typed_secret'); await s.fill('#voiceId', 'voice123')
    await s.click('button[type=submit]')
    await s.waitForSelector('#groqState:has-text("Saved")')
    assert.equal(await s.inputValue('#groq'), '', 'the key box is cleared')
    assert(!JSON.stringify(await s.evaluate(() => window.settings.get())).includes('secret'), 'keys cannot be read back')
    await s.click('#test'); await s.waitForSelector('#result:has-text("voice found: Test Voice")')
    await s.screenshot({ path: `${shots}/10-settings.png` })
    for (const f of ['keys.json', 'settings.json', 'jarvis.log']) if (existsSync(join(j.dir, f))) assert(!readFileSync(join(j.dir, f), 'utf8').includes('typed_secret'), `plain-text key in ${f}`)
    await j.app.close(); mocks.close()
  }
}

const only = process.argv.slice(2)
const names = Object.keys(tests).filter((n) => !only.length || only.includes(n))
let failed = 0
for (const n of names) {
  const t = Date.now()
  try { await tests[n](); console.log(`✓ ${n} (${((Date.now() - t) / 1000).toFixed(1)} s)`) }
  catch (e) { failed++; console.log(`✗ ${n}: ${e.stack}\n${current?.errors.slice(0, 6).join('\n')}\n${current?.log().slice(-800)}`); await current?.app.close().catch(() => {}) }
}
process.exit(failed ? 1 : 0)
