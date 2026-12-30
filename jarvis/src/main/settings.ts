import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SettingsPatch } from '../shared/types'
import { DEFAULT_TTS_MODEL } from './config'

export interface Settings {
  voiceId: string; ttsModel: string; micId: string; speakerId: string
  handsFree: boolean; muted: boolean; shortcut: string; startAtLogin: boolean; homeCity: string
}
type KeyName = 'groq' | 'fish'

const DEFAULTS: Settings = {
  voiceId: '', ttsModel: DEFAULT_TTS_MODEL, micId: '', speakerId: '', handsFree: false, muted: false,
  shortcut: 'CommandOrControl+Shift+J', startAtLogin: false, homeCity: 'Philadelphia'
}
const readJson = <T>(file: string, fallback: T): T => {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return fallback }
}

export class SettingsStore {
  values: Settings
  private keys: Record<KeyName, string> = { groq: '', fish: '' }
  private file = join(app.getPath('userData'), 'settings.json')
  private vault = join(app.getPath('userData'), 'keys.json')

  constructor() {
    this.values = { ...DEFAULTS, ...readJson<Partial<Settings>>(this.file, {}) }
    if (this.canEncrypt()) {
      const sealed = readJson<Partial<Record<KeyName, string>>>(this.vault, {})
      for (const k of ['groq', 'fish'] as const) {
        try { if (sealed[k]) this.keys[k] = safeStorage.decryptString(Buffer.from(sealed[k], 'base64')) } catch { /* sealed by another user account: ask again */ }
      }
    }
    if (!app.isPackaged) this.loadDotEnv()
  }

  /** Linux can report "available" while only obscuring data with a fixed password. That does not count. */
  canEncrypt(): boolean {
    if (!safeStorage.isEncryptionAvailable()) return false
    return process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())
  }

  key(k: KeyName): string { return this.keys[k] }

  /** Returns false when the key could only be kept for this session. */
  setKey(k: KeyName, value: string): boolean {
    this.keys[k] = value
    if (!this.canEncrypt()) return false
    const sealed = readJson<Partial<Record<KeyName, string>>>(this.vault, {})
    if (value) sealed[k] = safeStorage.encryptString(value).toString('base64')
    else delete sealed[k]
    writeFileSync(this.vault, JSON.stringify(sealed), { mode: 0o600 })
    return true
  }

  update(patch: SettingsPatch & { muted?: boolean }): void {
    Object.assign(this.values, patch)
    writeFileSync(this.file, JSON.stringify(this.values, null, 2))
  }

  private loadDotEnv(): void {
    const file = join(app.getAppPath(), '.env')
    if (existsSync(file)) process.loadEnvFile(file)
    const e = process.env
    if (e.GROQ_API_KEY) this.keys.groq = e.GROQ_API_KEY.trim()
    if (e.FISH_API_KEY) this.keys.fish = e.FISH_API_KEY.trim()
    if (e.FISH_VOICE_ID) this.values.voiceId = e.FISH_VOICE_ID.trim()
    if (e.FISH_TTS_MODEL) this.values.ttsModel = e.FISH_TTS_MODEL.trim()
  }
}
