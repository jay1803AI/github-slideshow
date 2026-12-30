import { int, str, type Tool } from './index'

const subject = (rows: { id: number; text: string }[], id: unknown, what: string) => {
  const row = rows.find((r) => r.id === int(id))
  if (!row) throw new Error(`There is no ${what} with that id.`)
  return `delete the ${what}: ${row.text}`
}

export default [
  { name: 'add_note', region: 'transcript', description: 'Save a note.', parameters: { text: { type: 'string' } }, required: ['text'],
    run: ({ text }, ctx) => ({ saved: true, id: ctx.store.add('notes', str(text, 4000)) }) },
  { name: 'list_notes', region: 'transcript', description: 'Read saved notes with their ids.', parameters: {},
    run: (_a, ctx) => ctx.store.list('notes') },
  { name: 'delete_note', region: 'transcript', description: 'Delete a note by id.', parameters: { id: { type: 'integer' } }, required: ['id'],
    confirm: ({ id }, ctx) => subject(ctx.store.list('notes'), id, 'note'),
    run: ({ id }, ctx) => ({ deleted: ctx.store.remove('notes', int(id)) }) },
  { name: 'add_todo', region: 'transcript', description: 'Add an item to the to-do list.', parameters: { text: { type: 'string' } }, required: ['text'],
    run: ({ text }, ctx) => ({ saved: true, id: ctx.store.addTodo(str(text)) }) },
  { name: 'list_todos', region: 'transcript', description: 'Read the to-do list with ids and whether each is done.', parameters: {},
    run: (_a, ctx) => ctx.store.todos().map((t) => ({ id: t.id, text: t.text, done: !!t.done })) },
  { name: 'complete_todo', region: 'transcript', description: 'Mark a to-do item done by id.', parameters: { id: { type: 'integer' } }, required: ['id'],
    run: ({ id }, ctx) => ({ completed: ctx.store.completeTodo(int(id)) }) },
  { name: 'delete_todo', region: 'transcript', description: 'Delete a to-do item by id.', parameters: { id: { type: 'integer' } }, required: ['id'],
    confirm: ({ id }, ctx) => subject(ctx.store.todos(), id, 'to-do item'),
    run: ({ id }, ctx) => ({ deleted: ctx.store.remove('todos', int(id)) }) }
] satisfies Tool[]
