import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  assertAllowedSegments,
  parseRelativePath,
  WorkspaceError,
} from '../../src/workspace/policy.ts'
import { AGENT, code, place, PROJECT, q, TWIN, type Method, type Place } from './helpers.ts'

/** Everything under a folder: what it is and what it holds. */
function all(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(folder, entry.name)
    if (entry.isDirectory()) return [`${at}/`, ...all(at)]
    return [`${at} ${entry.isFile() ? fs.readFileSync(at, 'utf8') : fs.readlinkSync(at)}`]
  })
}

const SECRET = 'SECRET-TEXT'
const names = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.constantFrom('a', 'src', 'é', 'e\u0301', 'out', 'in', 'loop', 'file'),
  },
  { weight: 3, arbitrary: fc.constantFrom('..', '.', '', '...', '.. ', '%2e%2e', '\\', '~') },
  { weight: 3, arbitrary: fc.constantFrom('.git', '.GIT', '.Git', 'hooks', 'config') },
  { weight: 3, arbitrary: fc.constantFrom('.env', '.ENV.local', 'x.KEY', 'id_rsa', 'auth.json') },
  { weight: 1, arbitrary: fc.constantFrom('n'.repeat(256), 'é'.repeat(200), 'a\0b', 'C:', 'a\nb') },
  { weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 5 }) },
)
const paths = fc
  .tuple(fc.constantFrom('', '', '', '/', '\\', './'), fc.array(names, { maxLength: 5 }))
  .map(([start, parts]) => start + parts.join('/'))
  .filter((name) => name.isWellFormed())

/** What `policy.ts` says about the words of a path, whatever is on the disk. */
function verdict(name: string, use: 'list' | 'read' | 'mutate'): string | null {
  try {
    const segments = parseRelativePath(name)
    // The folder itself can be listed, and nothing else.
    if (segments.length === 0 && use !== 'list') return '400:bad_path'
    assertAllowedSegments(segments, use)
    return null
  } catch (error) {
    if (error instanceof WorkspaceError) return `${error.status}:${error.code}`
    throw error
  }
}

function lay(root: string, outside: string) {
  for (const old of fs.readdirSync(root)) fs.rmSync(path.join(root, old), { recursive: true })
  for (const folder of ['src/a', '.git/hooks', 'é'])
    fs.mkdirSync(path.join(root, folder), { recursive: true })
  fs.writeFileSync(path.join(root, 'file'), 'text')
  fs.writeFileSync(path.join(root, 'src/file'), 'text')
  for (const secret of ['.env', 'src/x.KEY', 'id_rsa', '.git/config', 'src/a/auth.json'])
    fs.writeFileSync(path.join(root, secret), SECRET)
  fs.symlinkSync(outside, path.join(root, 'out'))
  fs.symlinkSync('src', path.join(root, 'in'))
  fs.symlinkSync('loop', path.join(root, 'loop'))
  fs.symlinkSync('../.env', path.join(root, 'src/out'))
}

test('U4-2a: with any path no route reads or writes outside the folder or a secret, and the verdict is that of policy.ts', async () => {
  const at = place()
  fs.writeFileSync(path.join(at.outside, 'file'), SECRET)
  const beyond = all(at.outside)
  const seen = new Set<number>()
  await fc.assert(
    fc.asyncProperty(paths, paths, fc.constantFrom(AGENT, PROJECT), async (name, other, ref) => {
      const root = ref === AGENT ? at.own : at.site
      lay(root, at.outside)
      // Without the places: a folder that holds one can be moved, inside this folder and with all that is in it.
      const secrets = () =>
        all(root)
          .filter((line) => line.endsWith(SECRET))
          .map((line) => path.basename(line))
          .sort()
      const kept = secrets()
      const to = `${other}2`
      const asked: [Method, string, object | undefined, (string | null)[]][] = [
        ['GET', `/tree?path=${q(name)}`, undefined, [verdict(name, 'list')]],
        ['GET', `/file?path=${q(name)}`, undefined, [verdict(name, 'read')]],
        ['GET', `/file?path=${q(name)}&download=1`, undefined, [verdict(name, 'read')]],
        ['PUT', `/file?path=${q(name)}`, { content: 'x', etag: null }, [verdict(name, 'mutate')]],
        ['POST', '/entries', { path: other, kind: 'dir' }, [verdict(other, 'mutate')]],
        ['POST', '/move', { from: name, to }, [verdict(name, 'mutate'), verdict(to, 'mutate')]],
        ['DELETE', `/entries?path=${q(name)}&recursive=1`, undefined, [verdict(name, 'mutate')]],
      ]
      for (const [method, url, body, verdicts] of asked) {
        const answer = await at.send(method, code(ref) + url, body)
        const what = `${method} ${JSON.stringify(url)}`
        seen.add(answer.statusCode)
        expect(answer.body, what).not.toContain(SECRET)
        expect(answer.statusCode, what).toBeLessThan(500)
        const said =
          answer.statusCode < 400 ? 'ok' : `${answer.statusCode}:${answer.json().error.code}`
        const refused = verdicts.find((one) => one !== null)
        // An empty name in a request is refused before any rule of paths.
        const empty = method === 'POST' && (url === '/move' ? name : other) === ''
        if (empty) expect(said, what).toBe('400:bad_request')
        else if (refused) expect(said, what).toBe(refused)
      }
      expect(all(at.outside)).toEqual(beyond)
      expect(secrets()).toEqual(kept)
    }),
    { numRuns: 250 },
  )
  for (const status of [200, 201, 400, 403, 404, 409]) expect([...seen]).toContain(status)
}, 60_000)

type Step =
  | { act: 'load'; who: number }
  | { act: 'save'; who: number }
  | { act: 'both'; one: number; two: number }
  | { act: 'agent'; how: 'write' | 'remove' }

/** Three tabs on one file: two of the agent's folder and one of the project that is the same folder. */
const TABS = [AGENT, AGENT, TWIN]
const who = fc.nat({ max: TABS.length - 1 })
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 3, arbitrary: who.map((one) => ({ act: 'load' as const, who: one })) },
  { weight: 4, arbitrary: who.map((one) => ({ act: 'save' as const, who: one })) },
  { weight: 2, arbitrary: fc.record({ act: fc.constant('both' as const), one: who, two: who }) },
  { weight: 2, arbitrary: fc.constant({ act: 'agent' as const, how: 'write' as const }) },
  { weight: 1, arbitrary: fc.constant({ act: 'agent' as const, how: 'remove' as const }) },
)

test('U4-2b: a save never overwrites a version that wasn’t on that screen, in any order with an agent and other tabs', async () => {
  const at: Place = place()
  const file = path.join(at.own, 'a.txt')
  const onDisk = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)
  const seen = new Set<string>()
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 14 }), async (steps) => {
      fs.writeFileSync(file, 'start')
      let n = 0
      const tabs = TABS.map((ref) => ({ ref, text: null as string | null, etag: null as string | null })) // prettier-ignore
      const url = (ref: string) => `${code(ref)}/file?path=a.txt&root=${q(at.own)}`
      const load = async (tab: (typeof tabs)[number]) => {
        const answer = await at.send('GET', url(tab.ref))
        const there = answer.statusCode === 200
        tab.text = there ? answer.body : null
        tab.etag = there ? JSON.parse(String(answer.headers['etag'])) : null
      }
      const save = async (tab: (typeof tabs)[number]) => {
        const mine = `text ${++n}`
        const before = tab.text
        const answer = await at.send('PUT', url(tab.ref), { content: mine, etag: tab.etag })
        const ok = answer.statusCode === 200
        if (ok) Object.assign(tab, { text: mine, etag: answer.json().etag })
        return { ok, answer, mine, before }
      }
      /** A refusal says what is there now, so that the person can choose. */
      const refusal = ({ answer }: Awaited<ReturnType<typeof save>>, etag: string | null) => {
        seen.add(String(answer.statusCode))
        if (etag === null) expect(answer.statusCode).toBe(409)
        else expect(answer.statusCode).toBe(412)
      }
      for (const tab of tabs) await load(tab)
      for (const one of steps) {
        if (one.act === 'agent') {
          if (one.how === 'write') fs.writeFileSync(file, `agent ${++n}`)
          else fs.rmSync(file, { force: true })
        } else if (one.act === 'load') await load(tabs[one.who]!)
        else if (one.act === 'save') {
          const there = onDisk()
          const { etag } = tabs[one.who]!
          const result = await save(tabs[one.who]!)
          expect(result.ok).toBe(result.before === there)
          expect(onDisk()).toBe(result.ok ? result.mine : there)
          if (!result.ok) refusal(result, etag)
        } else if (one.one !== one.two) {
          const there = onDisk()
          const pair = [tabs[one.one]!, tabs[one.two]!]
          const etags = pair.map(({ etag }) => etag)
          const results = await Promise.all(pair.map(save))
          const won = results.filter(({ ok }) => ok)
          // Of two at once that saw the same, one; the other is told.
          expect(won.length).toBe(results.some(({ before }) => before === there) ? 1 : 0)
          for (const { before } of won) expect(before).toBe(there)
          expect(onDisk()).toBe(won[0]?.mine ?? there)
          results.forEach((result, index) => result.ok || refusal(result, etags[index]!))
          if (won.length === 1) seen.add('one of two')
        }
      }
    }),
    { numRuns: 200 },
  )
  expect([...seen].sort()).toEqual(['409', '412', 'one of two'])
}, 60_000)
