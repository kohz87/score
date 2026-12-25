import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { commandsBack, commandsFor } from '../../../src/domain/hermes-copy/blockers.ts'
import { hermesPlaces } from '../../../src/hermes/index.ts'
import { jobOf, taskOf } from '../../hermes-copy/copy-helpers.ts'

// What the runbook tells a person to type into Hermes is what Score shows (RT.R7-7).

test('the runbook has every command Score shows, and no other that names an agent', () => {
  const text = readFileSync(
    new URL('../../../../../docs/runbooks/RT.R7-move.md', import.meta.url),
    'utf8',
  )
  const task = taskOf({ status: 'ready', assignee: 'builder' })
  const written = [...text.matchAll(/\bhermes (?:-p|--profile)[^`\n]*/g)].map(([line]) =>
    line
      .trim()
      .replaceAll('<id>', 'builder')
      .replaceAll('<job>', 'a1b2')
      .replaceAll('<board>', task.board)
      .replaceAll('<task>', task.id),
  )
  const [hold] = commandsFor('builder', { jobs: [], tasks: [task] }, [])
  const jobs = [jobOf({ id: 'a1b2', enabled: true })]
  const shown = [
    ...commandsFor('builder', { jobs, tasks: [] }, [{ id: 'builder', state: 'on' }]),
    hold!,
    ...commandsBack('builder', [{ id: 'a1b2', title: 'Digest' }], [task]),
  ].map(({ command }) => command)
  expect(shown).toHaveLength(6)
  expect([...new Set(written)].sort()).toEqual([...shown].sort())
  // The hash, the folder and the gateway are what tells a rehearsal from the real thing.
  for (const name of ['SCORE_HERMES_HOME', 'SCORE_HERMES_URL', 'sha256sum'])
    expect(text).toContain(name)
  expect(text.split('\n').length).toBeLessThan(200)
})

test('the start says which Hermes it is, as the runbook has it', () => {
  const said = hermesPlaces({ hermesHome: '/made/hermes-copy', hermesUrl: 'http://127.0.0.1:9' })
  expect(said).toBe('Hermes: folder /made/hermes-copy, gateway http://127.0.0.1:9')
  // Without an address it is the real one, and says so.
  expect(hermesPlaces({ hermesHome: '/made/hermes-copy', hermesUrl: undefined })).toMatch(
    /gateway http:\/\/127\.0\.0\.1:8642$/,
  )
})

test('R7-5g: a task that waits in Hermes comes with the command that holds it, and says it can still start', () => {
  const waiting = taskOf({
    id: 't-1',
    status: 'todo',
    assignee: 'builder',
    waitsFor: [{ board: 'main', id: 't-0', title: 'Draft' }],
  })
  const alone = taskOf({ id: 't-2', status: 'todo', assignee: 'builder' })
  const others = [
    taskOf({ id: 't-3', status: 'todo', assignee: 'lead' }),
    taskOf({ id: 't-4', status: 'done', assignee: 'builder' }),
  ]
  const shown = commandsFor('builder', { jobs: [], tasks: [waiting, alone, ...others] }, [])
  expect(shown.map(({ command }) => command)).toEqual([
    'hermes -p default kanban --board main schedule t-1',
    'hermes -p default kanban --board main schedule t-2',
  ])
  expect(shown[0]!.why).toMatch(/can still start it after the move, once what it waits for is done/)
  expect(shown[1]!.why).toMatch(/can still start it after the move, when it is let go of there/)
  for (const { why } of shown) expect(why).toMatch(/done twice.*unblock t-/)
})
