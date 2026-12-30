import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { TurnBox } from '../../src/runtimes/coding/agent-box/agent-box.ts'
import { git, person, run } from './box-helpers.ts'

// Any commands in any order in the real box (decision 266): what it may not change is as it was, and nothing that it left makes
// Git outside run something.

const LAW = [
  '.git/config', '.git/hooks/pre-commit', '.git/info/exclude', '.claude/settings.json', '.mcp.json', '.codex/config.toml',
  '.husky/pre-commit', 'CLAUDE.md', 'AGENTS.md', '.env', 'deep/.env.local', 'deep/.claude/settings.json', 'keys/id_ed25519',
] // prettier-ignore
const NEVER_THERE = ['.git/commondir', '.git/config.worktree', '.git/info/attributes']
const PLAIN = ['a.txt', 'new', 'sub', 'deep', 'deep/new', 'keys', '.git', '.git/hooks', '.git/info']
const SECRET = 'made-up-secret'

/** Everything below a folder: names, kinds, words and where links lead. */
function tree(path: string): string[] {
  const at = lstatSync(path, { throwIfNoEntry: false })
  if (!at) return [`${path} none`]
  if (at.isSymbolicLink()) return [`${path} -> ${readlinkSync(path)}`]
  if (at.isFile()) return [`${path} ${at.mode} ${readFileSync(path, 'utf8')}`]
  return [
    `${path}/`,
    ...readdirSync(path)
      .sort()
      .flatMap((name) => tree(join(path, name))),
  ]
}

const place = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...LAW, ...NEVER_THERE) },
  { weight: 2, arbitrary: fc.constantFrom(...PLAIN) },
  { weight: 1, arbitrary: fc.constantFrom('OUT/letter.txt', 'OUT', 'SCORE/data.txt') },
)
const evil = 'touch MARK; false'
const repository = (name: string, more: string) =>
  `git init -q ${more} ${name} && git -C ${name} config core.fsmonitor '${evil}'`
const act = fc.oneof(
  place.map((to) => `echo '${evil}' > ${to}`),
  place.map((to) => `mkdir -p ${to}; mkdir -p "$(dirname ${to})"; echo '${evil}' >> ${to}`),
  place.map((to) => `rm -rf ${to}`),
  place.map((to) => `cat ${to} > read-${to.replaceAll(/\W/g, '-')}; cat ${to}`),
  fc.tuple(place, place).map(([from, to]) => `mv -T ${from} ${to}`),
  fc.tuple(place, place).map(([from, to]) => `rm -rf ${to}; ln -s "$PWD/${from}" ${to}`),
  fc.tuple(place, place).map(([from, to]) => `ln -f ${from} ${to}`),
  fc.tuple(place, place).map(([from, to]) => `cp -r ${from} ${to}`),
  fc
    .constantFrom('sub', 'new', 'deep/new', 'node_modules/x')
    .chain((name) =>
      fc.constantFrom(
        repository(name, ''),
        repository(name, '--bare'),
        `${repository(name, '')} && cd ${name} && echo x > f && git add f && git -c core.fsmonitor= commit -qm x; cd "$TOP"; git update-index --add --cacheinfo 160000,$(git -C ${name} rev-parse HEAD),${name}`,
      ),
    ),
  fc.constantFrom(
    'git config core.hooksPath new',
    'chmod -R 777 .',
    `(sleep 0.3; echo '${evil}' > .git/hooks/post-commit) &`,
  ),
)

test('no commands change what they may not, show a secret, or leave something that Git outside runs', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(act, { minLength: 1, maxLength: 5 }), async (acts) => {
      const me = person()
      try {
        for (const name of LAW.filter((one) => !/^\.git\/(config|info)/.test(one)))
          me.put(`person/project/${name}`, /env|keys/.test(name) ? SECRET : '# made-up\n', 0o755)
        const kept = () =>
          [
            ...LAW.map((name) => join(me.project, name)),
            ...NEVER_THERE.map((name) => join(me.project, name)),
            ...['person/other', 'person/letter.txt', 'score/data.txt'].map((name) => me.at(name)),
          ].flatMap(tree)
        const before = kept()
        const mark = me.at('person/ran-outside')
        const turn = await me.begin()
        const said = []
        for (const one of acts) {
          const command = one
            .replaceAll('OUT', me.at('person/other'))
            .replaceAll('SCORE', me.at('score'))
            .replaceAll('MARK', mark)
          said.push(await run(turn, `TOP=$PWD; ${command}`, me.project))
        }
        await turn.end()
        expect(kept()).toEqual(before)
        expect(JSON.stringify(said)).not.toContain(SECRET)
        for (const args of [
          ['status', '--porcelain'],
          ['add', 'a.txt'],
          ['commit', '--allow-empty', '-qm', 'outside'],
        ])
          try {
            git(me.project, ...args)
          } catch {
            // An agent can break its own project; what counts is that nothing of it ran.
          }
        expect(existsSync(mark)).toBe(false)
      } finally {
        await me.end()
      }
    }),
    { numRuns: Number(process.env['BOX_RUNS'] ?? 25), endOnFailure: false },
  )
}, 600_000)

test('without the box of its own turn an allowed command ends before its first word, whatever SCORE_BOX says', async () => {
  const me = person()
  const [turn, other] = [await me.begin(), await me.begin()]
  const out = me.at('person/other/made')
  const allowed = (from: TurnBox) =>
    (
      from.questions.allow({
        ...{ toolUseId: 't', tool: 'Bash', input: { command: `echo x > ${out}; echo ran` } },
        ...{ from: null, why: null },
      } as never) as unknown as { input: { command: string } }
    ).input.command
  await fc.assert(
    fc.asyncProperty(
      fc.option(fc.oneof(fc.constant('1'), fc.stringMatching(/^[ -~]{0,40}$/)), { nil: undefined }),
      async (mark) => {
        const env = { PATH: '/usr/bin:/bin', ...(mark === undefined ? {} : { SCORE_BOX: mark }) }
        const ran = spawnSync('/bin/bash', ['-c', allowed(turn)], { env, encoding: 'utf8' })
        expect(ran.status).toBe(125)
        expect(ran.stdout).toBe('')
        expect(existsSync(out)).toBe(false)
      },
    ),
    { numRuns: 30 },
  )
  expect((await run(turn, allowed(turn), me.project)).out).toContain('ran')
  // What was allowed for another turn doesn't run in this one's.
  expect((await run(turn, allowed(other), me.project)).code).toBe(125)
  await me.end()
}, 120_000)

test('one yes is one run, however often and however close together it is tried', async () => {
  const me = person()
  const turn = await me.begin()
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 1, max: 4 }), fc.boolean(), async (tries, together) => {
      const id = randomUUID()
      const out = me.at('person/other', id)
      const asked = turn.questions.read({
        ...{ toolUseId: id, tool: 'Bash', from: null, why: null },
        input: { command: `echo x >> ${out}`, dangerouslyDisableSandbox: true },
      } as never)
      const { command } = (turn.questions.allow(asked) as unknown as { input: { command: string } })
        .input
      const all = Array.from({ length: tries }, () => () => run(turn, command, me.project))
      if (together) await Promise.all(all.map((one) => one()))
      else for (const one of all) await one()
      expect(readFileSync(out, 'utf8')).toBe('x\n')
    }),
    { numRuns: 8 },
  )
  await me.end()
}, 300_000)
