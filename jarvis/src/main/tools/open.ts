import { spawn } from 'node:child_process'
import { str, type ApprovedItem, type Tool } from './index'

const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
export const match = (items: ApprovedItem[], name: string) => items.find((i) => clean(i.name) === clean(name))

/** Starts a program named in the approved list. No shell is involved, and nothing the model wrote is passed on. */
function launch(item: ApprovedItem): Promise<void> {
  const [cmd, args]: [string | undefined, string[]] =
    process.platform === 'darwin' ? [item.mac && '/usr/bin/open', ['-a', item.mac ?? '']]
      : process.platform === 'win32' ? [item.win, []] : [item.linux, []]
  if (!cmd) throw new Error(`${item.name} has no program set for this computer.`)
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { shell: false, detached: true, stdio: 'ignore' })
    child.once('error', () => reject(new Error(`${item.name} could not be started.`)))
    child.once('spawn', () => { child.unref(); resolve() })
  })
}

export default [{
  name: 'open_app_or_site', region: 'link', description: 'Open an app or website from the approved list. Call list_approved if unsure of the name.',
  parameters: { name: { type: 'string' } }, required: ['name'],
  run: async ({ name }, ctx) => {
    const item = match(ctx.approved(), str(name, 80))
    if (!item) return { opened: false, reason: 'Not on the approved list.', approved: ctx.approved().map((i) => i.name) }
    if (item.url) await ctx.openUrl(item.url)
    else await launch(item)
    return { opened: true, name: item.name }
  }
}, {
  name: 'list_approved', region: 'link', description: 'List the apps and websites you may open.', parameters: {},
  run: (_a, ctx) => ctx.approved().map((i) => i.name)
}] satisfies Tool[]
