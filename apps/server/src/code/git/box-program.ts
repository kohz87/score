import { IMAGE_NODE } from '../../runtimes/score/tools/file-script.ts'
import { COPY_SCRIPT } from './box-copy.ts'
import { FIRST_SCRIPT } from './box-first.ts'
import { GOAL_SCRIPT } from './box-goal.ts'
import { HOME_SCRIPT } from './box-home.ts'
import { LOST_SCRIPT } from './box-lost.ts'
import { REVIEW_SCRIPT } from './box-review.ts'
import { STATE_SCRIPT } from './box-state.ts'
import { TRANSFER_SCRIPT } from './box-transfer.ts'
import { GIT_ENV } from './git-args.ts'

// The program that works with Git inside the box (RT.U4-4). It is fixed text: what is asked reaches it on standard input only,
// and Git's arguments come from `git-args.ts`. One start does all of it: look whether everything is as the person saw it, act,
// and read the new state. Names of files are bytes, held as latin1 text, for not every name is UTF-8.

export const BOX_SCRIPT = String.raw`'use strict'
const fs = require('node:fs')
const { deflateRawSync } = require('node:zlib')
const { spawnSync } = require('node:child_process')
const { createHash, randomBytes } = require('node:crypto')
const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants

const ANSWER = 1000000
const COPY = 32000000
let ask
let body
let deadline
/** How long an id is here. */
let width = 40

class End extends Error {
  constructor(outcome, said) {
    super(outcome)
    this.outcome = outcome
    this.said = said
  }
}
const end = (outcome, said = '') => {
  throw new End(outcome, said)
}
const bytes = (name) => Buffer.from(name, 'latin1')
const nameOf = (path) => Buffer.from(path, 'utf8').toString('latin1')
const short = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16)

/** Git's end is part of the answer; only no end at all is an error here. */
function git(name, { fill = {}, input = '', env = {}, max = 256000000 } = {}) {
  const args = ask.git[name].flatMap((part) => (Object.hasOwn(fill, part) ? fill[part] : [part]))
  const left = deadline - Date.now()
  if (left <= 0) end('late')
  // SIGTERM, so that Git takes its lock away.
  const done = spawnSync('git', args, {
    ...{ input: typeof input === 'string' ? bytes(input) : input, env: { ...process.env, ...env } },
    ...{ timeout: left, killSignal: 'SIGTERM', maxBuffer: max },
  })
  const cut = done.error?.code === 'ENOBUFS'
  if (done.error && !cut) end(done.error.code === 'ETIMEDOUT' ? 'late' : 'failed', String(done.error.code))
  const text = (part) => part.toString('latin1')
  return { code: done.status, out: text(done.stdout), err: text(done.stderr), cut }
}
function failed({ err }) {
  if (/Unable to create '[^\n]*\.lock': File exists/.test(err)) end('busy')
  end('failed', err.slice(0, 2000))
}
function must(name, options) {
  const done = git(name, options)
  if (done.cut) end('too_large')
  return done.code === 0 ? done : failed(done)
}

function statOf(name) {
  try {
    const { ino, size, mode, mtimeNs, ctimeNs } = fs.lstatSync(bytes(name), { bigint: true })
    return [ino, size, mode, mtimeNs, ctimeNs].map(String)
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null
    throw error
  }
}
const same = (one, other) => JSON.stringify(one) === JSON.stringify(other)

/** Where the path begins in a line of Git's status, by its first letter. */
const FIELDS = { 1: 8, 2: 9, u: 10, '?': 1 }
function look(command = 'status', env = {}) {
  const parts = must(command, { env }).out.split('\0')
  const heads = []
  const rows = []
  for (let n = 0; n < parts.length; n += 1) {
    const line = parts[n]
    if (line.startsWith('# ')) heads.push(line)
    const fields = FIELDS[line[0]]
    if (line[1] !== ' ' || fields === undefined) continue
    const words = line.split(' ')
    const [x, y] = line[0] === '?' ? '??' : words[1]
    const row = { line, kind: line[0], x, y, words, path: words.slice(fields).join(' '), from: null }
    if (row.kind === '2') row.from = parts[(n += 1)]
    row.staged = row.kind !== '?' && row.kind !== 'u' && x !== '.'
    row.module = row.kind === '?' ? row.path.endsWith('/') : words[2][0] === 'S'
    rows.push(row)
  }
  const oid = heads.find((line) => line.startsWith('# branch.oid '))?.slice(13)
  const head = /^[0-9a-f]+$/.test(oid) ? oid : null
  width = (head ?? rows.find(({ kind }) => kind === '1' || kind === '2')?.words[6] ?? '0'.repeat(width)).length
  const branch = git('branch')
  return { heads, rows, ref: branch.code === 0 ? branch.out.trim() : null, head }
}
/** What the index and the last commit have, and what lies in the folder: one half for each. */
function entryOf({ kind, words, path, from }, ref) {
  const index = kind === '?' ? [] : kind === 'u' ? words.slice(1, 10) : [words[1][0], words[3], words[4], words[6], words[7]]
  return short([ref, kind, index, from]) + '-' + short(statOf(path))
}

/** The rows the person means, or "changed" when one isn't as they saw it. */
function asSeen(seen, part) {
  if (seen.head !== ask.head) end('changed')
  const rows = new Map(seen.rows.map((row) => [row.path, row]))
  const wanted = (entry) => (part === 'index' ? entry.split('-')[0] : entry)
  const files = new Map(ask.files.map(({ path, entry }) => [nameOf(path), entry]))
  return [...files].map(([path, entry]) => {
    const row = rows.get(path)
    if (row === undefined || wanted(entryOf(row, seen.ref)) !== wanted(entry)) end('changed')
    if (row.kind === 'u') end('conflict')
    return row
  })
}
function nothingUnfinished() {
  for (const name of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'])
    if (fs.existsSync('.git/' + name)) end('unfinished')
}
/** A copy of the index that nobody else writes. */
function ownIndex() {
  const folder = fs.mkdtempSync('/tmp/score-git-')
  try {
    fs.copyFileSync('.git/index', folder + '/index')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return { env: { GIT_INDEX_FILE: folder + '/index' }, remove: () => fs.rmSync(folder, { recursive: true, force: true }) }
}

/** As Git tells it: a NUL among the first 8,000 bytes. */
function isBinary(name) {
  let file
  try {
    if (!fs.lstatSync(bytes(name)).isFile()) return false
    file = fs.openSync(bytes(name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    const start = Buffer.alloc(8000)
    return start.subarray(0, fs.readSync(file, start)).includes(0)
  } catch {
    return false
  } finally {
    if (file !== undefined) fs.closeSync(file)
  }
}
function state() {
  const seen = look()
  const rows = []
  let size = 0
  // When not all can be shown, the staged ones first: a commit is of all of those.
  const cut = seen.rows.length > ask.most
  const order = cut ? [...seen.rows].sort((one, other) => other.staged - one.staged) : seen.rows
  for (const row of order) {
    size += row.line.length + (row.from?.length ?? 0)
    if (rows.length === ask.most || size > 3000000) break
    rows.push({ line: row.line, from: row.from, entry: entryOf(row, seen.ref), binary: isBinary(row.path) })
  }
  const settings = git('settings', { max: 1000000 }).out
  return {
    ...{ settings, there: atRemote(seen, settings), programs: programSettings() },
    ...{ heads: seen.heads, ref: seen.ref, rows, more: seen.rows.length - rows.length },
    branches: git('branches', { max: 1000000 }).out,
    // One broken commit ends the list there; those before it are shown.
    log: seen.head === null ? '' : git('log', { max: 1000000 }).out,
  }
}

function diff() {
  const row = look().rows.find(({ path }) => path === nameOf(ask.path))
  if (row === undefined || (ask.staged ? !row.staged : row.y === '.')) end('none')
  if (row.module) return { kind: 'submodule', from: row.from }
  const own = row.kind === '?' ? ownIndex() : { env: {}, remove() {} }
  try {
    const from = row.from === null ? null : bytes(row.from).toString('utf8')
    const paths = [ask.path, ...(from !== null && nameOf(from) === row.from ? [from] : [])]
    if (row.kind === '?') must('announce', { fill: { '{paths}': paths }, env: own.env })
    const command = ask.staged ? 'diffStaged' : 'diff'
    const done = git(command, { fill: { '{paths}': paths }, env: own.env, max: ask.most })
    if (done.cut) return { kind: 'too_large', from: row.from }
    if (done.code !== 0) failed(done)
    if (/^Binary files .* differ$/m.test(done.out)) return { kind: 'binary', from: row.from }
    return { kind: 'text', text: done.out, from: row.from }
  } finally {
    own.remove()
  }
}

const list = (names) => names.map((name) => name + '\0').join('')
/** A line for "update-index --index-info"; no entry: the name leaves the index. */
const place = (path, entry) => (entry ? entry.join(' ') + ' 0' : '0 ' + '0'.repeat(width)) + '\t' + path

function stage() {
  const rows = asSeen(look(), 'all')
  if (rows.some((row) => row.kind === '?' && row.module)) end('submodule')
  // A new name of a file that isn't staged yet: the old one goes with it.
  must('stage', { input: list(rows.flatMap((row) => (row.y === 'R' ? [row.path, row.from] : [row.path]))) })
}
/** What the last commit and the index have for each name of a row. */
function namesOf({ kind, words, x, y, path, from }) {
  if (kind === '?') return [{ path, head: null, index: null }]
  const entry = (mode, id) => (/^0+$/.test(mode) ? null : [mode, id])
  const [head, index] = [entry(words[3], words[6]), entry(words[4], words[7])]
  // Announced with "add -N": the index has the name and nothing else.
  if (kind === '1') return [{ path, head, index, announced: y === 'A' }]
  return [{ path, head: null, index }, ...(x === 'R' ? [{ path: from, head, index: null }] : [])]
}
function unstage() {
  const names = asSeen(look(), 'all').flatMap((row) => (row.staged ? namesOf(row) : []))
  if (names.length === 0) return
  must('index', { input: list(names.map(({ path, head }) => place(path, head))) })
  git('refresh')
}

function commit() {
  nothingUnfinished()
  const own = ownIndex()
  try {
    const seen = look('statusTracked', own.env)
    if (seen.rows.some((row) => row.kind === 'u')) end('conflict')
    const rows = asSeen(seen, 'index')
    if (rows.some((row) => !row.staged)) end('changed')
    const others = seen.rows.filter((row) => row.staged && !rows.includes(row))
    // They can't be in anybody's list, however often it is read again.
    const unseen = ({ path }) => nameOf(bytes(path).toString('utf8')) !== path
    if (others.some(unseen)) end('unseen')
    if (others.length > 0) end(rows.length + others.length > ask.most ? 'too_many' : 'changed')
    const tree = must('tree', { env: own.env }).out.trim()
    const made = git(seen.head === null ? 'firstCommit' : 'commit', {
      ...{ fill: { '{tree}': tree, '{head}': seen.head }, input: body },
    })
    if (/ident name|disallowed characters/.test(made.err)) end('author')
    if (made.code !== 0) failed(made)
    const id = made.out.trim()
    const old = seen.head ?? '0'.repeat(id.length)
    const moved = git('move', { fill: { '{ref}': seen.ref ?? 'HEAD', '{id}': id, '{old}': old } })
    if (/but expected|reference already exists|unable to resolve reference/.test(moved.err)) end('changed')
    if (moved.code !== 0) failed(moved)
    return { id }
  } finally {
    own.remove()
  }
}

function change() {
  const now = git('head')
  if ((now.code === 0 ? now.out.trim() : null) !== ask.head) end('changed')
  nothingUnfinished()
  const done = git(ask.create ? 'create' : 'switch', { fill: { '{branch}': ask.branch } })
  if (done.code === 0) return
  if (/invalid reference/.test(done.err)) end('no_branch')
  if (/already exists/.test(done.err)) end('branch_exists')
  if (/would be (?:overwritten|removed)|would lose untracked/.test(done.err)) end('in_the_way')
  if (/already (?:checked out|used by worktree)/.test(done.err)) end('elsewhere')
  failed(done)
}

/** What lies there: a file, a link, or null. Another thing, such as a folder, is "other". */
function workOf(name) {
  let info
  try {
    info = fs.lstatSync(bytes(name))
    if (info.isSymbolicLink())
      return { link: true, mode: 0, data: fs.readlinkSync(bytes(name), 'buffer').toString('base64') }
    if (!info.isFile()) return 'other'
    if (info.size > COPY) end('too_large')
    const file = fs.openSync(bytes(name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    try {
      return { link: false, mode: info.mode & 0o777, data: fs.readFileSync(file).toString('base64') }
    } finally {
      fs.closeSync(file)
    }
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null
    throw error
  }
}
function blobs(ids) {
  const found = new Map()
  if (ids.length === 0) return found
  const { out } = must('blobs', { input: ids.join('\n') + '\n' })
  for (let at = 0; at < out.length; ) {
    const line = out.indexOf('\n', at)
    const [id, type, size] = out.slice(at, line).split(' ')
    if (type !== 'blob') end('failed', 'an object is missing')
    found.set(id, bytes(out.slice(line + 1, line + 1 + Number(size))).toString('base64'))
    at = line + 1 + Number(size) + 1
  }
  return found
}
/** All that "discard" would take away. Nothing is touched yet. */
function copy() {
  const rows = asSeen(look(), 'all')
  if (rows.some((row) => row.module)) end('submodule')
  if (rows.some((row) => row.y === 'R')) end('announced')
  const items = rows.flatMap(namesOf)
  let size = 0
  for (const item of items) {
    item.work = workOf(item.path)
    if (item.work === 'other') item.work = null
    size += item.work?.data.length ?? 0
    if (size > COPY) end('too_large')
  }
  const staged = items.filter(({ head, index }) => index !== null && head?.[1] !== index[1])
  const texts = blobs([...new Set(staged.map(({ index }) => index[1]))])
  for (const item of staged) item.text = texts.get(item.index[1])
  return { copy: JSON.stringify(items), names: items.map(({ path }) => path) }
}
function discard() {
  const items = JSON.parse(body.toString('utf8'))
  asSeen(look(), 'all')
  const untouched = ({ path, work }) => {
    const now = workOf(path)
    return same(now === 'other' ? null : now, work)
  }
  const staged = items.filter(({ head, index, announced }) => announced || !same(head, index))
  if (staged.length > 0) must('index', { input: list(staged.map(({ path, head }) => place(path, head))) })
  // What an agent wrote since the look above stays, and the new state shows it.
  for (const item of items) if (item.work !== null && untouched(item)) fs.unlinkSync(bytes(item.path))
  const kept = items.filter(({ head }) => head !== null)
  if (kept.length > 0) git('restore', { input: list(kept.map(({ path }) => path)) })
  git('refresh')
}

function put(path, { link, mode, data }, before) {
  const text = Buffer.from(data, 'base64')
  const temporary = '.git/score-' + randomBytes(16).toString('hex')
  const folder = path.split('/').slice(0, -1).join('/')
  try {
    if (folder !== '') fs.mkdirSync(bytes(folder), { recursive: true })
    if (link) fs.symlinkSync(text, temporary)
    else {
      fs.writeFileSync(temporary, text, { flag: 'wx', mode: 0o600 })
      fs.chmodSync(temporary, mode)
    }
    if (!same(statOf(path), before)) end('changed')
    // Unlike a rename, a second name never replaces a file that appeared in the meantime.
    if (before === null) fs.linkSync(temporary, bytes(path))
    else fs.renameSync(temporary, bytes(path))
  } catch (error) {
    if (['EEXIST', 'ENOTDIR', 'EISDIR'].includes(error.code)) end('changed')
    throw error
  } finally {
    fs.rmSync(temporary, { force: true })
  }
}
function undo() {
  const items = JSON.parse(body.toString('utf8'))
  const before = items.map(({ path }) => statOf(path))
  const rows = new Map(look().rows.map((row) => [row.path, row]))
  const index = new Map()
  for (const line of must('entries').out.split('\0')) {
    const [entry, ...path] = line.split('\t')
    const [mode, id, stage] = entry.split(' ')
    if (line !== '') index.set(path.join('\t'), stage === '0' ? [mode, id] : [])
  }
  const missing = []
  items.forEach((item, n) => {
    const { path, head, work } = item
    const entry = index.get(path) ?? null
    if (!same(entry, head) && !same(entry, item.index)) end('changed')
    const now = workOf(path)
    if (same(now, work)) return
    const clean = head !== null && same(entry, head) && (rows.get(path)?.y ?? '.') === '.'
    if (now !== null && !clean) end('changed')
    missing.push({ path, work, before: before[n] })
  })
  // The folder first and the index last: whatever ends this, it can be asked for again.
  for (const { path, work, before } of missing) {
    if (work !== null) put(path, work, before)
    else if (same(statOf(path), before)) fs.unlinkSync(bytes(path))
    else end('changed')
  }
  const texts = items.filter(({ text }) => text !== undefined)
  if (texts.length > 0) {
    const folder = fs.mkdtempSync('/tmp/score-git-')
    try {
      texts.forEach(({ text }, n) => fs.writeFileSync(folder + '/' + n, Buffer.from(text, 'base64')))
      must('store', { input: texts.map((_, n) => folder + '/' + n + '\n').join('') })
    } finally {
      fs.rmSync(folder, { recursive: true, force: true })
    }
  }
  const staged = items.filter((item) => !same(index.get(item.path) ?? null, item.index))
  if (staged.length > 0) must('index', { input: list(staged.map((item) => place(item.path, item.index))) })
  git('refresh')
}

${STATE_SCRIPT}
${TRANSFER_SCRIPT}
${REVIEW_SCRIPT}
${COPY_SCRIPT}
${GOAL_SCRIPT}
${LOST_SCRIPT}
${HOME_SCRIPT}
${FIRST_SCRIPT}
/** Answered without the state. */
const READS = { state: () => ({ state: state() }), diff: () => ({ diff: diff() }), copy, executable, ...TRANSFERS, programs: () => ({ programs: programSettings() }), ...REVIEWS, ...COPIES, ...GOALS, ...LOSSES, ...HOMES, ...FIRSTS }
const ACTS = { stage, unstage, commit, switch: change, discard, undo }
function answer() {
  try {
    if (Object.hasOwn(READS, ask.act)) return { outcome: 'done', ...READS[ask.act]() }
    const done = { outcome: 'done', ...ACTS[ask.act]() }
    try {
      return { ...done, state: state() }
    } catch {
      return done
    }
  } catch (error) {
    if (error instanceof End) return { outcome: error.outcome, said: error.said }
    return { outcome: 'failed', said: String(error.code ?? error.message) }
  }
}

const input = []
process.stdin.on('data', (part) => input.push(part))
process.stdin.on('end', () => {
  const all = Buffer.concat(input)
  const line = all.indexOf(10)
  ask = JSON.parse(all.toString('utf8', 0, line))
  body = all.subarray(line + 1)
  // Half a request must never be acted on.
  if (body.length !== ask.length) process.exit(1)
  deadline = Date.now() + ask.ms
  let said = deflateRawSync(JSON.stringify(answer()))
  if (said.length > ANSWER) said = deflateRawSync(JSON.stringify({ outcome: 'too_large' }))
  process.stdout.write(Buffer.concat([Buffer.from(ask.mark + '\n'), said]))
})
`

/** `env -i`: nothing of the image's own environment, and so the same in the tests. */
export const BOX_PROGRAM: readonly [string, ...string[]] = [
  '/usr/bin/env',
  '-i',
  ...Object.entries(GIT_ENV).map(([name, value]) => `${name}=${value}`),
  ...[IMAGE_NODE, '--input-type=commonjs', '-e', BOX_SCRIPT],
]
