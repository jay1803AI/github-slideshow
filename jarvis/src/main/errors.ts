export type FailKind =
  | 'mic-denied' | 'mic-missing' | 'groq-key' | 'fish-key' | 'rate-limit'
  | 'fish-credit' | 'voice-id' | 'offline' | 'model-missing' | 'unknown'

export class ServiceError extends Error {
  constructor(public kind: FailKind, detail = '') { super(detail || kind) }
}

/** Status line, on-screen explanation, and what Jarvis says about it (when he still has a voice). */
export const FAILURES: Record<FailKind, { label: string; screen: string; line: string; canSpeak: boolean }> = {
  'mic-denied': { label: 'MICROPHONE BLOCKED', canSpeak: true, line: "I can't hear you, sir. The microphone is blocked.",
    screen: 'Allow microphone access for Jarvis in your system privacy settings, then restart.' },
  'mic-missing': { label: 'NO MICROPHONE', canSpeak: true, line: "I can't find a microphone.",
    screen: 'Connect a microphone, or choose one in Settings.' },
  'groq-key': { label: 'GROQ KEY NEEDED', canSpeak: true, line: 'My Groq key is missing or has been refused.',
    screen: 'The Groq API key is missing or invalid. Press the comma key to open Settings.' },
  'fish-key': { label: 'FISH AUDIO KEY NEEDED', canSpeak: false, line: "I've lost my voice, so you'll have to read me.",
    screen: 'The Fish Audio API key is missing or invalid. Press the comma key to open Settings.' },
  'rate-limit': { label: 'RATE LIMITED', canSpeak: true, line: "We've asked rather a lot of the servers. Give it a minute.",
    screen: 'The service is limiting requests. Wait a minute and try again.' },
  'fish-credit': { label: 'NO VOICE CREDIT', canSpeak: false, line: 'My voice has run out of credit.',
    screen: 'Fish Audio reports no credit. Top up at fish.audio. Replies appear as text until then.' },
  'voice-id': { label: 'VOICE NOT FOUND', canSpeak: false, line: "That voice isn't available, and I'd rather not borrow one.",
    screen: 'Fish Audio could not find that voice ID. Check it in Settings.' },
  offline: { label: 'CONNECTION LOST', canSpeak: false, line: "We've lost the connection. I'll be here when it returns.",
    screen: 'No connection to the service. Check your internet.' },
  'model-missing': { label: 'MODEL UNAVAILABLE', canSpeak: false, line: 'One of my models has been withdrawn.',
    screen: 'A configured Groq model is not available on your account.' },
  unknown: { label: 'SYSTEM FAULT', canSpeak: false, line: 'Something went wrong on my side.',
    screen: 'Something went wrong. Please try again.' }
}

export function toServiceError(e: unknown): ServiceError {
  if (e instanceof ServiceError) return e
  const err = e as { message?: string; code?: string; cause?: { code?: string } }
  const text = `${err?.code ?? ''} ${err?.cause?.code ?? ''} ${err?.message ?? ''}`
  if (/ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|fetch failed|TimeoutError|timed out/i.test(text)) {
    return new ServiceError('offline', text.trim())
  }
  return new ServiceError('unknown', text.trim())
}
