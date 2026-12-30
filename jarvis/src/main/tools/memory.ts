import { int, str, type Tool } from './index'

export default [
  { name: 'remember', region: 'panel', description: 'Store a lasting fact, only when the user asks you to remember it.', parameters: { fact: { type: 'string' } }, required: ['fact'],
    run: ({ fact }, ctx) => ({ saved: true, id: ctx.store.add('memories', str(fact)) }) },
  { name: 'recall', region: 'panel', description: 'List everything you have been asked to remember about the user, with ids.', parameters: {},
    run: (_a, ctx) => ctx.store.list('memories') },
  { name: 'forget', region: 'panel', description: 'Forget one remembered fact by id. Use recall first to find the id.', parameters: { id: { type: 'integer' } }, required: ['id'],
    confirm: ({ id }, ctx) => {
      const m = ctx.store.list('memories').find((x) => x.id === int(id))
      if (!m) throw new Error('There is no memory with that id.')
      return `forget this: ${m.text}`
    },
    run: ({ id }, ctx) => ({ forgotten: ctx.store.remove('memories', int(id)) }) }
] satisfies Tool[]
