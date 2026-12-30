// Checks a packaged build: starts with no .env, asks for keys, carries no secrets, exits fully.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const { _electron } = require('playwright')
const exe = process.argv[2]
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { const v = await fn(); if (v) return v; await wait(50) } throw new Error(`Timed out: ${what}`) }
const list = require('@electron/asar').listPackage(join(exe, '../resources/app.asar'))
assert(!list.some((f) => /\.env|tests|fixtures/.test(f)), 'nothing private is packaged')
const dir = mkdtempSync(join(tmpdir(), 'jarvis-pkg-'))
const { NODE_OPTIONS, ...env } = process.env
const args = ['--no-sandbox', `--user-data-dir=${dir}`, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream']
const app = await _electron.launch({ executablePath: exe, args, env: { ...env, GROQ_API_KEY: 'must_be_ignored', JARVIS_TEST_URLS: '{"groq":"http://127.0.0.1:1"}' } })
const page = await until(() => app.windows().find((w) => w.url().startsWith('app://jarvis/main/')), 'main window')
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await page.keyboard.press('x')
await until(async () => (await page.locator('#status').textContent()) === 'idle', 'idle')
const s = await until(() => app.windows().find((w) => w.url().includes('/settings/')), 'settings on first launch')
await s.waitForSelector('#groqState:has-text("Not set")')
await wait(1500)
assert.deepEqual(errors, [])
const second = spawnSync(exe, args, { env, timeout: 15000 })
assert.equal(second.status, 0, 'a second copy hands over and exits')
const pid = app.process().pid
await app.evaluate(({ app }) => { setTimeout(() => app.quit(), 10) }).catch(() => {})
await until(() => { try { process.kill(pid, 0); return false } catch { return true } }, 'exit')
assert(!/unhandled/.test(readFileSync(join(dir, 'jarvis.log'), { encoding: 'utf8', flag: 'a+' })))
console.log('✓ packaged app starts without .env, asks for keys, is single-instance, and exits fully')
