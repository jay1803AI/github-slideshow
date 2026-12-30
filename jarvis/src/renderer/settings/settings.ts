import type { SettingsApi, SettingsPatch } from '../../shared/types'

const api = (window as unknown as { settings: SettingsApi }).settings
const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T
const result = $<HTMLPreElement>('result')
const TEXT = ['voiceId', 'ttsModel', 'shortcut', 'homeCity'] as const

async function devices(micId: string, speakerId: string): Promise<void> {
  // Device names are hidden until microphone access has been granted.
  await navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop())).catch(() => {})
  const all = await navigator.mediaDevices.enumerateDevices()
  for (const [id, kind, chosen] of [['micId', 'audioinput', micId], ['speakerId', 'audiooutput', speakerId]] as const) {
    const options = all.filter((d) => d.kind === kind && !['default', 'communications', ''].includes(d.deviceId))
    $<HTMLSelectElement>(id).replaceChildren(new Option('System default', ''), ...options.map((d) => new Option(d.label || 'Unnamed device', d.deviceId)))
    $<HTMLSelectElement>(id).value = options.some((d) => d.deviceId === chosen) ? chosen : ''
  }
}

async function refresh(): Promise<void> {
  const s = await api.get()
  $('warning').hidden = s.canEncrypt
  $('groqState').textContent = s.hasGroq ? 'Saved' : 'Not set'
  $('fishState').textContent = s.hasFish ? 'Saved' : 'Not set'
  for (const k of TEXT) $(k).value = s[k]
  $('handsFree').checked = s.handsFree
  $('startAtLogin').checked = s.startAtLogin
  await devices(s.micId, s.speakerId)
}

$('shortcut').addEventListener('keydown', (e) => {
  if (e.key === 'Tab') return
  e.preventDefault()
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
  const mods = [(e.ctrlKey || e.metaKey) && 'CommandOrControl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean)
  const key = /^Key[A-Z]$|^Digit\d$/.test(e.code) ? e.code.slice(-1) : /^F\d{1,2}$|^Space$/.test(e.code) ? e.code : ''
  if (mods.length && key) $('shortcut').value = [...mods, key].join('+')
})

$<HTMLFormElement>('keys').addEventListener('submit', async (e) => {
  e.preventDefault()
  const lines: string[] = []
  for (const which of ['groq', 'fish'] as const) {
    const box = $(which)
    if (!box.value.trim()) continue
    const r = await api.setKey(which, box.value)
    box.value = ''
    lines.push(`${which === 'groq' ? 'Groq' : 'Fish Audio'} key: ${r.message}`)
  }
  const patch: SettingsPatch = {
    micId: $<HTMLSelectElement>('micId').value, speakerId: $<HTMLSelectElement>('speakerId').value,
    handsFree: $('handsFree').checked, startAtLogin: $('startAtLogin').checked
  }
  for (const k of TEXT) patch[k] = $(k).value
  lines.push((await api.save(patch)).message)
  result.textContent = lines.join('\n')
  await refresh()
})

$<HTMLButtonElement>('test').addEventListener('click', async () => {
  const b = $<HTMLButtonElement>('test')
  b.disabled = true
  result.textContent = 'Checking…'
  result.textContent = (await api.test().catch((e: Error) => [e.message])).join('\n')
  b.disabled = false
})

void refresh()
