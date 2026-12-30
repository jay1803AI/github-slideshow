import type { State } from './types'

export type Event =
  | 'BOOTED' | 'LISTEN' | 'HEARD' | 'CANCEL' | 'THINK' | 'TOOL' | 'TOOL_DONE' | 'SPEAK' | 'DONE' | 'FAIL' | 'RECOVER'

/** The single source of truth for what Jarvis is doing. Voice and animation both follow it. */
const table: Record<State, Partial<Record<Event, State>>> = {
  boot: { BOOTED: 'idle', FAIL: 'error' },
  idle: { LISTEN: 'listening', THINK: 'thinking', SPEAK: 'speaking', FAIL: 'error' },
  listening: { HEARD: 'thinking', THINK: 'thinking', CANCEL: 'idle', FAIL: 'error' },
  thinking: { TOOL: 'tool', SPEAK: 'speaking', LISTEN: 'listening', CANCEL: 'idle', DONE: 'idle', FAIL: 'error' },
  tool: { TOOL_DONE: 'thinking', SPEAK: 'speaking', LISTEN: 'listening', CANCEL: 'idle', DONE: 'idle', FAIL: 'error' },
  speaking: { THINK: 'thinking', LISTEN: 'listening', CANCEL: 'idle', DONE: 'idle', FAIL: 'error' },
  error: { RECOVER: 'idle', LISTEN: 'listening', THINK: 'thinking', SPEAK: 'speaking', FAIL: 'error' }
}

export function next(state: State, event: Event): State | null {
  return table[state][event] ?? null
}

export class Machine {
  state: State = 'boot'
  constructor(private onChange: (s: State) => void) {}
  /** Returns false when the event makes no sense in the current state. */
  send(event: Event): boolean {
    const to = next(this.state, event)
    if (!to) return false
    this.state = to
    this.onChange(to)
    return true
  }
}
