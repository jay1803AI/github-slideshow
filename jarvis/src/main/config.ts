/** Model names and service addresses, in one place. */
export const MODELS = {
  chat: 'openai/gpt-oss-120b',
  chatFallback: 'openai/gpt-oss-20b',
  stt: 'whisper-large-v3-turbo',
  search: 'openai/gpt-oss-120b'
}
export const DEFAULT_TTS_MODEL = 's3-pro'
export const SAMPLE_RATE = 24000

export const URLS = {
  groq: 'https://api.groq.com/openai/v1',
  fishLive: 'wss://api.fish.audio/v1/tts/live',
  fishRest: 'https://api.fish.audio/v1/tts',
  fishModel: 'https://api.fish.audio/model'
}
