import WebSocket from 'ws'
import { decode, encode } from '@msgpack/msgpack'
import { SAMPLE_RATE, URLS } from './config'
import { ServiceError, toServiceError } from './errors'

export interface FishConfig { key: string; voiceId: string; model: string }
export interface SpeechHandlers {
  audio(pcm: Uint8Array): void
  end(): void
  fail(e: ServiceError): void
}

export function fishError(status: number, detail: string): ServiceError {
  if (/reference|voice|model.*not found/i.test(detail) && status !== 401 && status !== 402) return new ServiceError('voice-id', detail)
  if (status === 401 || status === 403) return new ServiceError('fish-key', detail)
  if (status === 402 || /insufficient|credit|balance|payment/i.test(detail)) return new ServiceError('fish-credit', detail)
  if (status === 404) return new ServiceError('voice-id', detail)
  if (status === 429 || /concurren|rate limit/i.test(detail)) return new ServiceError('rate-limit', detail)
  return new ServiceError('unknown', `Fish Audio ${status || ''} ${detail}`.trim())
}

/** One spoken reply. Streams over the live WebSocket, and finishes over HTTP if the socket fails. */
export class Speech {
  private ws?: WebSocket
  private open = false
  private queue: string[] = []
  private all = ''
  private ending = false
  private gotAudio = false
  private closed = false
  private rest?: AbortController
  private carry = new Uint8Array(0)

  constructor(private cfg: FishConfig, private on: SpeechHandlers, private urls = URLS) {
    if (!cfg.key) { queueMicrotask(() => this.fail(new ServiceError('fish-key'))); return }
    if (!cfg.voiceId) { queueMicrotask(() => this.fail(new ServiceError('voice-id', 'No voice ID set'))); return }
    this.connect()
  }

  say(phrase: string): void {
    if (this.closed) return
    this.all += phrase
    if (this.open) this.sendPhrase(phrase)
    else this.queue.push(phrase)
  }

  finish(): void {
    if (this.closed || this.ending) return
    this.ending = true
    if (this.open) this.send({ event: 'stop' })
  }

  cancel(): void {
    this.closed = true
    this.rest?.abort()
    this.ws?.terminate()
  }

  private params(text: string): object {
    return { text, format: 'pcm', sample_rate: SAMPLE_RATE, reference_id: this.cfg.voiceId, latency: 'balanced', chunk_length: 100, normalize: true }
  }

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.cfg.key}`, model: this.cfg.model }
  }

  private connect(): void {
    const ws = new WebSocket(this.urls.fishLive, { headers: this.headers(), handshakeTimeout: 5000 })
    this.ws = ws
    ws.on('open', () => {
      this.open = true
      this.send({ event: 'start', request: this.params('') })
      for (const p of this.queue.splice(0)) this.sendPhrase(p)
      if (this.ending) this.send({ event: 'stop' })
    })
    ws.on('message', (raw: Buffer) => {
      if (this.closed) return
      const m = decode(raw) as { event: string; audio?: Uint8Array; reason?: string; error?: string; message?: string }
      if (m.event === 'audio' && m.audio?.length) this.emitAudio(m.audio)
      else if (m.event === 'error') this.fail(fishError(0, String(m.error ?? m.message ?? 'error')))
      else if (m.event === 'finish') {
        if (m.reason === 'error') this.socketFailed(String(m.message ?? m.error ?? 'finish error'))
        else this.complete()
      }
    })
    ws.on('unexpected-response', (_req, res) => {
      let body = ''
      res.on('data', (d) => { body += d })
      res.on('end', () => {
        const e = fishError(res.statusCode ?? 0, body.slice(0, 300))
        // A refused key, credit or voice will be refused over HTTP too.
        if (e.kind === 'unknown') this.socketFailed(e.message)
        else this.fail(e)
      })
    })
    ws.on('error', (e) => this.socketFailed(e.message))
    ws.on('close', (_code, reason) => this.socketFailed(`closed ${reason}`))
  }

  private send(m: object): void { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encode(m)) }

  private sendPhrase(text: string): void {
    this.send({ event: 'text', text })
    this.send({ event: 'flush' })
  }

  /** Samples are two bytes; a chunk may end halfway through one. */
  private emitAudio(bytes: Uint8Array): void {
    const joined = new Uint8Array(this.carry.length + bytes.length)
    joined.set(this.carry); joined.set(bytes, this.carry.length)
    const even = joined.length & ~1
    this.carry = joined.slice(even)
    if (even) { this.gotAudio = true; this.on.audio(joined.slice(0, even)) }
  }

  private complete(): void {
    if (this.closed) return
    this.closed = true
    this.ws?.close()
    this.on.end()
  }

  private fail(e: ServiceError): void {
    if (this.closed) return
    this.closed = true
    this.ws?.terminate()
    this.on.fail(e)
  }

  /** Falls back to HTTP, but only before any audio has played: restarting mid-sentence would repeat words. */
  private socketFailed(detail: string): void {
    if (this.closed || this.rest) return
    this.open = false
    if (this.gotAudio) return this.fail(new ServiceError('offline', detail))
    this.rest = new AbortController()
    void this.viaHttp(this.rest.signal)
  }

  private async viaHttp(signal: AbortSignal): Promise<void> {
    try {
      while (!this.ending && !signal.aborted) await new Promise((r) => setTimeout(r, 25))
      if (signal.aborted || this.closed) return
      if (!this.all.trim()) return this.complete()
      const res = await fetch(this.urls.fishRest, {
        method: 'POST', headers: { ...this.headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify(this.params(this.all)), signal: AbortSignal.any([signal, AbortSignal.timeout(60000)])
      })
      if (!res.ok) return this.fail(fishError(res.status, (await res.text()).slice(0, 300)))
      for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) if (!this.closed) this.emitAudio(c)
      this.complete()
    } catch (e) {
      if (!signal.aborted) this.fail(toServiceError(e))
    }
  }
}

/** Confirms the key and the exact voice without generating speech. */
export async function checkVoice(cfg: FishConfig, urls = URLS): Promise<string> {
  if (!cfg.key) throw new ServiceError('fish-key')
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(cfg.voiceId)) throw new ServiceError('voice-id')
  const res = await fetch(`${urls.fishModel}/${cfg.voiceId}`, {
    headers: { Authorization: `Bearer ${cfg.key}` }, signal: AbortSignal.timeout(10000)
  })
  if (!res.ok) throw fishError(res.status, (await res.text()).slice(0, 300))
  return String(((await res.json()) as { title?: string }).title ?? cfg.voiceId)
}
