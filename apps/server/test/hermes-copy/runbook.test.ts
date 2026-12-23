import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { commandsBack, commandsFor } from '../../src/domain/hermes-copy/blockers.ts'
import { hermesPlaces } from '../../src/hermes/index.ts'
import { jobOf, taskOf } from './copy-helpers.ts'

// What the runbook tells a person to type into Hermes is what Score shows (RT.R7-7).

test('the runbook has every command Score shows, and no other that names an agent', () => {
  const text = readFileSync(
    new URL('../../../../docs/runbooks/RT.R7-move.md', import.meta.url),
    'utf8',
  )
  const written = [...text.matchAll(/\bhermes (?:-p|--profile)[^`\n]*/g)].map(([line]) =>
    line.trim().replaceAll('<id>', 'builder').replaceAll('<job>', 'a1b2'),
  )
  const jobs = [jobOf({ id: 'a1b2', enabled: true })]
  const shown = [
    ...commandsFor('builder', { jobs, tasks: [] }, [{ id: 'builder', state: 'on' }]),
    ...commandsBack('builder', [{ id: 'a1b2', title: 'Digest' }]),
  ].map(({ command }) => command)
  expect(shown).toHaveLength(4)
  expect([...new Set(written)].sort()).toEqual([...shown].sort())
  // A ready task has its own command, which names its board; the runbook sends the person to it.
  const [hold] = commandsFor(
    'builder',
    { jobs: [], tasks: [taskOf({ status: 'ready', assignee: 'builder' })] },
    [],
  )
  expect(hold?.command).toMatch(/^hermes kanban .*schedule/)
  expect(text).toMatch(/hermes kanban … schedule/)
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
