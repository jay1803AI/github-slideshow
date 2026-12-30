import { readFileSync } from 'node:fs'
import * as ort from 'onnxruntime-web'
import { expect, it } from 'vitest'
import { Vad, WakeWord } from '../src/renderer/main/detector'

ort.env.wasm.numThreads = 1
const session = (p: string) => ort.InferenceSession.create(new Uint8Array(readFileSync(p)))
const M = 'src/renderer/public/models/', F = 'tests/fixtures/'
function frames(file: string): Float32Array[] {
  const b = readFileSync(F + file)
  const start = b.indexOf('data') + 8
  const n = Math.floor((b.length - start) / 2)
  const all = Float32Array.from({ length: n }, (_, i) => b.readInt16LE(start + i * 2) / 32768)
  return Array.from({ length: Math.floor(n / 512) }, (_, i) => all.slice(i * 512, i * 512 + 512))
}
async function wakeScore(model: string, file: string): Promise<number> {
  const w = new WakeWord(ort, await session(M + 'melspectrogram.onnx'), await session(M + 'embedding_model.onnx'), await session(model))
  let best = 0
  // A little silence first, as in real use.
  for (let i = 0; i < 50; i++) await w.feed(new Float32Array(512))
  for (const f of frames(file)) best = Math.max(best, await w.feed(f))
  return best
}

it('the wake pipeline matches openWakeWord on its own reference recording', async () => {
  expect(await wakeScore(F + 'alexa_v0.1.onnx', 'alexa_test.wav')).toBeGreaterThan(0.5)
}, 30000)
it('"Hey Jarvis" wakes it; other speech and other wake words do not', async () => {
  const s = Object.fromEntries(await Promise.all(['hey_jarvis.wav', 'hey_jarvis_gb.wav', 'other.wav', 'question.wav', 'alexa_test.wav'].map(async (f) => [f, await wakeScore(M + 'hey_jarvis_v0.1.onnx', f)])))
  console.log(s)
  expect(Math.max(s['hey_jarvis.wav'], s['hey_jarvis_gb.wav'])).toBeGreaterThan(0.5)
  for (const f of ['other.wav', 'question.wav', 'alexa_test.wav']) expect(s[f]).toBeLessThan(0.2)
}, 30000)
it('speech detection separates talking from silence', async () => {
  const v = new Vad(ort, await session(M + 'silero_vad.onnx'))
  const p: number[] = []
  for (const f of frames('question.wav')) p.push(await v.score(f))
  expect(Math.max(...p.slice(0, 50))).toBeLessThan(0.3)
  expect(p.filter((x) => x > 0.5).length).toBeGreaterThan(15)
  expect(p.at(-1)).toBeLessThan(0.35)
}, 30000)
