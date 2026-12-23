import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, test } from 'vitest'
import {
  CODE_COMMENT_MAX,
  CODE_OUTPUT_MAX_BYTES,
  CodeAskKindSchema,
  CodeAskStateSchema,
  CodeCommandStateSchema,
} from '@score/contract'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, migrationDir, open, takesRow, type Row } from './db-helpers.ts'
import { storeProfile, storeRun } from './engines/engines-helpers.ts'

// RT.U4-1: the tables of Code: the rehearsal on both kinds of home, every CHECK and rule with its counterexample
// (docs/invariants/v2-runtime.md, U4-1a and U4-1b).

const AT = '2026-12-23T00:00:00.000Z'
const LATER = '2026-12-23T00:05:00.000Z'
const UNTIL = '2026-12-23T00:10:00.000Z'
const FOLDER = 'ab'.repeat(32)
const all = (sqlite: DatabaseSync, sql: string) => sqlite.prepare(sql).all()
const at = { folder: FOLDER, ref: 'agent:builder' }
const ask = (id: string, change: Row = {}): Row => ({
  ...{ id, ...at, kind: 'command', card: '{}', digest: 'cd'.repeat(32), state: 'open' },
  ...{ created_at: AT, expires_at: UNTIL, ...change },
})
const command = (id: string, change: Row = {}): Row => ({
  ...{ id, ...at, kind: 'terminal', command: 'ls', state: 'running' },
  ...{ created_at: AT, started_at: AT, ...change },
})
const asking = (id: string, askId: string): Row =>
  command(id, { state: 'asking', started_at: null, ask_id: askId })
const box = (id: string, change: Row = {}): Row => ({
  ...{ id, run_id: 'run', agent_id: 'builder', kind: 'docker', container_id: `c-${id}` },
  ...{ created_at: AT, ...change },
})
const ofCommand = { run_id: null, agent_id: null, code_command_id: 'c' }

const NEW_TABLES = ['code_asks', 'code_commands', 'code_remotes', 'code_reviews', 'line_comments']

test.each([false, true])(
  'a home keeps every row, index and rule it had; with open and ended sandboxes: %s',
  (used) => {
    const db = open()
    const { sqlite } = db
    migrate(db, chainTo('code', 'before'))
    if (used) {
      storeProfile(db, 'builder', 'score')
      storeRun(db, 'run', 'builder', 'score')
      insertRow(sqlite, 'score_sandboxes', box('open'))
      insertRow(sqlite, 'score_sandboxes', box('ended', { gone_at: LATER }))
      const local = { kind: 'local', container_id: null, pid: 7, process_start: '99@boot' }
      insertRow(sqlite, 'score_sandboxes', box('local', local))
      insertRow(sqlite, 'score_sandboxes', box('held', { ...local, pid: null, process_start: null })) // prettier-ignore
    }
    const schema = () =>
      all(sqlite, 'SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name') as {
        type: string
        name: string
        tbl_name: string
      }[]
    const before = schema()
    const tables = before
      .filter(({ type, name }) => type === 'table' && name !== 'schema_migrations')
      .map(({ name }) => name)
    const rowsOf = (name: string) => all(sqlite, `SELECT * FROM "${name}"`)
    const kept = new Map(tables.map((name) => [name, rowsOf(name)]))
    expect(kept.get('score_sandboxes')).toHaveLength(used ? 4 : 0)

    migrate(db, chainTo('code', 'with'))
    for (const [name, had] of kept)
      expect(rowsOf(name), name).toEqual(
        name === 'score_sandboxes' ? had.map((row) => ({ ...row, code_command_id: null })) : had,
      )
    const now = schema()
    const names = new Set(before.map(({ name }) => name))
    // All but the table that was rebuilt is word for word what it was, its two indexes too, and every trigger of a home.
    const rebuilt = ({ type, name }: { type: string; name: string }) =>
      type === 'table' && name === 'score_sandboxes'
    expect(now.filter((one) => names.has(one.name) && !rebuilt(one))).toEqual(
      before.filter((one) => !rebuilt(one)),
    )
    const added = now.filter(({ name }) => !names.has(name) && !name.startsWith('sqlite_'))
    expect(added.map(({ type, name }) => `${type} ${name}`)).toEqual([
      ...['code_asks_open', 'code_commands_folder', 'code_reviews_folder'].map((n) => `index ${n}`),
      ...['answers', 'file', 'review'].map((n) => `index line_comments_${n}`),
      'index score_sandboxes_code',
      ...NEW_TABLES.map((name) => `table ${name}`),
      ...['begin', 'kept', 'once', 'stay'].map((name) => `trigger code_asks_${name}`),
      ...['begin', 'once', 'stay'].map((name) => `trigger code_commands_${name}`),
    ])
    for (const name of NEW_TABLES) expect(rowsOf(name), name).toEqual([])
    const links = all(sqlite, "SELECT \"table\" AS t, \"from\" AS f FROM pragma_foreign_key_list('score_sandboxes') ORDER BY f") // prettier-ignore
    expect(links).toEqual([
      { t: 'code_commands', f: 'code_command_id' },
      { t: 'runs', f: 'run_id' },
    ])
    expect(all(sqlite, 'PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }])
    expect(all(sqlite, 'PRAGMA foreign_key_check')).toEqual([])
    expect(all(sqlite, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
  },
)

describe('on a new home', () => {
  let sqlite: DatabaseSync
  const insert = (table: string, row: Row) => insertRow(sqlite, table, row)
  const takes = (table: string, row: Row) => takesRow(sqlite, table, row)
  const run = (sql: string) => () => sqlite.exec(sql)
  /** Whether each value of a column is taken; the refusals are a CHECK's. */
  const check = (
    table: string,
    row: Row,
    column: string,
    yes: Row[string][],
    no: Row[string][],
  ) => {
    // prettier-ignore
    for (const value of [...yes, ...no])
      expect(takes(table, { ...row, [column]: value }), `${table}.${column} ${String(value).slice(0, 40)}`).toBe(yes.includes(value)) // prettier-ignore
  }
  beforeEach(() => {
    const db = open()
    migrate(db, migrationDir)
    sqlite = db.sqlite
    storeProfile(db, 'builder', 'score')
    storeRun(db, 'run', 'builder', 'score')
    insert('code_commands', command('c'))
  })

  test('a sandbox belongs to one run or to one person’s command, whatever is tried (U4-1a)', () => {
    let taken = 0
    for (const run_id of [null, 'run', 'nowhere'])
      for (const agent_id of [null, 'builder'])
        for (const code_command_id of [null, 'c', 'nowhere'])
          for (const kind of ['docker', 'local']) {
            const made: Row = kind === 'docker' ? { container_id: 'x' } : { container_id: null, pid: 1, process_start: '1' } // prettier-ignore
            const row = box('x', { run_id, agent_id, code_command_id, kind, ...made })
            const ofRun = run_id === 'run' && agent_id !== null && code_command_id === null
            const ofPerson = run_id === null && agent_id === null && code_command_id === 'c'
            const right = ofRun || (ofPerson && kind === 'docker')
            expect(takes('score_sandboxes', row), JSON.stringify(row)).toBe(right)
            taken += Number(right)
          }
    expect(taken).toBe(3)
    // Nor by a change of a row that is there.
    insert('score_sandboxes', box('run'))
    insert('score_sandboxes', box('person', ofCommand))
    for (const change of ["code_command_id = 'c'", 'run_id = NULL', 'agent_id = NULL'])
      expect(run(`UPDATE score_sandboxes SET ${change} WHERE id = 'run'`), change).toThrow('CHECK')
    for (const change of ["run_id = 'run'", 'code_command_id = NULL', "agent_id = 'builder'"])
      expect(run(`UPDATE score_sandboxes SET ${change} WHERE id = 'person'`), change).toThrow('CHECK') // prettier-ignore
    // A command whose sandbox has a row can't go, so nobody forgets to look for it.
    expect(run("DELETE FROM code_commands WHERE id = 'c'")).toThrow('FOREIGN KEY')
    sqlite.exec("DELETE FROM score_sandboxes WHERE id = 'person'; DELETE FROM code_commands")
  })

  test('each CHECK takes its limits and refuses what lies beyond', () => {
    const wrongKeys = ['', 'ab', 'AB'.repeat(32), `${FOLDER}0`, null]
    const refs = ['agent:a', 'project:p']
    const wrongRefs = ['agent:', 'room:r', 'builder', '', null]
    insert('code_reviews', { id: 'r', ...at, branch: 'b', base: 'main', commit_id: 'a'.repeat(40), reviewer: 'reviewer', state: 'asked', at: AT }) // prettier-ignore
    const a = ask('x')
    check('code_asks', a, 'folder', [FOLDER], wrongKeys)
    check('code_asks', a, 'ref', refs, wrongRefs)
    check('code_asks', a, 'kind', CodeAskKindSchema.options, ['force', '', null])
    check('code_asks', a, 'card', ['{}', '{"a":1}'], ['[]', '1', 'x', '', null])
    check('code_asks', a, 'digest', [FOLDER], wrongKeys)
    check('code_asks', a, 'expires_at', [UNTIL], [AT, '2026-12-22T00:00:00.000Z', null])
    check('code_asks', a, 'decided_at', [null], [LATER])
    check('code_asks', a, 'result', [null], ['{}'])

    const c = command('x')
    check('code_commands', c, 'folder', [FOLDER], wrongKeys)
    check('code_commands', c, 'ref', refs, wrongRefs)
    check('code_commands', c, 'kind', ['terminal', 'git'], ['push', '', null])
    check('code_commands', c, 'command', ['ls'], ['', null])
    check('code_commands', c, 'started_at', [AT], [null])
    check('code_commands', c, 'ended_at', [null], [AT])
    check('code_commands', c, 'exit_code', [null], [0])
    check('code_commands', c, 'note', [null, 'Why.'], [''])
    check('code_commands', c, 'cut', [0, 1], [2, null])
    check('code_commands', c, 'output', ['', 'x'.repeat(CODE_OUTPUT_MAX_BYTES), 'ä'.repeat(CODE_OUTPUT_MAX_BYTES / 2)], ['x'.repeat(CODE_OUTPUT_MAX_BYTES + 1), 'ä'.repeat(CODE_OUTPUT_MAX_BYTES / 2 + 1), null]) // prettier-ignore
    const refused = command('x', { state: 'refused', started_at: null, ended_at: AT })
    check('code_commands', refused, 'ended_at', [AT], [null])
    check('code_commands', refused, 'started_at', [null], [AT])

    const remote = { folder: FOLDER, address: 'https://git.example/a', confirmed_at: AT }
    check('code_remotes', remote, 'folder', [FOLDER], wrongKeys)
    check('code_remotes', remote, 'address', ['git@git.example:a'], ['', null])

    const review = { id: 'x', ...at, branch: 'b', base: 'main', commit_id: 'a'.repeat(64), reviewer: 'reviewer', state: 'asked', at: AT } // prettier-ignore
    check('code_reviews', review, 'commit_id', ['a'.repeat(40), 'a'.repeat(64)], ['a'.repeat(41), 'A'.repeat(40), 'HEAD', null]) // prettier-ignore
    check('code_reviews', review, 'state', ['asked', 'reading', 'answered', 'failed'], ['open', null]) // prettier-ignore
    check('code_reviews', review, 'reviewer', ['reviewer'], ['', null])
    check('code_reviews', review, 'message_id', [null], ['m'])

    const note = { id: 'x', ...at, path: 'a.ts', line: 1, line_text: '', by_kind: 'person', by_id: 'you', text: 'x', at: AT } // prettier-ignore
    insert('line_comments', { ...note, id: 'first' })
    check('line_comments', note, 'folder', [FOLDER], wrongKeys)
    check('line_comments', note, 'ref', refs, wrongRefs)
    check('line_comments', note, 'line', [1, 99_999], [0, -1, null])
    check('line_comments', note, 'by_kind', ['person', 'agent'], ['server', null])
    check('line_comments', note, 'text', ['x', '€'.repeat(CODE_COMMENT_MAX)], ['', 'x'.repeat(16_385), null]) // prettier-ignore
    check('line_comments', note, 'answer_to', [null, 'first'], ['x', 'nowhere'])
    check('line_comments', note, 'review_id', [null, 'r'], ['nowhere'])
    const sent = { ...note, to_agent: 'builder', room_id: 'room', message_id: 'm' }
    expect(takes('line_comments', { ...note, to_agent: 'builder' })).toBe(true)
    for (const column of ['to_agent', 'room_id', 'message_id'])
      check('line_comments', sent, column, [sent[column as 'room_id']], [null])
    // One comment is one message.
    insert('line_comments', { ...sent, id: 'sent' })
    expect(takes('line_comments', sent)).toBe(false)
  })

  /** Sets the state the way a store does. An answer comes with its time. */
  const to = (state: string, id = 'a', more = '') => {
    const answer = ['allowed', 'refused'].includes(state) ? `, decided_at = '${LATER}', decided_by = 'you'` : '' // prettier-ignore
    return run(`UPDATE code_asks SET state = '${state}'${answer}${more} WHERE id = '${id}'`)
  }
  /** An ask in this state, reached step by step. */
  const reach: Record<string, string[]> = {
    ...{ open: [], allowed: ['allowed'], refused: ['refused'], expired: ['expired'] },
    used: ['allowed', 'used'],
  }

  test('an ask goes from open to an answer and from there to its one use, and no other way (U4-1b)', () => {
    const allowed = new Set(['open allowed', 'open refused', 'open expired', 'allowed used', 'allowed expired']) // prettier-ignore
    for (const from of CodeAskStateSchema.options) {
      if (from !== 'open') expect(() => insert('code_asks', ask('x', { state: from }))).toThrow('begins as open') // prettier-ignore
      for (const next of CodeAskStateSchema.options) {
        sqlite.exec('SAVEPOINT one')
        insert('code_asks', ask('a'))
        for (const step of reach[from]!) to(step)()
        // Also to the state it has: a second use is told that it is one.
        if (allowed.has(`${from} ${next}`)) to(next)()
        else expect(to(next), `${from} ${next}`).toThrow()
        sqlite.exec('ROLLBACK TO one; RELEASE one')
      }
    }
    // Used without an answer, or with one that came too late.
    insert('code_asks', ask('a'))
    expect(run("UPDATE code_asks SET state = 'allowed'")).toThrow('CHECK')
    for (const late of [UNTIL, '2026-12-23T00:10:00.001Z'])
      expect(run(`UPDATE code_asks SET state = 'allowed', decided_at = '${late}', decided_by = 'you'`)).toThrow('CHECK') // prettier-ignore
    // How it ended is said once, and only of one that was used.
    to('allowed')()
    expect(run("UPDATE code_asks SET result = '{}'")).toThrow('CHECK')
    to('used')()
    run(`UPDATE code_asks SET result = '{"state":"ok"}'`)()
    expect(run(`UPDATE code_asks SET result = '{"state":"failed"}'`)).toThrow('cannot change')
  })

  test('what an ask says stays, whatever way is tried and whatever state it has (U4-1b)', () => {
    const changes: Record<string, string> = {
      ...{ id: "'b'", folder: `'${'0'.repeat(64)}'`, ref: "'project:p'", kind: "'push'" },
      ...{ card: `'{"a":1}'`, digest: `'${'0'.repeat(64)}'`, created_at: `'${LATER}'` },
      ...{ expires_at: "'2027-01-01T00:00:00.000Z'" },
    }
    const columns = all(sqlite, "SELECT name FROM pragma_table_info('code_asks')").map((r) => r.name) // prettier-ignore
    expect([...Object.keys(changes), 'state', 'decided_at', 'decided_by', 'result'].sort()).toEqual(columns.sort()) // prettier-ignore
    for (const [state, steps] of Object.entries(reach)) {
      insert('code_asks', ask(state))
      for (const step of steps) to(step, state)()
      const row = all(sqlite, `SELECT * FROM code_asks WHERE id = '${state}'`)
      for (const [column, value] of Object.entries(changes))
        for (const or of ['', 'OR REPLACE'])
          expect(run(`UPDATE ${or} code_asks SET ${column} = ${value} WHERE id = '${state}'`), `${state} ${column}`).toThrow('cannot change') // prettier-ignore
      // Together with the answer too.
      if (state === 'open') expect(to('allowed', state, `, card = '{"a":1}'`)).toThrow('cannot change') // prettier-ignore
      else expect(run(`UPDATE code_asks SET decided_at = '${AT}', decided_by = 'x' WHERE id = '${state}'`), state).toThrow('cannot change') // prettier-ignore
      const names = Object.keys(ask(state))
      const again = `(${names.join()}) VALUES (${names.map(() => '?').join()})`
      for (const way of ['INSERT OR REPLACE INTO', 'REPLACE INTO', 'INSERT OR IGNORE INTO'])
        expect(() => sqlite.prepare(`${way} code_asks ${again}`).run(...Object.values(ask(state))), way).toThrow('cannot be replaced') // prettier-ignore
      expect(all(sqlite, `SELECT * FROM code_asks WHERE id = '${state}'`)).toEqual(row)
      const remove = run(`DELETE FROM code_asks WHERE id = '${state}'`)
      if (state === 'open' || state === 'allowed') expect(remove).toThrow('closed first')
      else remove()
    }
  })

  test('a command starts once and ends once, and one that asks starts only on its own used answer', () => {
    const set = (state: string, id: string) => {
      const times = { running: `, started_at = '${LATER}'`, asking: '' }[state] ?? `, ended_at = '${LATER}'` // prettier-ignore
      return run(`UPDATE code_commands SET state = '${state}'${times} WHERE id = '${id}'`)
    }
    for (const id of ['a', 'b', 'push'])
      insert('code_asks', ask(id, { kind: id === 'push' ? 'push' : 'command' }))
    // It asks with an open ask of its own folder and kind; nothing else begins with one.
    insert('code_asks', ask('else', { folder: '0'.repeat(64) }))
    for (const askId of ['push', 'else', 'nowhere'])
      expect(() => insert('code_commands', asking('x', askId)), askId).toThrow('asks first')
    expect(() => insert('code_commands', command('x', { ask_id: 'a' }))).toThrow('asks first')
    for (const state of ['asking', 'ended', 'lost'])
      expect(() => insert('code_commands', command('x', { state })), state).toThrow('asks first')
    insert('code_commands', asking('one', 'a'))
    // One answer, one command.
    expect(() => insert('code_commands', asking('two', 'a'))).toThrow('cannot be replaced')

    expect(set('running', 'one')).toThrow('used answer')
    to('allowed', 'a')()
    expect(set('running', 'one')).toThrow('used answer')
    // The answer to another ask doesn't count.
    to('allowed', 'b')()
    to('used', 'b')()
    expect(set('running', 'one')).toThrow('used answer')
    to('used', 'a')()
    set('running', 'one')()
    const allowed = new Set(['running ended', 'running lost'])
    for (const from of ['running', 'ended', 'lost', 'refused'])
      for (const next of CodeCommandStateSchema.options) {
        sqlite.exec('SAVEPOINT one')
        const ended: Row =
          from === 'refused' ? { state: 'refused', started_at: null, ended_at: AT } : {}
        insert('code_commands', command('x', ended))
        if (from === 'ended' || from === 'lost') set(from, 'x')()
        if (allowed.has(`${from} ${next}`)) set(next, 'x')()
        else expect(set(next, 'x'), `${from} ${next}`).toThrow('once')
        sqlite.exec('ROLLBACK TO one; RELEASE one')
      }

    const changes = { id: "'z'", rowid: '77', folder: `'${'0'.repeat(64)}'`, ref: "'project:p'", kind: "'git'", command: "'rm -rf .'", ask_id: "'b'", created_at: "'x'" } // prettier-ignore
    for (const [column, value] of Object.entries(changes))
      for (const or of ['', 'OR REPLACE'])
        expect(run(`UPDATE ${or} code_commands SET ${column} = ${value} WHERE id = 'one'`), column).toThrow('another one') // prettier-ignore
    // Its answer can't begin a second one, also after the first was tidied away.
    set('ended', 'one')()
    sqlite.exec("DELETE FROM code_commands WHERE id = 'one'")
    expect(() => insert('code_commands', asking('again', 'a'))).toThrow('asks first')
  })
})
