import { int, str, type Tool } from './index'

const spoken = (ms: number) => new Date(ms).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export default [
  {
    name: 'get_time', region: 'clock', description: 'Current local date and time, or the time in another IANA time zone.',
    parameters: { time_zone: { type: 'string', description: 'IANA name such as Asia/Tokyo. Omit for local time.' } },
    run: ({ time_zone }) => new Date().toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short', ...(time_zone ? { timeZone: String(time_zone) } : {}) })
  },
  {
    name: 'set_timer', region: 'clock', description: 'Start a countdown timer.',
    parameters: { seconds: { type: 'integer' }, label: { type: 'string', description: 'What it is for, if the user said.' } }, required: ['seconds'],
    run: ({ seconds, label }, ctx) => {
      const s = int(seconds)
      if (s < 1 || s > 7 * 86400) throw new Error('Timers run from one second to seven days.')
      const id = ctx.store.addReminder(label ? str(label) : 'timer', Date.now() + s * 1000, 'timer')
      ctx.rescheduleReminders()
      return { started: true, id, seconds: s }
    }
  },
  {
    name: 'set_reminder', region: 'clock', description: 'Remind the user of something at a date and time.',
    parameters: { text: { type: 'string' }, at: { type: 'string', description: 'Local date and time as YYYY-MM-DDTHH:MM' } }, required: ['text', 'at'],
    run: ({ text, at }, ctx) => {
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(String(at))) throw new Error('The time must look like 2027-01-31T15:00.')
      const due = new Date(String(at).slice(0, 16)).getTime()
      if (!(due > Date.now())) throw new Error('That time has already passed.')
      const id = ctx.store.addReminder(str(text), due, 'reminder')
      ctx.rescheduleReminders()
      return { saved: true, id, due: spoken(due) }
    }
  },
  {
    name: 'list_timers_and_reminders', region: 'clock', description: 'List active timers and reminders with their ids.', parameters: {},
    run: (_a, ctx) => ctx.store.reminders().map((r) => ({ id: r.id, kind: r.kind, text: r.text, due: spoken(r.due), seconds_left: Math.max(0, Math.round((r.due - Date.now()) / 1000)) }))
  },
  {
    name: 'cancel_timer_or_reminder', region: 'clock', description: 'Cancel a timer or reminder by id.',
    parameters: { id: { type: 'integer' } }, required: ['id'],
    confirm: ({ id }, ctx) => {
      const r = ctx.store.reminders().find((x) => x.id === int(id))
      if (!r) throw new Error('There is no timer or reminder with that id.')
      return `cancel the ${r.kind}: ${r.text}`
    },
    run: ({ id }, ctx) => {
      const cancelled = ctx.store.remove('reminders', int(id))
      ctx.rescheduleReminders()
      return { cancelled }
    }
  }
] satisfies Tool[]
