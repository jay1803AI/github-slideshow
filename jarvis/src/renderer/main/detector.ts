import type { InferenceSession, Tensor as OrtTensor } from 'onnxruntime-web'

type Ort = typeof import('onnxruntime-web')

/** Silero VAD: probability that a 512-sample frame at 16 kHz contains speech. */
export class Vad {
  private context = new Float32Array(64)
  private state: OrtTensor
  private sr: OrtTensor
  constructor(private ort: Ort, private session: InferenceSession) {
    this.state = new ort.Tensor('float32', new Float32Array(256), [2, 1, 128])
    this.sr = new ort.Tensor('int64', BigInt64Array.from([16000n]), [])
  }
  reset(): void {
    this.context.fill(0)
    this.state = new this.ort.Tensor('float32', new Float32Array(256), [2, 1, 128])
  }
  async score(frame: Float32Array): Promise<number> {
    const input = new Float32Array(576)
    input.set(this.context); input.set(frame, 64)
    this.context = input.slice(512)
    const out = await this.session.run({ input: new this.ort.Tensor('float32', input, [1, 576]), state: this.state, sr: this.sr })
    this.state = out.stateN
    return (out.output.data as Float32Array)[0]
  }
}

/** openWakeWord: melspectrogram, then speech embeddings, then a small classifier. All local. */
export class WakeWord {
  private audio = new Float32Array(0)
  private tail = new Float32Array(480)
  private mels: Float32Array[] = []
  private embeddings: Float32Array[] = []
  constructor(private ort: Ort, private mel: InferenceSession, private embed: InferenceSession, private word: InferenceSession) {}

  reset(): void {
    this.audio = new Float32Array(0)
    this.tail.fill(0)
    this.mels = Array.from({ length: 76 }, () => new Float32Array(32).fill(1))
    this.embeddings = []
  }

  /** Returns the highest score seen in this audio, or 0 while warming up. */
  async feed(frame: Float32Array): Promise<number> {
    if (!this.mels.length) this.reset()
    const joined = new Float32Array(this.audio.length + frame.length)
    joined.set(this.audio); joined.set(frame, this.audio.length)
    let best = 0
    let at = 0
    for (; joined.length - at >= 1280; at += 1280) best = Math.max(best, await this.step(joined.subarray(at, at + 1280)))
    this.audio = joined.slice(at)
    return best
  }

  private async step(chunk: Float32Array): Promise<number> {
    const { Tensor } = this.ort
    const input = new Float32Array(1760)
    input.set(this.tail)
    // The models expect samples on the 16-bit scale.
    for (let i = 0; i < 1280; i++) input[480 + i] = chunk[i] * 32767
    this.tail = input.slice(1280)
    const mel = (await this.mel.run({ [this.mel.inputNames[0]]: new Tensor('float32', input, [1, 1760]) }))[this.mel.outputNames[0]].data as Float32Array
    for (let i = 0; i + 32 <= mel.length; i += 32) this.mels.push(mel.slice(i, i + 32).map((v) => v / 10 + 2))
    this.mels = this.mels.slice(-76)
    const window = new Float32Array(76 * 32)
    this.mels.forEach((m, i) => window.set(m, i * 32))
    const e = (await this.embed.run({ [this.embed.inputNames[0]]: new Tensor('float32', window, [1, 76, 32, 1]) }))[this.embed.outputNames[0]].data as Float32Array
    this.embeddings.push(e.slice(0, 96))
    this.embeddings = this.embeddings.slice(-16)
    if (this.embeddings.length < 16) return 0
    const features = new Float32Array(16 * 96)
    this.embeddings.forEach((x, i) => features.set(x, i * 96))
    const out = await this.word.run({ [this.word.inputNames[0]]: new Tensor('float32', features, [1, 16, 96]) })
    return (out[this.word.outputNames[0]].data as Float32Array)[0]
  }
}
