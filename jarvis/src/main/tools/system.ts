import os from 'node:os'
import type { Tool } from './index'

const sample = () => os.cpus().reduce((a, c) => {
  const total = Object.values(c.times).reduce((x, y) => x + y, 0)
  return { idle: a.idle + c.times.idle, total: a.total + total }
}, { idle: 0, total: 0 })

export default [{
  name: 'system_status', region: 'power', description: "Real CPU, memory, battery and uptime readings for the user's computer.", parameters: {},
  run: async (_a, ctx) => {
    const a = sample()
    await new Promise((r) => setTimeout(r, 400))
    const b = sample()
    const gb = (n: number) => Math.round(n / 1024 ** 3 * 10) / 10
    return {
      cpu_percent: Math.round(100 * (1 - (b.idle - a.idle) / Math.max(1, b.total - a.total))),
      memory_used_gb: gb(os.totalmem() - os.freemem()), memory_total_gb: gb(os.totalmem()),
      battery: ctx.battery.level === null ? 'No battery reading available' : { percent: Math.round(ctx.battery.level * 100), charging: ctx.battery.charging },
      uptime_hours: Math.round(os.uptime() / 360) / 10
    }
  }
}] satisfies Tool[]
