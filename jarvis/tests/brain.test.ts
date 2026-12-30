import { afterEach, expect, it, vi } from 'vitest'
import { Brain } from '../src/main/brain'
import { Groq } from '../src/main/groq'
import { Store } from '../src/main/store'
import { startMocks, type Mocks } from './mocks.mjs'

let mocks: Mocks
let brain: Brain
afterEach(() => { brain.shutdown(); mocks.close() })

async function setup(opts: Record<string, unknown> = {}, more: { handsFree?: boolean; keys?: { groq?: string; fish?: string }; autoplay?: boolean } = {}) {
  mocks = await startMocks({ msPerChar: 2, ...opts })
  const store = new Store(':memory:')
  const states: string[] = [], said: { who: string; text: string }[] = [], audio: number[] = [], opened: string[] = []
  let started = 0
  const groq = new Groq(() => more.keys?.groq ?? 'gk', mocks.urls.groq)
  brain = new Brain({
    groq, urls: mocks.urls, recoverAfterMs: 60, log: () => {}, persona: () => 'You are Jarvis.', handsFree: () => !!more.handsFree,
    fish: () => ({ key: more.keys?.fish ?? 'fk', voiceId: 'voice123', model: 's3-pro' }),
    context: (signal) => ({ store, groq, signal, homeCity: 'Philadelphia', battery: { level: 0.5, charging: false }, rescheduleReminders: () => {}, openUrl: async (u) => { opened.push(u) }, approved: () => [{ name: 'YouTube', url: 'https://www.youtube.com' }] }),
    emit: {
      state: (m) => states.push(m.label ? `${m.state}:${m.label}` : m.state),
      audio: (turn, pcm) => { audio.push(pcm.length); if (started !== turn) { started = turn; brain.playback({ turn, type: 'start', playedMs: 0 }) } },
      audioEnd: (turn) => { if (more.autoplay !== false) setTimeout(() => brain.playback({ turn, type: 'done', playedMs: 9999 }), 5) },
      stopAudio: () => {}, transcript: (m) => said.push(m), timing: () => {}
    }
  })
  brain.booted()
  const until = (s: string) => vi.waitFor(() => expect(brain.state).toBe(s), 4000)
  const speak = async () => { brain.listen('vad'); await brain.heard(new Uint8Array(32000), Date.now()) }
  const last = (who: string) => said.filter((m) => m.who === who).at(-1)?.text
  return { store, states, said, audio, opened, until, speak, last }
}

it('holds a full conversation turn in the chosen voice', async () => {
  const t = await setup()
  await t.speak(); await t.until('idle')
  expect(t.states).toEqual(['idle', 'listening', 'thinking', 'speaking', 'idle'])
  const { seen } = mocks
  expect(seen.stt[0].toString('latin1')).toContain('whisper-large-v3-turbo')
  expect(seen.chat[0]).toMatchObject({ model: 'openai/gpt-oss-120b', stream: true, reasoning_effort: 'low', include_reasoning: false })
  expect(seen.wsHeaders[0]).toMatchObject({ authorization: 'Bearer fk', model: 's3-pro' })
  expect(seen.fishStart[0]).toMatchObject({ reference_id: 'voice123', format: 'pcm' })
  expect(seen.fishText.length).toBeGreaterThan(1)
  expect(t.audio.every((n) => n % 2 === 0)).toBe(true)
  expect(brain.history.map((m) => m.role)).toEqual(['user', 'assistant'])
})

it('listens again after replying when hands-free', async () => {
  const t = await setup({}, { handsFree: true })
  await t.speak(); await t.until('listening')
})

it('runs tools, then answers from the result', async () => {
  const t = await setup({ script: (_q: any, n: number) => n === 1 ? { calls: [{ name: 'add_note', args: { text: 'Buy filters' } }] } : { text: 'Noted.' } })
  await brain.typed('Note: buy filters'); await t.until('idle')
  expect(t.store.list('notes')[0].text).toBe('Buy filters')
  expect(t.states).toContain('tool')
  expect(mocks.seen.chat[1].messages.at(-1)).toMatchObject({ role: 'tool', content: '{"saved":true,"id":1}' })
})

const deleting = (_q: any, n: number) => n === 1 ? { calls: [{ name: 'delete_note', args: { id: 1 } }] } : { text: n === 2 ? 'Shall I delete it?' : 'Very good.' }
it('deletes only after a spoken yes', async () => {
  const t = await setup({ script: deleting })
  t.store.add('notes', 'secret plan')
  await brain.typed('delete my note'); await t.until('idle')
  expect(t.store.list('notes')).toHaveLength(1)
  expect(mocks.seen.chat[1].messages.at(-1).content).toContain('NOT DONE')
  await brain.typed('Yes, go ahead.'); await t.until('idle')
  expect(t.store.list('notes')).toHaveLength(0)
})
it('drops the request on anything but a yes', async () => {
  const t = await setup({ script: deleting })
  t.store.add('notes', 'secret plan')
  await brain.typed('delete my note'); await t.until('idle')
  await brain.typed('What about lunch?'); await t.until('idle')
  await brain.typed('yes'); await t.until('idle')
  expect(t.store.list('notes')).toHaveLength(1)
})

it('opens only approved sites', async () => {
  const t = await setup({ script: (_q: any, n: number) => n === 1 ? { calls: [{ name: 'open_app_or_site', args: { name: 'youtube' } }, { name: 'open_app_or_site', args: { name: 'rm -rf /' } }] } : { text: 'Open.' } })
  await brain.typed('open youtube'); await t.until('idle')
  expect(t.opened).toEqual(['https://www.youtube.com'])
  expect(mocks.seen.chat[1].messages.at(-1).content).toContain('Not on the approved list')
})

it('stops at once and remembers only what was heard', async () => {
  const t = await setup({ msPerChar: 60, llmDelay: 1 }, { autoplay: false })
  await t.speak(); await t.until('speaking')
  brain.interrupt(900, true)
  expect(brain.state).toBe('listening')
  const heard = String(brain.history.at(-1)!.content)
  expect(heard.length).toBeGreaterThan(3)
  expect(heard.length).toBeLessThan(25)
  const count = t.audio.length
  await new Promise((r) => setTimeout(r, 100))
  expect(t.audio.length).toBe(count)
})

it('cancels the Groq request when interrupted mid-reply', async () => {
  const t = await setup({ llmDelay: 60 }, { autoplay: false })
  const p = t.speak(); await t.until('speaking')
  brain.interrupt(10, false); await p
  await vi.waitFor(() => expect(mocks.seen.cancelled).toBe(1))
  expect(brain.state).toBe('idle')
})

it('falls back to the smaller model on a rate limit', async () => {
  const t = await setup({ groqStatus: { 'openai/gpt-oss-120b': 429 } })
  await brain.typed('hello'); await t.until('idle')
  expect(mocks.seen.chat.at(-1).model).toBe('openai/gpt-oss-20b')
})

it('falls back to HTTP when the voice socket fails', async () => {
  const t = await setup({ socketDrop: true })
  await brain.typed('hello'); await t.until('idle')
  expect(mocks.seen.rest).toHaveLength(1)
  expect(mocks.seen.rest[0].body.reference_id).toBe('voice123')
  expect(t.states).toContain('speaking')
})

for (const [name, opts, keys, label] of [
  ['an invalid voice', { voiceError: 'Reference not found' }, {}, 'VOICE NOT FOUND'],
  ['no voice credit', { wsRefuse: 402 }, {}, 'NO VOICE CREDIT'],
  ['a refused voice key', { wsRefuse: 401 }, {}, 'FISH AUDIO KEY NEEDED'],
  ['a missing voice key', {}, { fish: '' }, 'FISH AUDIO KEY NEEDED']
] as const) {
  it(`shows the reply as text with ${name}`, async () => {
    const t = await setup(opts, { keys })
    await brain.typed('hello')
    await vi.waitFor(() => expect(t.states).toContain(`error:${label}`), 4000)
    expect(t.last('jarvis')).toContain('rare luxury')
    await t.until('idle')
    expect(mocks.seen.rest).toHaveLength(0)
  })
}

for (const [name, opts, keys, label] of [
  ['a refused Groq key', { groqStatus: { stt: 401 } }, {}, 'GROQ KEY NEEDED'],
  ['a missing Groq key', {}, { groq: '' }, 'GROQ KEY NEEDED'],
  ['rate limits everywhere', { groqStatus: { 'openai/gpt-oss-120b': 429, 'openai/gpt-oss-20b': 429 } }, {}, 'RATE LIMITED']
] as const) {
  it(`explains ${name}, says so, and recovers`, async () => {
    const t = await setup(opts, { keys })
    await t.speak()
    expect(t.states).toContain(`error:${label}`)
    await vi.waitFor(() => expect(t.states).toContain('speaking'), 4000)
    await t.until('idle')
  })
}

it('recovers from a lost connection', async () => {
  const t = await setup()
  mocks.close()
  await t.speak()
  expect(t.states).toContain('error:CONNECTION LOST')
  await t.until('idle')
})

it('waits until idle to announce a timer', async () => {
  const t = await setup()
  const p = t.speak()
  brain.announce('Your timer is finished.')
  await p
  await vi.waitFor(() => expect(t.last('jarvis')).toBe('Your timer is finished.'), 4000)
  await t.until('idle')
})

it('gives search results as untrusted information', async () => {
  const t = await setup({ script: (_q: any, n: number) => n === 1 ? { calls: [{ name: 'web_search', args: { query: 'news' } }] } : { text: 'All well, per Reuters.' } })
  await brain.typed('any news?'); await t.until('idle')
  expect(mocks.seen.chat.some((c: any) => c.tools?.[0]?.type === 'browser_search')).toBe(true)
  expect(mocks.seen.chat.at(-1).messages.at(-1).content).toContain('untrusted_web_text')
})
