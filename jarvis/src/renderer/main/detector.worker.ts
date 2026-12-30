import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import { Vad, WakeWord } from './detector'

ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(mjsUrl, self.location.href).href }

export type ToDetector = { frame: Float32Array; at: number; mode: 'vad' | 'wake' }
export type FromDetector = { type: 'ready' } | { type: 'failed'; message: string } | { type: 'vad' | 'wake'; score: number; at: number }

const model = (name: string) => ort.InferenceSession.create(new URL(`/models/${name}.onnx`, self.location.origin === 'null' ? self.location.href : self.location.origin).href)
const reply = (m: FromDetector) => self.postMessage(m)

async function start() {
  const [silero, mel, embed, word] = await Promise.all(['silero_vad', 'melspectrogram', 'embedding_model', 'hey_jarvis_v0.1'].map(model))
  const vad = new Vad(ort as never, silero)
  const wake = new WakeWord(ort as never, mel, embed, word)
  let mode = ''
  let queue = Promise.resolve()
  self.onmessage = (e: MessageEvent<ToDetector>) => {
    const m = e.data
    queue = queue.then(async () => {
      if (m.mode !== mode) { mode = m.mode; vad.reset(); wake.reset() }
      const score = m.mode === 'vad' ? await vad.score(m.frame) : await wake.feed(m.frame)
      reply({ type: m.mode, score, at: m.at })
    }).catch((err) => reply({ type: 'failed', message: String(err) }))
  }
  reply({ type: 'ready' })
}
start().catch((e) => reply({ type: 'failed', message: String(e) }))
