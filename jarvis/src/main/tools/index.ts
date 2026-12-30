import type { Groq, ToolSchema } from '../groq'
import type { Store } from '../store'
import type { Region } from '../../shared/types'

export interface ToolContext {
  store: Store
  groq: Groq
  signal: AbortSignal
  homeCity: string
  battery: { level: number | null; charging: boolean }
  /** Recheck what is due after a timer or reminder changes. */
  rescheduleReminders(): void
  openUrl(url: string): Promise<void>
  approved(): ApprovedItem[]
}
export interface ApprovedItem { name: string; url?: string; win?: string; mac?: string; linux?: string }

export interface Tool {
  name: string
  description: string
  /** JSON Schema "properties". */
  parameters: Record<string, object>
  required?: string[]
  /** Which part of the interface lights up while this runs. */
  region: Region
  /** When set, nothing runs until the user says yes. Return the question's subject. */
  confirm?(args: Record<string, any>, ctx: ToolContext): string
  /** Return a reason to switch the tool off cleanly. */
  unavailable?(): string | null
  run(args: Record<string, any>, ctx: ToolContext): Promise<unknown> | unknown
}

// Every other file in this folder is a tool module. Adding a tool means adding a file.
const files = import.meta.glob<{ default: Tool[] }>(['./*.ts', '!./index.ts'], { eager: true })
export const TOOLS: Tool[] = Object.values(files).flatMap((f) => f.default)

export const findTool = (name: string) => TOOLS.find((t) => t.name === name && !t.unavailable?.())

export function schemas(): ToolSchema[] {
  return TOOLS.filter((t) => !t.unavailable?.()).map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: { type: 'object', properties: t.parameters, required: t.required ?? [] } }
  }))
}

export const str = (v: unknown, max = 500): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error('A text value is missing.')
  return v.trim().slice(0, max)
}
export const int = (v: unknown): number => {
  const n = Number(v)
  if (!Number.isInteger(n)) throw new Error('A whole number is missing.')
  return n
}
