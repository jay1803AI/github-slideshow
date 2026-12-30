import type { AudioPrefs, JarvisApi, ListenMode, State } from '../../shared/types'
import type { FromDetector, ToDetector } from './detector.worker'

const FRAME_MS = 32
const PREROLL = 12            // 384 ms kept from before speech is detected
const END_SILENCE = 14        // 448 ms of quiet ends an utterance
const NO_SPEECH_MS = 7000
const MAX_FRAMES = 60_000 / FRAME_MS
const BARGE_IN_FRAMES = 4     // 128 ms of speech interrupts a reply
const WAKE_THRESHOLD = 0.5

/** The microphone. Audio leaves this class only as a finished utterance, never while waiting for the wake word. */
export class Ears {
  level = 0
  private ctx?: AudioContext
  private stream?: MediaStream
  private worker: Worker
  private detectorReady = false
  private prefs?: AudioPrefs
  private state: State = 'boot'
  private mode: ListenMode = 'hold'
  private recent: Float32Array[] = []
  private taken: Float32Array[] | null = null
  private speech = false
  private silent = 0
  private streak = 0
  private since = 0
  private lastSpeechAt = 0
  private opening = 0

  constructor(private api: JarvisApi, private onBargeIn: () => void) {
    this.worker = new Worker(new URL('./detector.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (e: MessageEvent<FromDetector>) => this.detected(e.data)
    this.worker.onerror = (e) => console.error('detector', e.message)
  }

  async apply(prefs: AudioPrefs): Promise<void> {
    const same = this.prefs && this.prefs.micId === prefs.micId && this.prefs.muted === prefs.muted
    this.prefs = prefs
    if (same && this.stream) return
    this.close()
    if (!prefs.muted) await this.open(prefs.micId)
  }

  private async open(micId: string): Promise<void> {
    const ticket = ++this.opening
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(micId ? { deviceId: { exact: micId } } : {}) }
      })
      const ctx = new AudioContext({ sampleRate: 16000 })
      await ctx.audioWorklet.addModule('/capture-worklet.js')
      if (ticket !== this.opening) { stream.getTracks().forEach((t) => t.stop()); void ctx.close(); return }
      const node = new AudioWorkletNode(ctx, 'capture', { numberOfOutputs: 0 })
      node.port.onmessage = (e: MessageEvent<Float32Array>) => this.frame(e.data)
      ctx.createMediaStreamSource(stream).connect(node)
      stream.getAudioTracks()[0].onended = () => { this.close(); this.api.micProblem('missing') }
      this.stream = stream
      this.ctx = ctx
    } catch (e) {
      const name = (e as DOMException).name
      if (micId && (name === 'OverconstrainedError' || name === 'NotFoundError')) return this.open('')
      this.api.micProblem(name === 'NotAllowedError' ? 'denied' : 'missing')
    }
  }

  private close(): void {
    this.opening++
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop() })
    void this.ctx?.close()
    this.stream = this.ctx = undefined
    this.level = 0
    this.recent = []
  }

  get live(): boolean { return !!this.stream }

  setState(state: State, mode?: ListenMode): void {
    const was = this.state
    this.state = state
    if (state === 'listening' && was !== 'listening') {
      this.mode = mode ?? 'hold'
      this.taken = this.mode === 'vad' ? [...this.recent] : this.recent.slice(-4)
      // Someone who interrupted is already talking.
      this.speech = this.streak >= BARGE_IN_FRAMES
      this.silent = 0
      this.since = this.lastSpeechAt = Date.now()
    } else if (state !== 'listening') this.taken = null
    if (state !== 'speaking' && state !== 'listening') this.streak = 0
  }

  /** Ends the current utterance now: key released, or shortcut pressed again. */
  finish(): void {
    if (!this.taken) return
    const heldLongEnough = Date.now() - this.since > 250
    if (this.mode === 'hold' ? heldLongEnough : this.speech) this.deliver(this.mode === 'hold' ? Date.now() : this.lastSpeechAt)
    else { this.taken = null; this.api.stopListening() }
  }

  private frame(f: Float32Array): void {
    let sum = 0
    for (const v of f) sum += v * v
    const rms = Math.min(1, Math.sqrt(sum / f.length) * 7)
    this.level += (rms - this.level) * (rms > this.level ? 0.6 : 0.2)

    const mode: ToDetector['mode'] | null =
      (this.state === 'listening' && this.mode === 'vad') || (this.state === 'speaking' && this.prefs?.handsFree) ? 'vad'
        : this.state === 'idle' && this.prefs?.handsFree ? 'wake' : null
    if (this.taken) {
      this.taken.push(f)
      if (this.taken.length > MAX_FRAMES) return this.finish()
      if (this.mode === 'vad' && !this.speech) {
        this.taken = this.taken.slice(-PREROLL)
        if (Date.now() - this.since > NO_SPEECH_MS) { this.taken = null; this.api.stopListening() }
      }
    }
    this.recent.push(f)
    if (this.recent.length > PREROLL) this.recent.shift()
    if (mode && this.detectorReady) {
      const copy = f.slice()
      this.worker.postMessage({ frame: copy, at: Date.now(), mode } satisfies ToDetector, [copy.buffer])
    }
  }

  private detected(m: FromDetector): void {
    if (m.type === 'ready') { this.detectorReady = true; return }
    if (m.type === 'failed') { console.error('detector', m.message); return }
    if (m.type === 'wake') { if (m.score > WAKE_THRESHOLD && this.state === 'idle') this.api.wake(); return }
    const talking = m.score > 0.5
    this.streak = talking ? this.streak + 1 : 0
    if (this.state === 'speaking') {
      if (this.streak === BARGE_IN_FRAMES && m.score > 0.6) this.onBargeIn()
      else if (this.streak >= BARGE_IN_FRAMES) this.streak = BARGE_IN_FRAMES - 1
      return
    }
    if (this.state !== 'listening' || !this.taken || this.mode !== 'vad') return
    if (talking) { if (this.streak >= 2) this.speech = true; this.silent = 0; this.lastSpeechAt = m.at }
    else if (this.speech && m.score < 0.35 && ++this.silent >= END_SILENCE) this.deliver(this.lastSpeechAt)
  }

  private deliver(endedAt: number): void {
    const frames = this.taken ?? []
    this.taken = null
    const pcm = new Int16Array(frames.length * 512)
    frames.forEach((f, i) => { for (let j = 0; j < 512; j++) pcm[i * 512 + j] = Math.max(-1, Math.min(1, f[j])) * 32767 })
    this.api.utterance(pcm.buffer, endedAt)
  }
}
