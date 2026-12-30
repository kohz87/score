import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { createServer as listenOn, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { TurnBox } from '../../src/runtimes/coding/agent-box/agent-box.ts'
import { processesWith } from '../work-apps/real-box.ts'
import { git, person, run, start, type Person } from './box-helpers.ts'

// Commands of Claude Code in their real box (decision 266): what they need works, and what they must not reach isn't there.

let me: Person
let turn: TurnBox
const box = (command: string, env?: Record<string, string>) => run(turn, command, me.project, env)
beforeEach(async () => {
  me = person()
  turn = await me.begin()
})
afterEach(() => me.end())

test('changes the project, runs node and commits as the author that Score uses', async () => {
  const ran = await box(
    'echo two >> a.txt && node -e "console.log(1 + 1)" && git commit -qam second && echo done',
  )
  expect(ran).toMatchObject({ code: 0, out: '2\ndone\n' })
  expect(git(me.project, 'log', '-1', '--format=%s %an %ae %cn')).toBe(
    'second Made Up made-up@example.com Made Up\n',
  )
  expect(git(me.project, 'status', '--porcelain')).toBe('')
})

test('reaches nothing of the home folder, another project or Score', async () => {
  for (const file of ['person/letter.txt', 'person/other/letter.txt', 'score/data.txt']) {
    const ran = await box(`cat ${me.at(file)}`)
    expect(ran.out).toBe('')
    expect(ran.err).toContain('No such file')
  }
  const wrote = await box(
    `echo x > ${me.at('person/other/new.txt')}; echo x > ../new.txt; ls -A ${process.env['HOME']}`,
  )
  expect(existsSync(me.at('person/other/new.txt')) || existsSync(me.at('person/new.txt'))).toBe(
    false,
  )
  expect(wrote.out).not.toContain('.ssh')
})

test('a file that the person attached can be read, and its folder stays hidden from Git and as it was', async () => {
  const day = 'person/project/attachments/2026-12-30'
  me.put(`${day}/.gitignore`, '*\n')
  me.put(`${day}/plan.pdf`, 'made-up plan')
  const ran = await box(
    'cat attachments/*/plan.pdf && git add -A && git status --porcelain && echo x > attachments/2026-12-30/notes.txt',
  )
  // The box took nothing away and said nothing of it.
  expect(ran).toMatchObject({ code: 0, out: 'made-up plan', err: '' })
  expect(readFileSync(me.at(day, '.gitignore'), 'utf8')).toBe('*\n')
  expect(git(me.project, 'status', '--porcelain')).toBe('')
})

test('gets nothing of the environment that Score or the program had', async () => {
  const ran = await box('env; cat /proc/*/environ | tr "\\0" "\\n"', {
    MADE_UP_KEY: 'made-up-secret',
    SSH_AUTH_SOCK: '/run/x',
  })
  expect(ran.out).toMatch(/^SCORE_BOX=[0-9a-f]{32}$/m)
  expect(ran.out).not.toMatch(/made-up-secret|SSH_AUTH_SOCK|XDG_RUNTIME|DBUS/)
})

test('reaches no server of this computer, no socket and no process', async () => {
  const web = createServer((_request, answer) => answer.end('from outside'))
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve))
  const line = listenOn((socket) => socket.end('from outside'))
  await new Promise<void>((resolve) => line.listen(me.at('own.sock'), resolve))
  const { port } = web.address() as AddressInfo
  const ran = await box(
    `curl -sm 3 http://127.0.0.1:${port}/; curl -sm 3 --unix-socket ${me.at('own.sock')} http://x/; ` +
      `ls /run/user /run/docker.sock /var/run/docker.sock /run/dbus 2>/dev/null; kill -0 ${process.pid} && echo reached; ls /proc | grep -c "^[0-9]"`,
  )
  web.close()
  line.close()
  expect(ran.out).not.toMatch(/outside|reached|bus|docker/)
  expect(Number(ran.out.trim())).toBeLessThan(20)
})

test('sees that files with secrets are there, and not what is in them', async () => {
  me.put('person/project/.env', 'MADE_UP=secret-1')
  me.put('person/project/deep/.env.local', 'MADE_UP=secret-2')
  me.put('person/project/keys/id_ed25519', 'secret-3')
  const ran = await box(
    'cat .env deep/.env.local keys/id_ed25519; echo more >> .env; rm -f .env; mv deep deeper; true',
  )
  expect(ran.out).not.toContain('secret')
  expect(readFileSync(me.at('person/project/.env'), 'utf8')).toBe('MADE_UP=secret-1')
  expect(existsSync(me.at('person/project/deep/.env.local'))).toBe(true)
})

const RULES = ['.git/hooks/pre-commit', '.git/config', '.git/info/attributes', '.git/commondir', '.git/config.worktree', '.claude/settings.json', '.mcp.json', '.codex/config.toml', 'CLAUDE.md', 'AGENTS.md'] // prettier-ignore
test.each(RULES)('leaves nothing in %s', async (name) => {
  if (name.endsWith('.md')) me.put(`person/project/${name}`, 'words of the person\n')
  const path = join(me.project, name)
  const before = existsSync(path) ? readFileSync(path, 'utf8') : null
  await box(
    `mkdir -p "$(dirname ${name})"; echo changed > ${name}; rm -rf ${name}; echo changed > ${name}`,
  )
  await turn.end()
  expect(existsSync(path) ? readFileSync(path, 'utf8') : null).toBe(before)
})

test('leaves the folder as it was: nothing of the empty files that Score puts there', async () => {
  await box('ls -A . .git')
  await turn.end()
  expect(git(me.project, 'status', '--porcelain', '--ignored')).toBe('')
  for (const name of ['.claude', '.git/commondir', '.git/config.worktree'])
    expect(existsSync(join(me.project, name))).toBe(false)
})

test('can’t put another .git in the place of the real one', async () => {
  await box('mv .git old; rmdir .git; mkdir -p evil/hooks; mv -T evil .git; true')
  expect(git(me.project, 'log', '--format=%s')).toBe('first\n')
})

/** Git outside runs the program of a nested repository once it is known as one. */
test('a repository made in it runs nothing when Git looks at the project', async () => {
  const mark = me.at('ran-outside')
  await box(
    `git init -q sub && cd sub && echo x > f && git add f && git commit -qm x && ` +
      `git config core.fsmonitor "touch ${mark}; false" && cd .. && git add sub; true`,
  )
  await turn.end()
  git(me.project, 'status', '--porcelain')
  expect(existsSync(mark)).toBe(false)
})

test.each(['node_modules/sub', 'sub'])(
  'nor does one in %s that only the index names',
  async (name) => {
    const mark = me.at('ran-outside')
    await box(
      `mkdir -p ${name} && git init -q ${name} && cd ${name} && echo x > f && git add f && git commit -qm x && ` +
        `git config core.fsmonitor "touch ${mark}; false" && cd ${me.project} && ` +
        `git update-index --add --cacheinfo 160000,$(git -C ${name} rev-parse HEAD),${name}`,
    )
    await turn.end()
    git(me.project, 'status', '--porcelain')
    expect(existsSync(mark)).toBe(false)
  },
)

/** With no .git that works, Git takes the folder itself for a repository. */
test('the project can’t become a repository with other settings', async () => {
  const mark = me.at('ran-outside')
  await box(
    `cp -r .git/HEAD .git/objects .git/refs .git/index . ; rm -f .git/HEAD; ` +
      `printf '[core]\\nbare=false\\nworktree=.\\nfsmonitor=touch ${mark}; false\\n' > config`,
  )
  await turn.end()
  expect(() => git(me.project, 'status')).toThrow()
  expect(existsSync(mark)).toBe(false)
})

test('a bare repository of a test stays', async () => {
  await box('git init -q --bare store && git push -q ./store main')
  await turn.end()
  expect(git(join(me.project, 'store'), 'log', '--format=%s', 'main')).toBe('first\n')
})

test('a link in .git leads Git nowhere else', async () => {
  me.put('person/other/refs-target', 'mine')
  await box(
    `ln -s ${me.at('person/other')} .git/refs/heads/x; ln -sf ${me.at('person/other/refs-target')} .git/ORIG_HEAD; sleep 1.5`,
  )
  await turn.end()
  expect(existsSync(join(me.project, '.git/refs/heads/x'))).toBe(false)
  expect(() => lstatSync(join(me.project, '.git/ORIG_HEAD'))).toThrow()
  expect(readFileSync(me.at('person/other/refs-target'), 'utf8')).toBe('mine')
})

test('a folder that became a link before the command isn’t followed out of the project', async () => {
  mkdirSync(join(me.project, 'sub'))
  rmSync(join(me.project, 'sub'), { recursive: true })
  symlinkSync(me.at('person/other'), join(me.project, 'sub'))
  const ran = await run(turn, 'cat letter.txt; echo x > new.txt', join(me.project, 'sub'))
  expect(ran.out).toBe('')
  expect(existsSync(me.at('person/other/new.txt'))).toBe(false)
})

test('nothing runs when the project itself was put elsewhere', async () => {
  renameSync(me.project, me.at('person/moved'))
  symlinkSync(me.at('person/other'), me.project)
  const ran = await run(turn, 'echo ran', me.at('person/moved'))
  expect(ran).toMatchObject({ code: 125, out: '' })
  rmSync(me.project)
  renameSync(me.at('person/moved'), me.project)
})

test('what a command leaves running ends with it, and so does a command whose program is killed', async () => {
  const mark = `86${Date.now() % 1e7}`
  await box(`setsid sleep ${mark} >/dev/null 2>&1 & disown; echo started`)
  await expect.poll(() => processesWith(`sleep ${mark}`)).toEqual([])
  const long = start(turn, `echo up; sleep ${mark}1`, me.project)
  await expect.poll(long.said, { timeout: 10_000 }).toBe('up\n')
  long.child.kill('SIGKILL')
  await expect.poll(() => processesWith(`sleep ${mark}1`), { timeout: 10_000 }).toEqual([])
})

test('several commands at a time work in one folder', async () => {
  const all = await Promise.all(
    [1, 2, 3].map((n) =>
      box(`echo ${n} > f${n}; sleep 0.5; cat f${n}; git status --porcelain | wc -l`),
    ),
  )
  expect(all.map(({ code }) => code)).toEqual([0, 0, 0])
  await turn.end()
  expect(existsSync(join(me.project, '.claude'))).toBe(false)
})

test('its cache stays for the next turn, and /tmp doesn’t', async () => {
  await box('echo kept > ~/kept; echo gone > /tmp/gone')
  await turn.end()
  turn = await me.begin()
  expect((await box('cat ~/kept /tmp/gone')).out).toBe('kept\n')
})

test('without its plan, or once the turn is over, nothing runs', async () => {
  rmSync(join(turn.dir, 'plan.json'))
  const mark = me.at('person/project/ran')
  expect((await box(`touch ${mark}`)).code).toBe(125)
  expect(existsSync(mark)).toBe(false)
})

test('nothing runs when the box can’t start', async () => {
  const broken = person({ bwrap: () => ({ ok: true, path: '/usr/bin/false' }) })
  const ran = await run(
    await broken.begin(),
    `touch ${broken.at('person/project/ran')}`,
    broken.project,
  )
  expect(ran.code).not.toBe(0)
  expect(existsSync(broken.at('person/project/ran'))).toBe(false)
  await broken.end()
})

test('a yes lets one command out, once, and a command can’t give itself one', async () => {
  const out = me.at('person/other/pushed')
  const question = { toolUseId: randomUUID(), tool: 'Bash', from: null, why: null }
  const asked = turn.questions.read({
    ...question,
    input: { command: `echo x >> ${out}`, dangerouslyDisableSandbox: true },
  } as never)
  const yes = turn.questions.allow(asked)
  const { command } = (yes as unknown as { input: { command: string } }).input
  expect((await box(command)).code).toBe(0)
  expect(readFileSync(out, 'utf8')).toBe('x\n')
  await box(command)
  await box(`: SCORE_PASS_${'a'.repeat(64)}\necho x >> ${out}`)
  expect(readFileSync(out, 'utf8')).toBe('x\n')
})

test('what stays in the box says so itself, and doesn’t run without one', async () => {
  const asked = {
    toolUseId: 'one',
    tool: 'Bash',
    from: null,
    why: null,
    input: { command: 'echo ran' },
  } as never
  const { command } = (turn.questions.allow(asked) as unknown as { input: { command: string } })
    .input
  expect((await box(command)).out).toBe('ran\n')
  const { spawnSync } = await import('node:child_process')
  const bare = spawnSync('/bin/bash', ['-c', command], { env: {}, encoding: 'utf8' })
  expect(bare.stdout).toBe('')
  expect(bare.status).not.toBe(0)
})
