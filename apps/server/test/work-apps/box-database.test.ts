import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { DataBroken, startDatabase } from '../../src/work-apps/box/database.mjs'

// When the PostgreSQL beside an app begins anew, and when its data are at fault (decision 252), with made-up programs. The real one
// is in real-database.test.ts.

let top = ''
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'database-'))
  mkdirSync(join(top, 'bin'))
  mkdirSync(join(top, 'data'))
  // It says how often it was made; one whose files say "bad" doesn't start.
  program('initdb', 'mkdir "$2"; echo made >> "$2/../made"')
  program(
    'postgres',
    `[ "$1" = --single ] && exit 0
[ -e "$2/bad" ] && { echo 'made-up fault' >&2; exit 1; }
printf '%s\\n' 1 2 3 4 5 6 7 ready > "$2/postmaster.pid"
exec sleep 60`,
  )
})
afterEach(() => rmSync(top, { recursive: true, force: true }))
const program = (name: string, does: string) =>
  writeFileSync(join(top, 'bin', name), `#!/bin/sh\n${does}\n`, { mode: 0o755 })
const made = () => readFileSync(join(top, 'data', 'made'), 'utf8').split('\n').length - 1

async function start(over: { boot?: string; fresh?: boolean } = {}) {
  const plan = { bin: join(top, 'bin'), libs: null, folder: join(top, 'data'), port: 5432 }
  const how = { ...plan, boot: 'boot-1', fresh: false, ...over }
  const { child, isNew, filled } = await startDatabase(how, 'postgresql://score:x@127.0.0.1:5432/app') // prettier-ignore
  filled()
  await new Promise((resolve) => (child.once('exit', resolve), child.kill('SIGKILL')))
  return isNew
}

test('it is kept from start to start, and new after a restart of the computer or when asked', async () => {
  expect([await start(), await start(), made()]).toEqual([true, false, 1])
  // Nothing of it waits for the disk, so a power cut may have left half of it.
  expect([await start({ boot: 'boot-2' }), await start({ boot: 'boot-2' }), made()]).toEqual([
    ...[true, false, 2],
  ])
  expect([await start({ boot: 'boot-2', fresh: true }), made()]).toEqual([true, 3])
})

test('old data that don’t start are told apart from a PostgreSQL that doesn’t', async () => {
  await start()
  writeFileSync(join(top, 'data', 'pg', 'bad'), '')
  const old = await start().catch((error: Error) => error)
  expect(old).toBeInstanceOf(DataBroken)
  expect(String(old)).toContain('made-up fault')
  expect(await start({ fresh: true })).toBe(true)
  program('postgres', 'exit 1')
  const fresh = await start({ fresh: true }).catch((error: Error) => error)
  expect(fresh).toBeInstanceOf(Error)
  expect(fresh).not.toBeInstanceOf(DataBroken)
})
