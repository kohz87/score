import { randomBytes } from 'node:crypto'
import { expect, test } from 'vitest'
import { sealer } from '../../src/auth/sealing.ts'
import {
  approveProgram,
  changeProgram,
  insertProgram,
  programRow,
  programSeals,
  removedPrograms,
} from '../../src/connector-programs/store.ts'
import type { ProgramWords } from '../../src/connector-programs/types.ts'
import { mcpServerRow, removeMcpServer } from '../../src/domain/mcp-servers/store.ts'
import { database } from '../prices/prices-helpers.ts'
import { runtimeCode } from './made-up-programs.ts'

const NOW = '2026-12-24T10:00:00.000Z'
const words: ProgramWords = {
  ...{ command: 'node', args: ['a'], env: [{ name: 'A', sealed: 'x' }], network: 'none' },
  ...{ folders: [{ path: '/srv/a', write: false }], source: null },
}
function approved() {
  const { sqlite } = database()
  insertProgram(sqlite, { id: 'one', label: 'One', base: '/srv/work/desks' }, words, runtimeCode(), NOW) // prettier-ignore
  expect(approveProgram(sqlite, 'one', programRow(sqlite, 'one')!.digest, NOW)).toBe(true)
  return sqlite
}

// NEW R3-11d: whatever is changed ends the yes, whoever writes it.
test.each([
  ['command', "'python3'"],
  ['args', `'["b"]'`],
  ['env', `'[]'`],
  ['network', "'internet'"],
  ['folders', `'[{"path":"/srv/a","write":true}]'`],
  ['source', "'/srv/b'"],
  ['code', `'{}'`],
  ['digest', `'${'b'.repeat(64)}'`],
])('the database takes no other %s under an old yes', (column, value) => {
  const sqlite = approved()
  const set = `UPDATE connector_programs SET ${column} = ${value}`
  expect(() => sqlite.exec(set)).toThrow('waits for a person')
  expect(programRow(sqlite, 'one')?.approved).toBe(true)
  expect(() => sqlite.exec(`${set}, approved_digest = '${'c'.repeat(64)}'`)).toThrow()
})

test('each part of the words and the code makes another digest and another address', () => {
  const sqlite = approved()
  const { digest } = programRow(sqlite, 'one')!
  const seen = new Set([digest, mcpServerRow(sqlite, 'one')!.url])
  const changes: Partial<ProgramWords>[] = [
    ...[{ command: 'python3' }, { args: ['a', ''] }, { args: [] }, { network: 'internet' as const }],
    ...[{ env: [{ name: 'A', sealed: 'y' }] }, { env: [{ name: 'B', sealed: 'x' }] }],
    ...[{ folders: [] }, { folders: [{ path: '/srv/a', write: true }] }, { source: '/srv/b' }],
  ] // prettier-ignore
  for (const change of changes) {
    changeProgram(sqlite, 'one', { ...words, ...change }, runtimeCode(), NOW)
    expect(programRow(sqlite, 'one')?.approved).toBe(false)
    seen.add(programRow(sqlite, 'one')!.digest).add(mcpServerRow(sqlite, 'one')!.url)
  }
  changeProgram(sqlite, 'one', words, runtimeCode('b'.repeat(64)), NOW)
  seen.add(programRow(sqlite, 'one')!.digest).add(mcpServerRow(sqlite, 'one')!.url)
  expect(seen.size).toBe(2 * (changes.length + 2))
  // Back to what it was: a person says yes again.
  changeProgram(sqlite, 'one', words, runtimeCode(), NOW)
  expect(programRow(sqlite, 'one')).toMatchObject({ digest, approved: false })
  expect(approveProgram(sqlite, 'one', 'c'.repeat(64), NOW)).toBe(false)
})

test('nothing without its code is approved; a removed one keeps neither its values nor its yes', () => {
  const sqlite = approved()
  changeProgram(sqlite, 'one', words, null, NOW)
  expect(approveProgram(sqlite, 'one', programRow(sqlite, 'one')!.digest, NOW)).toBe(false)
  removeMcpServer(sqlite, 'one', NOW)
  expect(programRow(sqlite, 'one')).toBeNull()
  expect(sqlite.prepare('SELECT env, approved_digest FROM connector_programs').get()).toEqual({
    ...{ env: '[]', approved_digest: null },
  })
  expect(removedPrograms(sqlite)).toEqual([{ id: 'one', base: '/srv/work/desks' }])
})

test('a sealed value opens for its own connector and name alone', () => {
  const box = sealer(randomBytes(32))
  const seals = programSeals(() => box)
  const sealed = seals.seal('one', 'A', 'made-up value')
  expect(seals.open({ id: 'one', env: [{ name: 'A', sealed }] })).toEqual({ A: 'made-up value' })
  expect(() => seals.open({ id: 'two', env: [{ name: 'A', sealed }] })).toThrow('does not open')
  expect(() => seals.open({ id: 'one', env: [{ name: 'B', sealed }] })).toThrow('does not open')
})
