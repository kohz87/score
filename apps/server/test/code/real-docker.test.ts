import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { createCodeCommands } from '../../src/code/command.ts'
import type { OpenFolder } from '../../src/code/folders.ts'
import { createCodeGit } from '../../src/code/git/code-git.ts'
import { createGitRows } from '../../src/code/git/git-rows.ts'
import { createReviewGit } from '../../src/code/git/review-git.ts'
import { createGitTransfer } from '../../src/code/git/transfer.ts'
import { createUndoStore } from '../../src/code/git/undo-store.ts'
import { cleanUp } from '../../src/runtimes/score/sandbox/cleanup.ts'
import { createDockerSandbox } from '../../src/runtimes/score/sandbox/docker-run.ts'
import { createSandboxStore } from '../../src/runtimes/score/sandbox/sandbox-store.ts'
import {
  emptyClientFolder,
  findDocker,
  startProcess,
} from '../../src/runtimes/score/sandbox/start-process.ts'
import { MadeUpClock, MadeUpDocker, MadeUpRows, serverOn } from '../score/docker-made-up.ts'
import { realClock } from '../score/engine-helpers.ts'
import { AUTHOR, gitIn, seen, staged } from './git/helpers.ts'
import { AGENT } from './helpers.ts'
import { allow, askNow, elsewhere, press, serve, world } from './remote/helpers.ts'

// Code in the real Docker, for the lead: SCORE_REAL_DOCKER=1 (docs/SETUP.md, "Code"). Git in the box is 2.39 there, and older
// than the one of the other tests. Folders are temporary, the remote is a folder, the installation id is its own, and nothing
// is pulled from anywhere.

const asked = process.env.SCORE_REAL_DOCKER === '1'
if (!asked) console.info('real-docker.test.ts: not run (SCORE_REAL_DOCKER=1 runs it)')

const INSTALLATION = 'c0de'.repeat(4)
const FILES = 60_000
const MB = 1024 * 1024

async function real() {
  const at = world()
  fs.mkdirSync(at.home, { recursive: true })
  const { db, ingest, folders } = at.at
  const isOpen = db.sqlite.prepare("SELECT 1 FROM code_commands WHERE id = ? AND state = 'running'")
  const made = new MadeUpDocker(new MadeUpClock())
  const { deps } = serverOn(made, new MadeUpRows(made), {
    ...{ start: startProcess, find: findDocker, dockerHost: process.env.DOCKER_HOST },
    ...{ emptyFolder: emptyClientFolder(at.home), clock: realClock, installationId: INSTALLATION },
    ...{ store: createSandboxStore(db, realClock.now) },
    commandIsOpen: (id) => isOpen.get(id) !== undefined,
    image: () => ({
      name: 'node:24-bookworm',
      digest: 'sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f',
    }),
    user: { uid: process.getuid!(), gid: process.getgid!() },
  })
  const box = createDockerSandbox(deps)
  const rows = createGitRows(db)
  const inBox = { sandbox: box, rows, sleep: (ms: number) => new Promise((r) => setTimeout(r, ms)) }
  const server = serve(at, { transfer: createGitTransfer(inBox) })
  const changed = { tell: () => undefined }
  const onError = (error: unknown) => void server.errors.push(error)
  const commands = createCodeCommands({
    ...{ db, ingest, folders, asks: server.asks, changed, clock: realClock, onError },
    box: { sandbox: box, stopCommand: (id) => box.stopCommand(id) },
  })
  // As the server does before it listens: what an earlier one left open is called lost now, not beside the first test.
  await commands.ready
  const git = createCodeGit({ ...inBox, changed, undo: createUndoStore(at.home, Date.now) })
  const over = async (id: string) => {
    const now = async () => (await commands.list(AGENT)).find((one) => one.id === id)!
    await expect.poll(async () => (await now()).state, { timeout: 60_000 }).toBe('ended')
    return now()
  }
  const line = async (text: string) => over((await commands.runLine(AGENT, text)).id)
  return { ...at, deps, server, commands, git, review: createReviewGit(inBox), line, over }
}

/** For the report: how long it took, on this computer. */
async function timed<T>(what: string, work: () => Promise<T>): Promise<T> {
  const start = performance.now()
  const result = await work()
  console.info(`real-docker.test.ts: ${what}: ${Math.round(performance.now() - start)} ms`)
  return result
}

/** A commit of `FILES` small files in 600 folders, made without writing them one by one. */
function manyFiles(root: string) {
  const parts = [
    'blob\nmark :1\ndata 6\nsmall\n\ncommit refs/heads/main\n',
    'committer builder <b@example.com> 1766476800 +0000\ndata 5\nMany\nfrom refs/heads/main^0\n',
  ]
  for (let n = 0; n < FILES; n += 1) parts.push(`M 100644 :1 many/${n % 600}/file-${n}.txt\n`)
  gitIn(root, ['fast-import', '--quiet'], parts.join(''))
  gitIn(root, ['reset', '-q', '--hard'])
}

describe.runIf(asked)('Code in the real Docker', { timeout: 600_000 }, () => {
  afterAll(() => {
    // Also those of a test that failed halfway.
    const mine = `label=score.installation=${INSTALLATION}`
    const left = execFileSync(findDocker()!, ['ps', '-aq', '--filter', mine])
    expect(left.toString()).toBe('')
  })

  test('the terminal: Git 2.39, the code of the end, no network, Stop', async () => {
    const { deps, commands, line, over, server } = await real()
    await cleanUp(deps)
    const version = await timed('one command', () => line('git --version'))
    expect(version).toMatchObject({
      code: 0,
      output: expect.stringMatching(/^git version 2\.39\./),
    })
    expect((await line('exit 7')).code).toBe(7)
    const names = await line('tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " "')
    expect(names.output).toBe('lo\n')
    const { id } = await commands.runLine(AGENT, 'sleep 600')
    await commands.stop(AGENT, id)
    expect(await over(id)).toMatchObject({ code: null, note: expect.any(String) })
    await commands.close()
    expect(server.errors).toEqual([])
  })

  test('Git: every act of the panel, with names that aren’t ASCII', async () => {
    const at = await real()
    const { git, folder, put, run } = at
    const text = (name: string) => fs.readFileSync(path.join(at.at.own, name), 'utf8')
    put('a.txt', 'changed\n')
    put('é/漢 字.txt', 'new\n')
    let state = await timed('the state of a small folder', () => git.state(folder))
    expect(state.changes.map((one) => one.path).sort()).toEqual(['a.txt', 'é/漢 字.txt'])
    expect(JSON.stringify(await git.diff(folder, 'a.txt', false))).toContain('changed')
    state = await git.stage(folder, seen(state, 'a.txt', 'é/漢 字.txt'))
    state = await git.unstage(folder, seen(state, 'a.txt'))
    await git.commit(folder, { ...staged(state), message: 'A new file' }, AUTHOR)
    expect(run('log', '-1', '--format=%s %an').trim()).toBe('A new file Example Person')

    state = await git.state(folder)
    const { undo } = await git.discard(folder, seen(state, 'a.txt'))
    expect(text('a.txt')).toBe('a\n')
    await git.undo(folder, undo.id)
    expect(text('a.txt')).toBe('changed\n')
    state = await git.state(folder)
    state = await git.switch(folder, { head: state.head, branch: 'feed', create: true })
    expect(run('branch', '--show-current').trim()).toBe('feed')
    expect(state.changes).toHaveLength(1)
    expect(at.server.errors).toEqual([])
  })

  test('a review: the branch, what it changed, and the files of its commit', async () => {
    const at = await real()
    const folder = at.folder as OpenFolder
    at.run('switch', '-qc', 'feed')
    const tip = at.commit('é.txt', 'one\n')
    expect(await at.review.tip(folder, 'feed')).toBe(tip)
    expect(await at.review.tip(folder, 'nothing')).toBeNull()
    const changes = await at.review.changes(folder, 'main', tip)
    expect(changes).toMatchObject([{ path: 'é.txt', diff: expect.stringContaining('+one') }])
    at.put('é.txt', 'later\n')
    expect([...(await at.review.filesAt(folder, tip, ['é.txt', 'no.txt', '../a.txt']))]).toEqual([
      ['é.txt', 'one\n'],
    ])
  })

  test('push and pull as bundles: a new branch follows the remote, and a pull moves it on', async () => {
    const at = await real()
    at.run('switch', '-qc', 'feed')
    const first = at.commit('b.txt', 'b\n')
    const push = await press(at.server, 'push', at, 'feed')
    expect(at.arrived('feed')).toBeNull()
    expect((await allow(at.server, push)).state).toBe('ok')
    expect(at.arrived('feed')).toBe(first)
    expect(at.run('config', '--get', 'branch.feed.remote').trim()).toBe('origin')
    expect(at.run('config', '--get', 'branch.feed.merge').trim()).toBe('refs/heads/feed')
    at.commit('b.txt', 'bb\n')
    expect(at.run('rev-list', '--count', '@{upstream}..HEAD').trim()).toBe('1')
    expect((await allow(at.server, await press(at.server, 'push', at, 'feed'))).state).toBe('ok')

    at.run('switch', '-q', 'main')
    expect((await allow(at.server, await press(at.server, 'push', at))).state).toBe('ok')
    const theirs = elsewhere(at, 'c.txt', 'c\n')
    const pull = await press(at.server, 'pull', at)
    expect((await allow(at.server, pull)).state).toBe('ok')
    expect(askNow(at.server, pull.id).state).toBe('used')
    expect([at.head(), fs.existsSync(path.join(at.at.own, 'c.txt'))]).toEqual([theirs, true])
    expect(at.server.errors).toEqual([])
  })

  test('a large repository: 60,000 files and a file of 300 MB, in the 2 GB of the box', async () => {
    const at = await real()
    const { git, folder, put } = at
    manyFiles(at.at.own)
    put('many/1/file-1.txt', 'changed\n')
    let state = await timed('the state of 60,000 files', () => git.state(folder))
    expect(state.changes.map((one) => one.path)).toEqual(['many/1/file-1.txt'])
    // Bytes that can't be packed any smaller.
    put('large.bin', randomBytes(300 * MB))
    state = await git.state(folder)
    state = await timed('staging 300 MB', () => git.stage(folder, seen(state, 'large.bin')))
    await timed('the commit', () =>
      git.commit(folder, { ...staged(state), message: 'Large' }, AUTHOR),
    )
    const ask = await timed('the question before the push', () => press(at.server, 'push', at))
    expect(ask.card).toMatchObject({ files: FILES + 2 })
    expect((await timed('the push', () => allow(at.server, ask))).state).toBe('ok')
    expect(at.arrived()).toBe(at.head())
    expect(at.server.errors).toEqual([])
  })

  test('more than a bundle may hold is refused in a sentence, and leaves no file', async () => {
    const at = await real()
    for (const name of ['one.bin', 'two.bin']) at.commit(name, randomBytes(300 * MB))
    await expect(press(at.server, 'push', at)).rejects.toThrow(/too large for Git in Code/)
    const onTheWay = path.join(at.at.own, '.git/score-transfer')
    expect(fs.existsSync(onTheWay) ? fs.readdirSync(onTheWay) : []).toEqual([])
    expect(at.arrived()).toBeNull()
  })
})
