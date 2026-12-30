import { DatabaseSync } from 'node:sqlite'

export interface Row { id: number; text: string }
export interface Reminder extends Row { due: number; kind: 'timer' | 'reminder' }
export interface Todo extends Row { done: number }

/** Local storage. Uses the SQLite built into Electron, so there is no native module to rebuild. */
export class Store {
  private db: DatabaseSync
  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS todos (id INTEGER PRIMARY KEY, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS memories (id INTEGER PRIMARY KEY, text TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS reminders (id INTEGER PRIMARY KEY, text TEXT NOT NULL, due INTEGER NOT NULL, kind TEXT NOT NULL);`)
  }
  private all<T>(sql: string, ...args: (string | number)[]): T[] { return this.db.prepare(sql).all(...args) as T[] }
  private run(sql: string, ...args: (string | number)[]) { return this.db.prepare(sql).run(...args) }

  add(table: 'notes' | 'memories', text: string): number {
    return Number(this.run(`INSERT INTO ${table} (text, at) VALUES (?, ?)`, text, Date.now()).lastInsertRowid)
  }
  list(table: 'notes' | 'memories'): Row[] { return this.all(`SELECT id, text FROM ${table} ORDER BY id`) }
  remove(table: 'notes' | 'memories' | 'todos' | 'reminders', id: number): boolean {
    return this.run(`DELETE FROM ${table} WHERE id = ?`, id).changes > 0
  }
  addTodo(text: string): number { return Number(this.run('INSERT INTO todos (text) VALUES (?)', text).lastInsertRowid) }
  todos(): Todo[] { return this.all('SELECT id, text, done FROM todos ORDER BY done, id') }
  completeTodo(id: number): boolean { return this.run('UPDATE todos SET done = 1 WHERE id = ?', id).changes > 0 }
  addReminder(text: string, due: number, kind: Reminder['kind']): number {
    return Number(this.run('INSERT INTO reminders (text, due, kind) VALUES (?, ?, ?)', text, due, kind).lastInsertRowid)
  }
  reminders(): Reminder[] { return this.all('SELECT id, text, due, kind FROM reminders ORDER BY due') }
  close(): void { this.db.close() }
}
