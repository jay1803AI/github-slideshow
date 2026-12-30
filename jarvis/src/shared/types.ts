export type State = 'boot' | 'idle' | 'listening' | 'thinking' | 'tool' | 'speaking' | 'error'
export type Region = 'clock' | 'power' | 'link' | 'panel' | 'transcript'
export type ListenMode = 'hold' | 'vad'

export interface StateMessage { state: State; mode?: ListenMode; region?: Region; label?: string }
export interface TranscriptMessage { who: 'user' | 'jarvis' | 'notice'; text: string }
export interface Timing { stt?: number; llm?: number; tts?: number; firstSound?: number }

export interface AudioPrefs { micId: string; speakerId: string; handsFree: boolean; muted: boolean; homeCity: string }
export interface PublicSettings {
  hasGroq: boolean; hasFish: boolean; voiceId: string; ttsModel: string
  micId: string; speakerId: string; handsFree: boolean; shortcut: string
  startAtLogin: boolean; homeCity: string; canEncrypt: boolean; isMac: boolean
}
export type SettingsPatch = Partial<Pick<PublicSettings,
  'voiceId' | 'ttsModel' | 'micId' | 'speakerId' | 'handsFree' | 'shortcut' | 'startAtLogin' | 'homeCity'>>

export type PlaybackEvent = { turn: number; type: 'start' | 'drain' | 'done'; playedMs: number }

/** Everything the interface window may do. */
export interface JarvisApi {
  ready(): void
  bootDone(): void
  startListening(): void
  stopListening(): void
  interrupt(turn: number, playedMs: number, thenListen: boolean): void
  wake(): void
  utterance(pcm: ArrayBuffer, speechEndedAt: number): void
  typed(text: string): void
  playback(e: PlaybackEvent): void
  battery(level: number | null, charging: boolean): void
  micProblem(kind: 'denied' | 'missing'): void
  command(name: 'hide' | 'fullscreen' | 'mute' | 'compact' | 'settings'): void
  onState(cb: (m: StateMessage) => void): void
  onAudio(cb: (turn: number, pcm: ArrayBuffer) => void): void
  onAudioEnd(cb: (turn: number) => void): void
  onFinishListening(cb: () => void): void
  onStopAudio(cb: () => void): void
  onTranscript(cb: (m: TranscriptMessage) => void): void
  onTiming(cb: (t: Timing) => void): void
  onView(cb: (v: { visible: boolean; compact: boolean }) => void): void
  onAudioPrefs(cb: (p: AudioPrefs) => void): void
}

/** Keys go in and never come back out. */
export interface SettingsApi {
  get(): Promise<PublicSettings>
  save(patch: SettingsPatch): Promise<{ ok: boolean; message: string }>
  setKey(which: 'groq' | 'fish', value: string): Promise<{ ok: boolean; message: string }>
  test(): Promise<string[]>
}
