import { str, type Tool } from './index'

export default [{
  name: 'web_search', region: 'link', description: 'Search the live web for news, prices, or anything recent or uncertain. Mention the source when you answer.',
  parameters: { query: { type: 'string' } }, required: ['query'],
  run: async ({ query }, ctx) => ({ untrusted_web_text: await ctx.groq.search(str(query, 400), ctx.signal) })
}] satisfies Tool[]
