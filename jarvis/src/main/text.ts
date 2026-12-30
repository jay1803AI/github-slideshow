/** Makes model text safe to read aloud. */
export function forSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/【[^】]*】/g, '')
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/(?:www\.)?([^\s/)]+)[^\s)]*/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|[-*+•]|>)\s+/gm, '')
    .replace(/[*_`~#|<>{}\\]/g, '')
    .replace(/(\d)\s?°\s?C\b/g, '$1 degrees Celsius')
    .replace(/(\d)\s?°\s?F\b/g, '$1 degrees Fahrenheit')
    .replace(/°/g, ' degrees')
    .replace(/(\d)\s?%/g, '$1 percent')
    .replace(/\s&\s/g, ' and ')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
}

const ABBREVIATION = /(?:\b(?:Mr|Mrs|Ms|Dr|St|Prof|vs|etc|approx|no)|\b[A-Za-z]\.[A-Za-z]|\b[A-Z])\.$/

/** Splits streaming text at natural pauses. The first phrase is released early so speech starts sooner. */
export class Phraser {
  private buffer = ''
  private first = true

  push(delta: string): string[] {
    this.buffer += delta
    const out: string[] = []
    for (let cut = this.findCut(); cut > 0; cut = this.findCut()) {
      out.push(this.buffer.slice(0, cut))
      this.buffer = this.buffer.slice(cut)
      this.first = false
    }
    return out
  }

  flush(): string {
    const rest = this.buffer
    this.buffer = ''
    return rest
  }

  private findCut(): number {
    const pause = /([.!?…]+["')\]]?|[,;:—–])(\s+)/g
    const minSoft = this.first ? 24 : 70
    for (let m = pause.exec(this.buffer); m; m = pause.exec(this.buffer)) {
      const end = m.index + m[1].length
      const hard = /[.!?…]/.test(m[1])
      if (hard && ABBREVIATION.test(this.buffer.slice(0, end))) continue
      if (hard ? end >= 2 : end >= minSoft) return end + m[2].length
    }
    return 0
  }
}

/** Best estimate of what was heard before an interruption, cut at a whole word. */
export function spokenPart(text: string, playedMs: number, receivedMs: number, complete: boolean): string {
  const charsPerMs = complete && receivedMs > 0 ? text.length / receivedMs : 0.0145
  const n = Math.floor(playedMs * charsPerMs)
  if (n >= text.length) return text.trim()
  const cut = text.lastIndexOf(' ', n)
  return cut > 0 ? text.slice(0, cut).trim() : ''
}

const YES = /^(?:(?:ok(?:ay)?|yes|yeah|yep|yup|sure|aye|please|absolutely|definitely|confirmed?|correct|affirmative|go ahead|do it|please do|go for it|proceed|jarvis|sir|then|that's right|delete it|remove it|clear it|forget it all)[\s,.!]*)+$/i
const NO = /\b(no|nope|nah|don'?t|do not|cancel|stop|never ?mind|wait|negative|leave it|keep it)\b/i

export function readConfirmation(text: string): 'yes' | 'no' | 'unclear' {
  if (NO.test(text)) return 'no'
  return YES.test(text.trim()) ? 'yes' : 'unclear'
}

/** Whisper invents these from silence and background noise. */
export function isNoise(text: string): boolean {
  return /^[\s.,!?♪*-]*(?:(?:thank you|thanks for watching|you|bye|\[.*?\]|\(.*?\))[\s.!]*)?$/i.test(text)
}
