import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { programWorksIn, settleFolders } from '../src/domain/connector-sign-in/outside-files.ts'
import { strangersReached, webReached } from '../src/domain/connector-sign-in/strangers.ts'
import { chainTo, dir, insertRow, migrationDir, migrationFile, open } from './db-helpers.ts'
import {
  at,
  chatsOf,
  END,
  HERE,
  MARK,
  marksOf,
  SECOND,
  strangersIn,
  type Chats,
} from './notes-freed-helpers.ts'
import { BESIDE, REASONS } from './notes-freed-reasons.ts'

// Migration notes_freed (decision 279): what only a tool of the program itself had closed to notes becomes the web, and whatever may
// have another reason stays as it is.

const SQL = readFileSync(join(migrationDir, migrationFile('notes_freed')), 'utf8')
function before() {
  const db = open()
  migrate(db, chainTo('notes_freed', 'before'))
  return db
}
/** In a transaction that is taken back, so that one database serves every case. */
function trying(sqlite: DatabaseSync, work: (chats: Chats) => void) {
  sqlite.exec('BEGIN')
  try {
    work(chatsOf(sqlite))
  } finally {
    sqlite.exec('ROLLBACK')
  }
}

test('the chat as the version before really marked it: 0182 leaves it closed because of its own files, and now it takes notes', async () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('program_steps', 'before'))
  const folder = join(dir, 'app')
  mkdirSync(folder)
  const now = () => new Date().toISOString()
  const { room } = chatsOf(sqlite)
  const turn = (job: string, n: number) => {
    const id = `${job}-${n}`
    const message = {
      room_id: `r-${job}`,
      job_id: job,
      to: '[]',
      parts: '[]',
      refs: '[]',
      streaming: 0,
      created_at: now(),
      updated_at: now(),
    }
    insertRow(sqlite, 'messages', {
      id: `a-${id}`,
      author_kind: 'agent',
      author_agent_id: 'a',
      ...message,
    })
    insertRow(sqlite, 'runs', {
      id,
      profile: 'a',
      origin: 'score',
      score_turn_id: `t-${id}`,
      status: 'running',
      started_at: now(),
      updated_at: now(),
      runtime: 'claude-code',
    })
    insertRow(sqlite, 'message_runs', {
      message_id: `a-${id}`,
      turn_id: `t-${id}`,
      parent_message_id: `m-${job}`,
      room_id: `r-${job}`,
      agent_id: 'a',
      chain_id: `m-${job}`,
      hop: 0,
      input: '',
      agents: '[]',
      state: 'active',
      created_at: now(),
      job_id: job,
      run_id: id,
      work_copy: folder,
    })
    db.tx((tx) => programWorksIn(tx, { jobId: job, folder, agentId: 'a' }))
    let seq = 0
    return {
      step: (tool: string) =>
        insertRow(sqlite, 'tool_calls', {
          run_id: id,
          seq: (seq += 1),
          tool,
          status: 'ok',
          started_at: now(),
        }),
      end() {
        sqlite.prepare("UPDATE message_runs SET state = 'completed' WHERE run_id = ?").run(id)
        sqlite
          .prepare("UPDATE runs SET status = 'completed', ended_at = ? WHERE id = ?")
          .run(now(), id)
        settleFolders(sqlite)
      },
    }
  }
  room('work')
  const first = turn('work', 1)
  first.step('WebFetch')
  first.step('ListAgents')
  first.end()
  await sleep(50)
  const second = turn('work', 2)
  writeFileSync(join(folder, 'late.ts'), 'x')
  second.end()
  // Its next turn meets its own file: that is the row that 0182 took for another reason.
  await sleep(5)
  turn('work', 3).end()
  expect(sqlite.prepare('SELECT folder FROM outside_folders').all()).toEqual([{ folder }])
  migrate(db, chainTo('notes_freed', 'before'))
  expect(strangersReached(sqlite, { jobId: 'work' })).toBe(true)
  expect(strangersIn(sqlite, 'file')).toEqual(['late.ts'])

  migrate(db, chainTo('notes_freed', 'with'))
  expect(strangersReached(sqlite, { jobId: 'work' })).toBe(false)
  expect(webReached(sqlite, { jobId: 'work' })).toBe(true)
  expect(strangersIn(sqlite, 'file')).toEqual([])
  // A new chat that reads the file there.
  room('new')
  turn('new', 1)
  expect([
    strangersReached(sqlite, { jobId: 'new' }),
    webReached(sqlite, { jobId: 'new' }),
  ]).toEqual([false, true])
  expect(sqlite.prepare("SELECT name FROM sqlite_schema WHERE name GLOB 'freed_*'").all()).toEqual(
    [],
  )
})

const MINUTES = {
  before: MARK - 1,
  'at the mark': MARK,
  after: MARK + 2,
  'in the next turn': SECOND + 5,
}

test('beside other work that has nothing to do with it, the chat and its file are freed; a second run changes nothing', () => {
  const { sqlite } = before()
  for (const others of [[], ...Object.keys(BESIDE).map((one) => [one]), Object.keys(BESIDE)])
    trying(sqlite, (chats) => {
      chats.wrong('work')
      for (const other of others) BESIDE[other]!(chats)
      const was = marksOf(sqlite)
      sqlite.exec(SQL)
      const names = others.join(', ')
      expect(strangersIn(sqlite, 'job'), names).not.toContain('work')
      expect(strangersIn(sqlite, 'job'), names).not.toContain('twin')
      expect(strangersIn(sqlite, 'file'), names).toEqual([])
      const now = marksOf(sqlite)
      // Nothing else is different, and what was of strangers is of the web.
      const gone = was.words.filter(
        ({ id, source }) => ['work', 'twin'].includes(String(id)) && source === 'strangers',
      )
      expect(now.words, names).toEqual(was.words.filter((row) => !gone.includes(row)))
      expect(now.files).toEqual(was.files.filter(({ source }) => source === 'web'))
      expect(now.folders).toEqual(was.folders)
      sqlite.exec(SQL)
      expect(marksOf(sqlite)).toEqual(now)
    })
})

test('each reason alone keeps the chat and the files as they are, before, at and after the mark', () => {
  const { sqlite } = before()
  sqlite.exec('DROP TRIGGER telegram_asked_linked')
  for (const [name, reason] of Object.entries(REASONS))
    for (const [when, minute] of Object.entries(MINUTES))
      trying(sqlite, (chats) => {
        chats.wrong('work')
        reason(chats, minute, sqlite)
        const was = marksOf(sqlite)
        sqlite.exec(SQL)
        expect(marksOf(sqlite), `${name}, ${when}`).toEqual(was)
      })
})

test('so it does beside any other work and with any other reason, and for a second chat in the same place', () => {
  const { sqlite } = before()
  sqlite.exec('DROP TRIGGER telegram_asked_linked')
  const names = <T>(all: Record<string, T>) => fc.constantFrom(...Object.keys(all))
  fc.assert(
    fc.property(
      names(REASONS),
      fc.oneof(fc.constantFrom(...Object.values(MINUTES)), fc.integer({ min: -3, max: END - 2 })),
      fc.uniqueArray(names(BESIDE)),
      (name, minute, others) =>
        trying(sqlite, (chats) => {
          // Between its two turns nothing reaches it but by a file.
          const time = minute > 29 && minute < SECOND ? SECOND + 1 : Math.max(minute, 0)
          const reason = name.startsWith('an agent of Score')
            ? others.filter((one) => !one.startsWith('an agent of Score'))
            : others
          chats.wrong('work')
          REASONS[name]!(chats, time, sqlite)
          for (const other of reason) BESIDE[other]!(chats)
          sqlite.exec(SQL)
          expect(strangersIn(sqlite, 'job')).toContain('work')
          expect(strangersIn(sqlite, 'file')).toContain('work.ts')
          if (others.includes('a second chat with the same mistake')) {
            // It may have read the same.
            expect(strangersIn(sqlite, 'job')).toContain('twin')
            expect(strangersIn(sqlite, 'file')).toContain('twin.ts')
          }
        }),
    ),
    { numRuns: 400 },
  )
})

test('a mark that came long after such a tool is not of it, whatever it was', () => {
  const { sqlite } = before()
  trying(sqlite, (chats) => {
    chats.wrong('work')
    // By today’s rules the tool marks nothing, so this is another mark.
    sqlite.prepare("UPDATE outside_words SET at = ? WHERE source = 'strangers'").run(at(MARK + 5))
    const was = marksOf(sqlite)
    sqlite.exec(SQL)
    expect(marksOf(sqlite)).toEqual(was)
  })
})

test('a chat that may have read mail in one folder keeps those closed that worked beside it in another', () => {
  const { sqlite } = before()
  trying(sqlite, (chats) => {
    chats.wrong('work')
    chats.wrong('twin')
    chats.turn('twin', 3, END - 10, END, { folder: '/p/both' })
    chats.room('mail')
    chats.turn('mail', 1, END - 10, END, { folder: '/p/both' })
    chats.mark('mail', 'strangers', at(END - 10))
    const was = marksOf(sqlite)
    sqlite.exec(SQL)
    expect(marksOf(sqlite)).toEqual(was)
  })
})

test('where it came only later, mail from before the mark counts as well, and a chat without a known place stays closed', () => {
  const { sqlite } = before()
  const stays = (work: (chats: Chats) => void) =>
    trying(sqlite, (chats) => {
      chats.wrong('work')
      work(chats)
      const was = marksOf(sqlite)
      sqlite.exec(SQL)
      expect(marksOf(sqlite)).toEqual(was)
    })
  // The mark on the file is gone by now, with the file or because the person said that the folder is fine.
  const mailIn = ({ room, turn, mark }: Chats, folder: string, from: number, to: number) => {
    room('mail')
    turn('mail', 1, from, to, { folder })
    mark('mail', 'strangers', at(from))
  }
  stays((chats) => {
    mailIn(chats, '/p/late', -60, -30)
    chats.turn('work', 3, END + 1, END + 5, { folder: '/p/late' })
  })
  // It had worked there before, and was elsewhere when it was marked.
  stays((chats) => {
    chats.turn('work', 0, -100, -90, { folder: '/p/late' })
    mailIn(chats, '/p/late', -60, -30)
    chats.turn('work', 3, END + 1, END + 5, { folder: '/p/late' })
  })
  stays(() =>
    sqlite.exec(
      'UPDATE message_runs SET work_copy = NULL; DELETE FROM program_folders; DELETE FROM outside_files',
    ),
  )
})

test('turns from before Score wrote down where they work looked into the one folder that no other turn names, the first of them at the earliest', () => {
  const { sqlite } = before()
  const freed = (work: (chats: Chats) => void) => {
    let free = false
    trying(sqlite, (chats) => {
      chats.wrong('work')
      chats.turn('work', 8, -1000, -990)
      chats.turn('work', 9, -900, -890)
      chats.add('program_folders', { job_id: 'work', folder: '/p/own' })
      // Of chats that are gone by now, over before it first looked.
      chats.run('old', 'claude-code', -1100, -1001)
      chats.run('older', 'score', -1300, -1200)
      chats.step('older', 'write_file', at(-1250))
      work(chats)
      const was = marksOf(sqlite)
      sqlite.exec(SQL)
      free = !strangersIn(sqlite, 'job').includes('work')
      if (free) expect(strangersIn(sqlite, 'file')).toEqual([])
      else expect(marksOf(sqlite)).toEqual(was)
    })
    return free
  }
  expect(freed(() => undefined)).toBe(true)
  const gone = (from: number, to: number) => freed(({ run }) => void run('gone', 'codex', from, to))
  expect(gone(-1010, -999), 'over the first look').toBe(false)
  // The second of them may have worked in the project.
  expect(gone(-950, -940), 'between the two').toBe(false)
  expect(gone(-500, -400), 'between the last look and the mark').toBe(false)
  expect(
    freed(({ add }) => add('program_folders', { job_id: 'work', folder: '/p/else' })),
    'two such folders',
  ).toBe(false)
  expect(
    freed(({ turn }) => void turn('work', 10, END + 1, END + 2)),
    'one after the mark too',
  ).toBe(false)
  const only = () =>
    sqlite.exec(
      "UPDATE runs SET started_at = '" +
        at(END + 1) +
        "', ended_at = '" +
        at(END + 2) +
        "' WHERE id IN ('work-8', 'work-9')",
    )
  expect(freed(only), 'only after the mark').toBe(false)
  // A folder that a turn names, though only after the mark, isn't the one that they looked into.
  const late = ({ room, turn, mark }: Chats) => {
    room('mail')
    turn('mail', 1, -1100, -1050, { folder: '/p/late' })
    mark('mail', 'strangers', at(-1100))
    turn('work', 10, END + 1, END + 2, { folder: '/p/late' })
  }
  expect(freed(late), 'a named folder it came to later').toBe(false)
})

test('a turn that waited for its agent looked when it began, not when it was admitted', () => {
  const { sqlite } = before()
  const B = '/p/b'
  // Its second agent was asked before the mark. Mail had been in that folder, in a chat that was over by then.
  const freed = (
    begins: number,
    work: (chats: Chats) => void,
    folder: string | undefined = B,
    mail = -60,
  ) => {
    let free = false
    trying(sqlite, (chats) => {
      chats.wrong('work')
      chats.room('mail')
      chats.turn('mail', 1, mail, mail + 5, { folder: B })
      chats.mark('mail', 'strangers', at(mail))
      chats.step(chats.turn('work', 5, 1, 40, folder ? { folder } : {}), 'Bash', at(begins), 'ls')
      if (!folder) chats.add('program_folders', { job_id: 'work', folder: B })
      work(chats)
      const was = marksOf(sqlite)
      sqlite.exec(SQL)
      free = !strangersIn(sqlite, 'job').includes('work')
      if (!free) expect(marksOf(sqlite)).toEqual(was)
    })
    return free
  }
  const edited = ({ file }: Chats) => file('mail.txt', at(31), { folder: B })
  const nothing = () => undefined
  const nowhere = (begins: number) =>
    freed(begins, ({ turn }) => void turn('work', 4, -20, -10), '')
  // It edited the mail; the mail is gone; its folder wasn’t noted.
  expect([freed(32, edited), freed(32, nothing), nowhere(32)]).toEqual([false, false, false])
  // With a step from before the mark it had begun, and had found nothing.
  expect([freed(2, nothing), nowhere(2)]).toEqual([true, true])
  // Else its last turn there before counts.
  const earlier = (mail: number) =>
    freed(32, ({ turn }) => void turn('work', 4, -100, -90, { folder: B }), B, mail)
  expect([earlier(-60), earlier(-200)]).toEqual([false, true])
})

test('of two marks the earlier moment stays', () => {
  const { sqlite } = before()
  trying(sqlite, (chats) => {
    chats.wrong('work')
    chats.turn('work', 3, END + 1, null, { folder: HERE })
    sqlite.prepare("UPDATE outside_words SET at = ? WHERE source = 'web'").run(at(MARK + 1))
    const window = { folder: HERE, path: '', job_id: 'work' }
    chats.add('outside_windows', { ...window, source: 'strangers', at: at(END + 1) })
    chats.add('outside_windows', { ...window, source: 'web', at: at(END + 2) })
    sqlite.exec(SQL)
    const { words, windows } = marksOf(sqlite)
    expect([...words, ...windows].map(({ source, at: when }) => [source, when])).toEqual([
      ['web', at(MARK, 1)],
      ['web', at(END + 1)],
    ])
  })
})

test('a folder that only such a chat works in now is open as of the web', () => {
  const { sqlite } = before()
  trying(sqlite, (chats) => {
    chats.wrong('work')
    sqlite.exec(
      "DELETE FROM outside_words WHERE source = 'web'; DELETE FROM outside_files WHERE source = 'web'",
    )
    chats.turn('work', 3, END + 1, null, { folder: HERE })
    chats.add('outside_windows', {
      folder: HERE,
      path: '',
      job_id: 'work',
      source: 'strangers',
      at: at(END + 1),
    })
    sqlite.exec(SQL)
    const { words, files, windows } = marksOf(sqlite)
    expect([...words, ...files, ...windows].map(({ source }) => source)).toEqual([
      'web',
      'web',
      'web',
    ])
  })
})

test('in a database with 2,000 chats and 200,000 steps it takes a moment', () => {
  const { sqlite } = before()
  trying(sqlite, (chats) => {
    chats.wrong('work')
    for (let n = 0; n < 2_000; n += 1) {
      const folder = `/p/${n % 40}`
      if (n % 10 === 0) chats.wrong(`c${n}`, folder)
      else {
        chats.room(`c${n}`)
        for (let turn = 1; turn <= 3; turn += 1) chats.turn(`c${n}`, turn, n + turn, n + turn + 1, { folder })
        if (n % 7 === 0) chats.mark(`c${n}`, 'strangers', at(n))
      }
    }
    sqlite.exec('DROP TRIGGER outside_words_step')
    sqlite.exec(`INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at)
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 32)
      SELECT r.id, 1000 + i, 'Bash', 'git status; ' || hex(randomblob(300)), 'ok', r.started_at FROM runs r, n`)
    const from = performance.now()
    sqlite.exec(SQL)
    const took = performance.now() - from
    expect(strangersIn(sqlite, 'job')).not.toContain('work')
    expect(took).toBeLessThan(5_000)
  })
}, 60_000) // prettier-ignore
