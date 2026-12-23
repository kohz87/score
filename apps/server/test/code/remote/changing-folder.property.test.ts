import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { dir } from '../../db-helpers.ts'
import { gitIn } from '../git/helpers.ts'
import { place } from '../helpers.ts'
import { allow, askNow, cardOf, press, serve, world, type World } from './helpers.ts'

// U4-5b: the folder changes at any moment between the press and the push. What arrives is what the card said, or nothing.

const wrongOf = (at: World) => path.join(at.at.home, 'wrong.git')
const transfer = (at: World) => path.join(at.at.own, '.git/score-transfer')
const files = (at: World): string[] => {
  try {
    return fs.readdirSync(transfer(at)).map((name) => path.join(transfer(at), name))
  } catch {
    return []
  }
}
let count = 0
const CHANGES: Record<string, (at: World) => void> = {
  commit: (at) => void at.commit(`n${(count += 1)}.txt`, 'x\n'),
  amend: (at) =>
    void at.run('commit', '-q', '--amend', '--allow-empty', '-m', `Other ${(count += 1)}`),
  back: (at) => void at.run('reset', '-q', '--soft', 'HEAD~1'),
  address: (at) => void at.run('config', 'remote.origin.url', wrongOf(at)),
  pushurl: (at) => void at.run('config', 'remote.origin.pushurl', wrongOf(at)),
  insteadOf: (at) => void at.run('config', `url.${wrongOf(at)}.insteadOf`, at.bare),
  upstream(at) {
    at.run('config', 'remote.wrong.url', wrongOf(at))
    at.run('config', 'branch.main.remote', 'wrong')
  },
  tracking: (at) => void at.run('update-ref', 'refs/remotes/origin/main', 'HEAD'),
  'another branch': (at) => void at.run('checkout', '-q', '-B', `b${(count += 1)}`),
  'half a file'(at) {
    for (const file of files(at)) fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2))
  },
  'another file'(at) {
    at.run('commit', '-q', '--allow-empty', '-m', 'Hidden')
    for (const file of files(at)) {
      fs.rmSync(file)
      at.run('bundle', 'create', '-q', file, 'refs/heads/main')
    }
  },
  'a link for the file'(at) {
    for (const file of files(at)) {
      fs.rmSync(file)
      fs.symlinkSync(path.join(at.at.home, 'secret'), file)
    }
  },
  'a link for the folder'(at) {
    fs.rmSync(transfer(at), { recursive: true, force: true })
    fs.symlinkSync(at.at.outside, transfer(at))
  },
}
/** One before each start of the box, one after it, one before the answer, and one before Git goes to the network. */
const moments = [
  'before 0',
  'after 0',
  'before the answer',
  'before the network',
  'before 1',
] as const

test('what arrives is what the card said, or nothing, whatever the folder does meanwhile', async () => {
  const seen = { arrived: 0, refused: 0 }
  const change = fc.record({
    when: fc.constantFrom(...moments),
    what: fc.constantFrom(...Object.keys(CHANGES)),
  })
  await fc.assert(
    fc.asyncProperty(fc.array(change, { minLength: 1, maxLength: 3 }), async (changes) => {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.mkdirSync(dir)
      const at = world(place())
      gitIn(at.at.home, ['init', '-q', '--bare', wrongOf(at)])
      fs.writeFileSync(path.join(at.at.home, 'secret'), 'secret')
      at.commit('b.txt', 'b\n')
      const now = (when: (typeof moments)[number] | string) => {
        for (const one of changes)
          if (one.when === when)
            try {
              CHANGES[one.what]!(at)
            } catch {
              // Not possible at this moment.
            }
      }
      let starts = 0
      const run = at.box.run
      at.box.run = async (request) => {
        const n = starts
        starts += 1
        now(`before ${n}`)
        const end = await run(request)
        now(`after ${n}`)
        return end
      }
      const server = serve(
        at,
        {},
        {
          wrap: (git) => ({
            local: git.local,
            network(copy, args, signal) {
              if (args.includes('push')) now('before the network')
              return git.network(copy, args, signal)
            },
          }),
        },
      )
      const ask = await press(server, 'push', at).catch(() => null)
      expect(at.arrived()).toBeNull()
      if (ask) {
        const card = cardOf(ask)
        now('before the answer')
        const result = await allow(server, ask).catch(() => null)
        const ids = card.commits.map(({ id }) => id)
        const there = [at.bare, wrongOf(at)].map((bare) => {
          const refs = gitIn(bare, ['for-each-ref', '--format=%(refname) %(objectname)']).trim()
          return refs === '' ? null : refs
        })
        const wanted = `refs/heads/${card.branch} ${ids[0]}`
        if (result?.state === 'ok') {
          seen.arrived += 1
          expect(there).toEqual(
            [at.bare, wrongOf(at)].map((bare) => (bare === card.address ? wanted : null)),
          )
          expect(gitIn(card.address, ['rev-list', ids[0]!]).trim().split('\n').sort()).toEqual(
            ids.sort(),
          )
        } else expect(there).toEqual([null, null])
        expect(askNow(server, ask.id).state).not.toBe('allowed')
      } else seen.refused += 1
      expect(fs.readdirSync(at.at.outside)).toEqual([])
      expect(fs.readFileSync(path.join(at.at.home, 'secret'), 'utf8')).toBe('secret')
      expect(server.errors).toEqual([])
    }),
    { numRuns: 50 },
  )
  console.info('a changing folder', seen)
  expect(Math.min(seen.arrived, seen.refused)).toBeGreaterThan(3)
}, 240_000)
