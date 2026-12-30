export interface Mocks { seen: any; options: any; urls: { groq: string; fishLive: string; fishRest: string; fishModel: string }; close(): void }
export function startMocks(opts?: Record<string, unknown>): Promise<Mocks>
