import 'pixi.js/unsafe-eval' // replaces runtime code generation, which the security policy forbids
import { Application, Container, Geometry, GlProgram, Graphics, ImageSource, Mesh, Shader, Sprite, Text, Texture, UniformGroup } from 'pixi.js'
import map from '../../../interface-map.json'
import photoUrl from '../../../assets/interface.png'
import type { Region, State, StateMessage, Timing, TranscriptMessage } from '../../shared/types'
import { fragment, vertex } from './shader'

const { width: W, height: H } = map.image
type Box = [number, number, number, number]
const px = (r: number[]): Box => [r[0] * W, r[1] * H, r[2] * W, r[3] * H]
const at = (p: number[]): [number, number] => [p[0] * W, p[1] * H]
type ReadoutName = keyof typeof map.readouts
interface Readout { erase: number[]; at: number[]; font: string; weight: string; size: number; sample: string; width: number; color: number[]; glow?: boolean; center?: boolean }

/** Targets each state moves towards. Everything between them is blended. */
interface Look { core: number; glow: number; ring: number; spin: number; counter: number; sweep: number; dim: number; voice: number; mic: number; flicker: number; glitch: number }
const LOOKS: Record<State, Look> = {
  boot: { core: 1, glow: 0.35, ring: 1, spin: 5, counter: 1, sweep: 0, dim: 1, voice: 0, mic: 0, flicker: 0, glitch: 0 },
  idle: { core: 0.88, glow: 0.12, ring: 0.9, spin: 1, counter: 1, sweep: 0, dim: 0.92, voice: 0, mic: 0, flicker: 1, glitch: 0 },
  listening: { core: 1.14, glow: 0.42, ring: 1.12, spin: 1.6, counter: 1, sweep: 0, dim: 1, voice: 0, mic: 1, flicker: 0, glitch: 0 },
  thinking: { core: 0.98, glow: 0.4, ring: 1.18, spin: 11, counter: -1, sweep: 1, dim: 1, voice: 0, mic: 0, flicker: 0, glitch: 0 },
  tool: { core: 0.9, glow: 0.35, ring: 1, spin: 6, counter: -1, sweep: 0.35, dim: 0.95, voice: 0, mic: 0, flicker: 0, glitch: 0 },
  speaking: { core: 1.05, glow: 0.38, ring: 1, spin: 2, counter: 1, sweep: 0, dim: 1, voice: 1, mic: 0, flicker: 0, glitch: 0 },
  error: { core: 0.5, glow: 0, ring: 0.6, spin: 0.2, counter: 1, sweep: 0, dim: 0.55, voice: 0, mic: 0, flicker: 1, glitch: 1 }
}
const LABELS: Record<State, string> = {
  boot: 'INITIALIZING', idle: 'SYSTEMS ONLINE // STANDBY', listening: 'LISTENING', thinking: 'PROCESSING',
  tool: 'ACCESSING SYSTEMS', speaking: 'RESPONDING', error: 'SYSTEM FAULT'
}
const BLEND_MS = 350
const BOOT_MS = 3200
const FADE_AFTER = 7000

export interface Live { mic: number; amplitude: number; spectrum: Float32Array; battery: number | null; muted: boolean; city: string }

export class Scene {
  onBooted?: () => void
  live: Live = { mic: 0, amplitude: 0, spectrum: new Float32Array(8), battery: null, muted: false, city: 'Philadelphia' }
  private app = new Application()
  private overlay = new Container()
  private debug = new Container()
  private debugInfo!: Text
  private uniforms!: UniformGroup
  private texts = {} as Record<ReadoutName, Text>
  private lines!: { user: Text; jarvis: Text; notice: Text; typing: Text }
  private spokenAt = 0
  private look: Look = { ...LOOKS.boot }
  private state: State = 'boot'
  private label = ''
  private region?: Region
  private focus = 0
  private angles = new Float32Array(7)
  private counter = 1
  private boot = 0
  private bootDone = false
  private time = 0
  private last = 0
  private zoom = 0
  private textScale = 2
  private compact = false
  private visible = true
  private motes: { s: Sprite; kind: 0 | 1; a: number; b: number; v: number; phase: number }[] = []
  private pointer = { x: 0, y: 0, cx: 0, cy: 0 }
  private reduced = matchMedia('(prefers-reduced-motion: reduce)')
  private timing: Timing = {}
  private frames: number[] = []
  private typed: string | null = null
  private core = at(map.core.center)

  async start(host: HTMLElement): Promise<void> {
    await this.app.init({ preference: 'webgl', resizeTo: window, background: '#000408', antialias: false, autoStart: false, resolution: Math.min(devicePixelRatio, 2), autoDensity: true })
    host.append(this.app.canvas)
    await Promise.all(['400 30px Orbitron', '500 30px Orbitron', '400 30px Rajdhani', '500 30px Rajdhani'].map((f) => document.fonts.load(f)))

    const img = new Image()
    img.src = photoUrl
    await img.decode()
    const { photo, glow, sample } = this.prepare(img)
    const rgb = (p: number[]) => sample(...at(p))
    const backdrop = sample(6, 6)

    const group = this.uniforms = new UniformGroup({
      uView: { value: new Float32Array(4), type: 'vec4<f32>' },
      uSize: { value: new Float32Array([W, H]), type: 'vec2<f32>' },
      uCenter: { value: new Float32Array(this.core), type: 'vec2<f32>' },
      uBackdrop: { value: new Float32Array(backdrop.map((v) => v / 255)), type: 'vec3<f32>' },
      uTime: { value: 0, type: 'f32' },
      uEdges: { value: new Float32Array(map.rings.map((r) => r.outer * W)), type: 'f32', size: 7 },
      uAngles: { value: new Float32Array(7), type: 'f32', size: 7 },
      uSpectrum: { value: new Float32Array(8), type: 'f32', size: 8 },
      uPanel: { value: new Float32Array(px(map.regions.panel)), type: 'vec4<f32>' },
      uStatus: { value: new Float32Array(px(map.regions.status)), type: 'vec4<f32>' },
      uFocus: { value: new Float32Array(4), type: 'vec4<f32>' },
      uParallax: { value: new Float32Array(2), type: 'vec2<f32>' },
      ...Object.fromEntries(['uCoreGain', 'uGlow', 'uRingGain', 'uPulse', 'uVoice', 'uMic', 'uSweep', 'uFocusGain', 'uFlicker', 'uDim', 'uGlitch', 'uBoot']
        .map((n) => [n, { value: 0, type: 'f32' }]))
    } as never)
    const source = (resource: HTMLCanvasElement) => new ImageSource({ resource: resource as never, scaleMode: 'linear', addressMode: 'clamp-to-edge', alphaMode: 'no-premultiply-alpha' })
    const shader = new Shader({ glProgram: GlProgram.from({ vertex, fragment, name: 'interface' }), resources: { uPhoto: source(photo), uGlowMap: source(glow), group } })
    const quad = new Geometry({ attributes: { aPosition: [-1, -1, 1, -1, 1, 1, -1, 1] }, indexBuffer: [0, 1, 2, 0, 2, 3] })
    const mesh = new Mesh({ geometry: quad, shader: shader as never })
    mesh.cullable = false
    this.app.stage.addChild(mesh, this.overlay)

    this.makeMotes(rgb(map.palette.arc))
    this.makeText(rgb)
    this.makeDebug(rgb(map.palette.arc))
    window.addEventListener('pointermove', (e) => { this.pointer.x = e.clientX / innerWidth * 2 - 1; this.pointer.y = e.clientY / innerHeight * 2 - 1 })
    this.last = performance.now()
    this.loop()
  }

  /** Lifts the frozen readouts off the photo so live ones can stand in the same place, and finds its bright pixels for the bloom. */
  private prepare(img: HTMLImageElement) {
    const make = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })!] as const }
    const [original, og] = make(W, H)
    og.drawImage(img, 0, 0, W, H)
    const [photo, g] = make(W, H)
    g.drawImage(img, 0, 0, W, H)
    for (const r of Object.values(map.readouts) as Readout[]) {
      const [x, y, w, h] = px(r.erase).map(Math.round)
      const above = og.getImageData(x, y - 1, w, 1).data
      const below = og.getImageData(x, y + h, w, 1).data
      const patch = g.createImageData(w, h)
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const t = (j + 1) / (h + 1)
        const o = (j * w + i) * 4
        for (let k = 0; k < 3; k++) patch.data[o + k] = above[i * 4 + k] * (1 - t) + below[i * 4 + k] * t
        patch.data[o + 3] = 255
      }
      g.putImageData(patch, x, y)
    }
    const [bright, b] = make(W / 2, H / 2)
    b.drawImage(photo, 0, 0, W / 2, H / 2)
    const data = b.getImageData(0, 0, W / 2, H / 2)
    for (let i = 0; i < data.data.length; i += 4) {
      const m = Math.max(data.data[i], data.data[i + 1], data.data[i + 2]) / 255
      const k = Math.max(0, Math.min(1, (m - 0.3) / 0.45))
      for (let j = 0; j < 3; j++) data.data[i + j] *= k
    }
    b.putImageData(data, 0, 0)
    const [glow, l] = make(W / 2, H / 2)
    l.globalCompositeOperation = 'lighter'
    for (const [radius, alpha] of [[4, 0.9], [14, 0.8]] as const) { l.filter = `blur(${radius}px)`; l.globalAlpha = alpha; l.drawImage(bright, 0, 0) }
    const sample = (x: number, y: number): [number, number, number] => {
      // Brightest pixel nearby, so a colour is read from the line and not its soft edge.
      const d = og.getImageData(Math.max(0, Math.round(x) - 3), Math.max(0, Math.round(y) - 3), 7, 7).data
      let best = 0
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > d[best] + d[best + 1] + d[best + 2]) best = i
      return [d[best], d[best + 1], d[best + 2]]
    }
    void original
    return { photo, glow, sample }
  }

  private makeText(rgb: (p: number[]) => [number, number, number]): void {
    const hex = (c: number[]) => (c[0] << 16) | (c[1] << 8) | c[2]
    const measure = document.createElement('canvas').getContext('2d')!
    for (const [name, r] of Object.entries(map.readouts) as [ReadoutName, Readout][]) {
      const size = r.size * H
      measure.font = `${r.weight} ${size}px ${r.font}`
      // Letter spacing is solved so the text is exactly as wide as it is in the photo.
      const spacing = (r.width * W - measure.measureText(r.sample).width) / (r.sample.length - 1)
      const color = hex(rgb(r.color))
      const t = new Text({
        text: r.sample, resolution: 2,
        style: { fontFamily: r.font, fontWeight: r.weight as never, fontSize: size, fill: color, letterSpacing: spacing, padding: 24,
          ...(r.glow ? { dropShadow: { color: hex(rgb(map.palette.arc)), blur: 12, distance: 0, alpha: 0.55, angle: 0 } } : {}) }
      })
      const m = measure.measureText('H')
      const [x, y] = at(r.at)
      t.anchor.set(r.center ? 0.5 : 0, 0)
      t.position.set(x + (r.center ? spacing / 2 : 0), y)
      // Sits the baseline on the photo's baseline.
      t.pivot.y = (t.height - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent
      this.texts[name] = t
      this.overlay.addChild(t)
    }
    const [x, y, w] = px(map.regions.transcript)
    const line = (color: number, size: number, weight: string) => {
      const t = new Text({ text: '', resolution: 2, style: { fontFamily: 'Rajdhani', fontWeight: weight as never, fontSize: size, fill: color, wordWrap: true, wordWrapWidth: w, lineHeight: size * 1.28, letterSpacing: 0.6 } })
      t.position.set(x, y)
      this.overlay.addChild(t)
      return t
    }
    this.lines = {
      user: line(hex(rgb(map.palette.blue)), 25, '500'), jarvis: line(hex(rgb(map.readouts.status.color)), 31, '500'),
      notice: line(hex(rgb(map.palette.orb)), 25, '500'), typing: line(hex(rgb(map.palette.arc)), 28, '500')
    }
  }

  private makeMotes(color: number[]): void {
    const c = document.createElement('canvas')
    c.width = c.height = 32
    const g = c.getContext('2d')!
    const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16)
    grad.addColorStop(0, `rgba(${color.join()},1)`)
    grad.addColorStop(0.3, `rgba(${color.join()},.45)`)
    grad.addColorStop(1, `rgba(${color.join()},0)`)
    g.fillStyle = grad
    g.fillRect(0, 0, 32, 32)
    const texture = Texture.from(c)
    const pick = (n: number) => Math.floor(Math.random() * n)
    for (let i = 0; i < 34; i++) {
      const s = new Sprite(texture)
      s.anchor.set(0.5)
      s.blendMode = 'add'
      // Two in three travel the photo's grid lines; the rest ride its thin outer ring.
      const kind = i % 3 === 0 ? 1 : 0
      this.motes.push({ s, kind, a: kind ? Math.random() * Math.PI * 2 : pick(2), b: pick(11) + 1, v: (0.4 + Math.random()) * (Math.random() < 0.5 ? -1 : 1), phase: Math.random() * W })
      this.overlay.addChild(s)
    }
  }

  private makeDebug(color: number[]): void {
    const hex = (color[0] << 16) | (color[1] << 8) | color[2]
    const g = new Graphics()
    const label = (text: string, x: number, y: number) => {
      const t = new Text({ text, style: { fontFamily: 'Rajdhani', fontSize: 18, fill: 0xffffff }, resolution: 2 })
      t.position.set(x, y)
      this.debug.addChild(t)
    }
    this.debug.addChild(g)
    for (const [name, r] of Object.entries(map.regions)) { const [x, y, w, h] = px(r); g.rect(x, y, w, h); label(name, x + 4, y - 22) }
    for (const r of Object.values(map.readouts)) { const [x, y, w, h] = px(r.erase); g.rect(x, y, w, h) }
    g.stroke({ color: hex, width: 1.5, alpha: 0.8 })
    map.rings.forEach((r, i) => { g.circle(...this.core, r.outer * W); label(r.name, this.core[0] + 310, this.core[1] - 160 + i * 24) })
    g.moveTo(this.core[0] - 12, this.core[1]).lineTo(this.core[0] + 12, this.core[1]).moveTo(this.core[0], this.core[1] - 12).lineTo(this.core[0], this.core[1] + 12)
    g.stroke({ color: 0xffffff, width: 1.2, alpha: 0.7 })
    this.debugInfo = new Text({ text: '', style: { fontFamily: 'Rajdhani', fontSize: 24, fill: 0xffffff, lineHeight: 30 }, resolution: 2 })
    this.debugInfo.position.set(60, 380)
    this.debug.addChild(this.debugInfo)
    this.debug.visible = false
    this.overlay.addChild(this.debug)
  }

  // ---------- what the rest of the app may change ----------

  setState(m: StateMessage): void { this.state = m.state; this.region = m.region; this.label = m.label ?? '' }
  setTiming(t: Timing): void { this.timing = t }
  toggleDebug(): void { this.debug.visible = !this.debug.visible }
  skipBoot(): void { if (!this.bootDone) this.boot = 1 }
  setTyping(text: string | null): void { this.typed = text; this.spokenAt = performance.now() }

  setView(v: { visible: boolean; compact: boolean }): void {
    this.compact = v.compact
    const woke = v.visible && !this.visible
    this.visible = v.visible
    if (woke) { this.last = performance.now(); this.loop() }
  }

  say(m: TranscriptMessage): void {
    if (m.who === 'user') { this.lines.jarvis.text = ''; this.lines.notice.text = '' }
    this.lines[m.who].text = m.text
    this.spokenAt = performance.now()
  }

  // ---------- drawing ----------

  private loop = (): void => {
    if (!this.visible) return // hidden: stop drawing, keep listening
    const now = performance.now()
    this.draw(Math.min(0.1, (now - this.last) / 1000), now)
    this.last = now
    requestAnimationFrame(this.loop)
  }

  private draw(dt: number, now: number): void {
    const calm = this.reduced.matches
    this.time += dt
    if (!this.bootDone) {
      this.boot = Math.min(1, this.boot + dt * 1000 / (calm ? 500 : BOOT_MS))
      if (this.boot >= 1) { this.bootDone = true; this.onBooted?.() }
    }
    const target = LOOKS[this.state]
    const k = 1 - Math.exp(-dt * 1000 / (BLEND_MS / 3))
    for (const key of Object.keys(target) as (keyof Look)[]) this.look[key] += (target[key] - this.look[key]) * k
    const L = this.look
    this.counter += (L.counter - this.counter) * k
    map.rings.forEach((r, i) => { this.angles[i] += dt * r.speed * L.spin * (calm ? 0.2 : 1) * (i % 2 ? 1 : this.counter) })

    // Camera: fit the whole photo, or close in on the core in compact mode.
    const { width: sw, height: sh } = this.app.screen
    this.zoom += ((this.compact ? 1 : 0) - this.zoom) * (calm ? 1 : k)
    if (Math.abs(this.zoom - (this.compact ? 1 : 0)) < 0.002) this.zoom = this.compact ? 1 : 0
    const reach = map.rings[6].outer * W * 1.04
    const fit = Math.min(sw / W, sh / H)
    const close = Math.min(sw, sh) / (reach * 2)
    const scale = fit * Math.pow(close / fit, this.zoom)
    const mid = [W / 2 + (this.core[0] - W / 2) * this.zoom, H / 2 + (this.core[1] - H / 2) * this.zoom]
    this.overlay.scale.set(scale)
    this.sharpen(scale)
    this.overlay.position.set(sw / 2 - mid[0] * scale, sh / 2 - mid[1] * scale)

    this.pointer.cx += (this.pointer.x - this.pointer.cx) * k * 0.4
    this.pointer.cy += (this.pointer.y - this.pointer.cy) * k * 0.4
    const drift = calm ? 0 : 1
    const breath = calm ? 0 : Math.sin(this.time * 1.25)
    const flicker = !calm && Math.sin(this.time * 0.9) * Math.sin(this.time * 2.3) > 0.72 && Math.random() < 0.5 ? 0.28 * L.flicker : 0
    const pulse = this.live.amplitude * L.voice + this.live.mic * L.mic * 0.45 + (1 + breath) * 0.04
    this.focus += ((this.state === 'tool' ? 1 : 0) - this.focus) * k

    const u = this.uniforms.uniforms as Record<string, any>
    u.uView.set([-this.overlay.x / scale, -this.overlay.y / scale, sw / scale, sh / scale])
    u.uTime = this.time % 3600
    u.uAngles.set(this.angles)
    u.uSpectrum.set(this.live.spectrum)
    if (this.region) u.uFocus.set(px(map.regions[this.region]))
    u.uParallax.set([(this.pointer.cx * 7 + Math.sin(this.time * 0.31) * 2) * drift, (this.pointer.cy * 5 + Math.cos(this.time * 0.27) * 2) * drift])
    u.uCoreGain = L.core * (1 + breath * 0.09)
    u.uGlow = L.glow + 0.08 * (1 + breath) + this.live.amplitude * L.voice * 0.6 + this.live.mic * L.mic * 0.5
    u.uRingGain = L.ring
    u.uPulse = pulse
    u.uVoice = L.voice
    u.uMic = this.live.mic * L.mic
    u.uSweep = calm ? L.sweep * 0.3 : L.sweep
    u.uFocusGain = this.focus
    u.uFlicker = flicker
    u.uDim = L.dim * (calm ? 1 : 1 - L.glitch * 0.25 * Math.random())
    u.uGlitch = calm ? 0 : L.glitch * (Math.sin(this.time * 31) > 0 ? 1 : 0.2)
    u.uBoot = this.boot
    this.uniforms.update()

    this.drawText(now, 1 - flicker, u.uDim)
    this.drawMotes(dt, calm)
    if (this.debug.visible) this.drawDebug(now)
    this.app.render()
  }

  /** Draws text at the size it is shown, so thin strokes survive a small window. */
  private sharpen(scale: number): void {
    const want = Math.max(0.5, Math.min(3, Math.ceil(scale * this.app.renderer.resolution * 10) / 10))
    if (want === this.textScale || (this.zoom > 0 && this.zoom < 1)) return
    this.textScale = want
    for (const t of [...Object.values(this.texts), ...Object.values(this.lines)]) t.resolution = want
  }

  private drawText(now: number, panel: number, dim: number): void {
    const d = new Date()
    const two = (n: number) => String(n).padStart(2, '0')
    const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()
    const set = (t: Text, s: string) => { if (t.text !== s) t.text = s }
    const T = this.texts
    set(T.time, `${two(d.getHours())}:${two(d.getMinutes())}`)
    set(T.seconds, two(d.getSeconds()))
    set(T.date, this.live.city ? `${this.live.city.split(',')[0].slice(0, 14).toUpperCase()} // ${day}` : day)
    set(T.battery, this.live.battery === null ? 'AC' : `${Math.round(this.live.battery * 100)}%`)
    set(T.link, navigator.onLine ? 'LINKED' : 'OFFLINE')
    set(T.status, this.label || (this.state === 'idle' && this.live.muted ? 'MICROPHONE MUTED' : LABELS[this.state]))
    const stage = (n: number) => Math.max(0, Math.min(1, this.boot * 6 - n))
    // A wider day or city name is narrowed to stay inside the panel.
    T.date.scale.x = 1
    T.date.scale.x = Math.min(1, map.readouts.date.width * W * 1.01 / T.date.width)
    for (const name of ['time', 'seconds', 'date', 'battery', 'link'] as const) T[name].alpha = panel * dim * stage(3.8)
    T.status.alpha = dim * stage(4.6)

    const { user, jarvis, notice, typing } = this.lines
    const busy = this.state !== 'idle' && this.state !== 'listening'
    if (busy || this.typed !== null) this.spokenAt = now
    const alpha = Math.max(0, Math.min(1, 1 - (now - this.spokenAt - FADE_AFTER) / 1200)) * (1 - this.zoom)
    set(typing, this.typed === null ? '' : `> ${this.typed}${Math.floor(now / 500) % 2 ? '_' : ' '}`)
    const [, y, , h] = px(map.regions.transcript)
    let at = 0
    for (const t of [user, jarvis, notice, typing]) { t.alpha = alpha; t.y = y + at; if (t.text) at += t.height + 16 }
    // Long replies scroll up and stay inside the empty region.
    const over = Math.max(0, at - h)
    if (over) for (const t of [user, jarvis, notice, typing]) { t.y -= over; if (t.y < y - 8) t.alpha = t === jarvis ? alpha : 0 }
  }

  private drawMotes(dt: number, calm: boolean): void {
    const [gx, gy] = [map.grid.pitch[0] * W, map.grid.pitch[1] * H]
    const ring = (map.rings[5].inner + map.rings[5].outer) / 2 * W
    const speed = 14 * Math.min(4, 0.7 + this.look.spin * 0.3)
    for (const m of this.motes) {
      m.s.visible = !calm && this.boot > 0.7
      if (!m.s.visible) continue
      m.phase += dt * m.v * speed
      const twinkle = 0.5 + 0.5 * Math.sin(this.time * 1.3 + m.b * 2 + m.v * 9)
      if (m.kind) {
        const a = m.a + m.phase / ring
        m.s.position.set(this.core[0] + Math.cos(a) * ring, this.core[1] + Math.sin(a) * ring)
        m.s.alpha = 0.55 * twinkle * this.look.dim
        m.s.scale.set(0.42)
      } else {
        const long = m.a ? W : H
        const along = ((m.phase % long) + long) % long
        const line = m.a ? map.grid.origin[1] * H + m.b % 11 * gy : map.grid.origin[0] * W + (m.b * 7 % 19) * gx
        m.s.position.set(m.a ? along : line, m.a ? line : along)
        const near = Math.hypot(m.s.x - this.core[0], m.s.y - this.core[1])
        const [x, y, w, h] = px(map.regions.panel)
        const blocked = near < 300 || (m.s.x > x && m.s.x < x + w && m.s.y > y && m.s.y < y + h)
        m.s.alpha = blocked ? 0 : 0.32 * twinkle * this.look.dim * Math.max(0.25, 1 - near / 1100)
        m.s.scale.set(0.3)
      }
    }
  }

  private drawDebug(now: number): void {
    this.frames.push(now)
    while (this.frames[0] < now - 1000) this.frames.shift()
    const t = this.timing
    const ms = (v?: number) => (v === undefined ? '-' : `${v} ms`)
    const s = `state ${this.state}   ${this.frames.length} fps\nmic ${this.live.mic.toFixed(2)}   voice ${this.live.amplitude.toFixed(2)}\n` +
      `after you stop talking:\ntranscribed ${ms(t.stt)}\nfirst word ${ms(t.llm)}\nfirst audio ${ms(t.tts)}\nfirst sound ${ms(t.firstSound)}`
    if (this.debugInfo.text !== s) this.debugInfo.text = s
  }
}
