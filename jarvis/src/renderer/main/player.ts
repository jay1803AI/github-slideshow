import type { JarvisApi } from '../../shared/types'

const RATE = 24000
const LEAD = 0.04

/** Plays streamed speech without gaps, and measures what is really being heard. */
export class Player {
  amplitude = 0
  readonly spectrum = new Float32Array(8)
  turn = 0
  private ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' })
  private analyser = this.ctx.createAnalyser()
  private live = new Set<AudioBufferSourceNode>()
  private nextAt = 0
  private scheduledMs = 0
  private ended = false
  private playing = false
  private bins: Uint8Array<ArrayBuffer>
  private wave: Float32Array<ArrayBuffer>

  constructor(private api: JarvisApi) {
    this.analyser.fftSize = 1024
    this.analyser.smoothingTimeConstant = 0.5
    this.analyser.connect(this.ctx.destination)
    this.bins = new Uint8Array(this.analyser.frequencyBinCount)
    this.wave = new Float32Array(this.analyser.fftSize)
  }

  async setSpeaker(id: string): Promise<void> {
    const ctx = this.ctx as AudioContext & { setSinkId?(id: string): Promise<void> }
    await ctx.setSinkId?.(id).catch(() => ctx.setSinkId?.(''))
  }

  get playedMs(): number { return Math.max(0, this.scheduledMs - Math.max(0, this.nextAt - this.ctx.currentTime) * 1000) }

  push(turn: number, data: ArrayBuffer): void {
    if (turn !== this.turn) { this.stop(); this.turn = turn; this.scheduledMs = 0; this.ended = false }
    void this.ctx.resume()
    const pcm = new Int16Array(data)
    if (!pcm.length) return
    const buffer = this.ctx.createBuffer(1, pcm.length, RATE)
    const out = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.connect(this.analyser)
    const at = Math.max(this.nextAt, this.ctx.currentTime + (this.playing ? 0 : LEAD))
    src.start(at)
    this.nextAt = at + buffer.duration
    this.scheduledMs += buffer.duration * 1000
    this.live.add(src)
    src.onended = () => {
      this.live.delete(src)
      if (this.live.size || !this.playing) return
      this.playing = false
      this.report(this.ended ? 'done' : 'drain')
    }
    if (!this.playing) { this.playing = true; this.report('start') }
  }

  end(turn: number): void {
    if (turn !== this.turn) return
    this.ended = true
    if (!this.playing) this.report('done')
  }

  stop(): void {
    this.playing = false
    for (const s of this.live) { s.onended = null; s.stop() }
    this.live.clear()
    this.nextAt = 0
  }

  /** Call once per rendered frame. */
  measure(): void {
    if (!this.playing) { this.amplitude *= 0.8; for (let i = 0; i < 8; i++) this.spectrum[i] *= 0.8; return }
    this.analyser.getFloatTimeDomainData(this.wave)
    let sum = 0
    for (const v of this.wave) sum += v * v
    const rms = Math.min(1, Math.sqrt(sum / this.wave.length) * 5)
    this.amplitude += (rms - this.amplitude) * 0.5
    this.analyser.getByteFrequencyData(this.bins)
    // Eight bands, doubling in width, from about 90 Hz to 8 kHz.
    let lo = 4
    for (let b = 0; b < 8; b++) {
      const hi = Math.min(this.bins.length, Math.ceil(lo * 1.78) + 1)
      let peak = 0
      for (let i = lo; i < hi; i++) peak = Math.max(peak, this.bins[i])
      this.spectrum[b] = peak / 255
      lo = hi
    }
  }

  private report(type: 'start' | 'drain' | 'done'): void { this.api.playback({ turn: this.turn, type, playedMs: this.playedMs }) }
}
