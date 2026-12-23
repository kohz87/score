import { answerWord, encodeRequest, WORKSPACE } from './file-request.ts'
import type { FileRequest } from './file-request-types.ts'

// The program that opens the workspace's files, inside the sandbox. It is fixed text: a request reaches it on standard input
// only. Node has no `openat`, so each step goes through `/proc/self/fd/<folder>/<name>`: the folder is the one already open,
// whatever its path leads to by now, and O_NOFOLLOW holds for the name.

export const FILE_SCRIPT = String.raw`'use strict'
const fs = require('node:fs')
const { createHash, randomBytes } = require('node:crypto')
const vm = require('node:vm')
const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_DIRECTORY } = fs.constants

const MARK = Buffer.from('[redacted]')
const HITS = 200
const HITS_BYTES = 500000
const LINE = 2000
const PATTERN_MS = 5000
const WALK_MS = 20000
const SKIPPED = ['.git', 'node_modules']
// The names of workspace/policy.ts; a test holds the two lists together.
const BLOCKED = [/^\.env/i, /\.(?:pem|key|p12|pfx)$/i, /^id_(?:rsa|ed25519|ecdsa|dsa)/i, /^auth\.json$/i, /^\.netrc$/i]
const TEMPORARY = /^\.score-[0-9a-f]{32}\.tmp$/
const STALE_MS = 600000

class Refusal extends Error {
  constructor(code) {
    super(code)
    this.refusal = code
  }
}
const refuse = (code) => {
  throw new Refusal(code)
}
const at = (folder, name) => '/proc/self/fd/' + folder + '/' + name
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

function codeOf(error) {
  if (error.refusal) return error.refusal
  if (error.code === 'ENOENT') return 'not_found'
  if (error.code === 'ELOOP') return 'link'
  if (['ENOTDIR', 'EISDIR', 'ENXIO', 'ENODEV'].includes(error.code)) return 'not_a_file'
  if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) return 'denied'
  return 'failed'
}

function openFolder(folder, name) {
  try {
    return fs.openSync(at(folder, name), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK)
  } catch (error) {
    // The system calls a link that should be a folder "not a folder".
    if (error.code === 'ENOTDIR' && fs.lstatSync(at(folder, name)).isSymbolicLink()) refuse('link')
    throw error
  }
}

/** Opens each folder of the path from the one before. The first one is the workspace. */
function openFolders(root, names, make) {
  let folder = fs.openSync(root, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
  for (const name of names) {
    let next
    try {
      next = openFolder(folder, name)
    } catch (error) {
      if (error.code !== 'ENOENT' || !make) throw error
      make(folder, name)
      next = openFolder(folder, name)
    }
    fs.closeSync(folder)
    folder = next
  }
  return folder
}

/** An ordinary file with one name, or a refusal. */
function openFile(folder, name) {
  const file = fs.openSync(at(folder, name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  try {
    const stat = fs.fstatSync(file)
    if (!stat.isFile()) refuse('not_a_file')
    if (stat.nlink > 1) refuse('link')
    return { file, mode: stat.mode & 0o777 }
  } catch (error) {
    fs.closeSync(file)
    throw error
  }
}

function readAll(file, max) {
  const size = fs.fstatSync(file).size
  if (size > max) refuse('too_big')
  // One byte more than it had: a file that grows meanwhile is seen.
  let bytes = Buffer.alloc(size + 1)
  let length = 0
  for (;;) {
    const read = fs.readSync(file, bytes, length, bytes.length - length, null)
    if (read === 0) return bytes.subarray(0, length)
    length += read
    if (length > max) refuse('too_big')
    if (length === bytes.length) bytes = Buffer.concat([bytes, Buffer.alloc(65536)])
  }
}

function readFile(folder, name, max) {
  const { file, mode } = openFile(folder, name)
  try {
    return { bytes: readAll(file, max), mode }
  } finally {
    fs.closeSync(file)
  }
}

const isBinary = (bytes) => bytes.subarray(0, 8192).includes(0)

function read(request, names) {
  const name = names.pop()
  if (name === undefined) refuse('not_a_file')
  const { bytes, mode } = readFile(openFolders(request.root, names), name, request.max)
  if (isBinary(bytes)) refuse('binary')
  let line = 1
  let position = 0
  const nextLine = () => {
    const end = bytes.indexOf(10, position)
    position = end < 0 ? bytes.length : end + 1
    line += 1
  }
  while (line < request.offset && position < bytes.length) nextLine()
  const from = position
  const firstLine = line
  while (line - firstLine < request.limit && position < bytes.length) nextLine()
  const content = bytes.subarray(from, position)
  const head = { ok: true, op: 'read', firstLine, lastLine: line - 1, bytes: bytes.length }
  return [{ ...head, hash: sha(bytes), mode, length: content.length }, content]
}

function stat(request, names) {
  const name = names.pop()
  if (name === undefined) refuse('not_a_file')
  try {
    const { bytes } = readFile(openFolders(request.root, names), name, request.max)
    return [{ ok: true, op: 'stat', file: { bytes: bytes.length, hash: sha(bytes) } }]
  } catch (error) {
    if (error.code === 'ENOENT') return [{ ok: true, op: 'stat', file: null }]
    throw error
  }
}

/** Which lines of a text belong to a private key: found on their own they have no shape. */
function keyLines(text, lines) {
  if (!text.includes('PRIVATE KEY')) return () => false
  const hidden = new Set()
  let open = false
  lines.forEach((line, index) => {
    if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(line)) open = true
    if (open && /[A-Za-z0-9+/=]{16,}/.test(line)) hidden.add(index)
    if (!/-----END [A-Z0-9 ]*PRIVATE KEY/.test(line)) return
    // An end without a beginning: the lines of key text right before it. Only the last of them is short.
    for (let i = index - 1; !open && i >= 0; i--) {
      const run = /^[^A-Za-z0-9+/=]*([A-Za-z0-9+/=]+)[^A-Za-z0-9+/=]*$/.exec(lines[i])
      if (run === null || (run[1].length < 16 && i < index - 1)) break
      hidden.add(i)
    }
    open = false
  })
  return (index) => hidden.has(index)
}

function search(request, names) {
  const hits = []
  let more = false
  let size = 0
  let patternMs = PATTERN_MS
  const until = Date.now() + WALK_MS
  const over = () => more || (more = Date.now() > until || patternMs <= 0)
  // The pattern is a value in there, never a piece of the code.
  const context = vm.createContext({ pattern: request.pattern, lines: '[]', most: HITS + 1 })
  vm.runInContext('let expression = null; try { expression = new RegExp(pattern) } catch {}', context)
  const find = new vm.Script(
    '(() => { const found = []; const all = JSON.parse(lines); for (let i = 0; i < all.length && found.length < most; i++)' +
      ' if (all[i].includes(pattern) || (expression !== null && expression.test(all[i]))) found.push(i);' +
      ' return JSON.stringify(found) })()',
  )

  const inFile = (bytes, path) => {
    if (isBinary(bytes)) return
    const text = bytes.toString('utf8')
    const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
    if (lines.at(-1) === '') lines.pop()
    context.lines = JSON.stringify(lines)
    const started = Date.now()
    let found = []
    try {
      found = JSON.parse(find.runInContext(context, { timeout: Math.max(1, patternMs) }))
    } catch (error) {
      if (error.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error
      patternMs = 0
      more = true
    }
    patternMs -= Date.now() - started
    const hidden = keyLines(text, lines)
    for (const index of found) {
      const line = lines[index]
      // A long line is left out whole: half of it could be half a key.
      const shown = hidden(index) ? '[redacted]' : line.length > LINE ? '[a line of ' + line.length + ' characters]' : line
      const hit = { path, line: index + 1, text: shown }
      size += Buffer.byteLength(JSON.stringify(hit)) + 1
      if (hits.length === HITS || size > HITS_BYTES) {
        more = true
        return
      }
      hits.push(hit)
    }
  }

  const inFolder = (folder, path) => {
    const entries = fs.readdirSync(at(folder, ''), { withFileTypes: true })
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (over()) return
      const { name } = entry
      if (SKIPPED.includes(name) || BLOCKED.some((blocked) => blocked.test(name))) continue
      const inside = path === '' ? name : path + '/' + name
      let next
      try {
        if (entry.isDirectory()) next = openFolder(folder, name)
        else if (entry.isFile()) {
          inFile(readFile(folder, name, request.max).bytes, inside)
          continue
        } else continue
      } catch (error) {
        // One file that can't be read, or has just gone, doesn't end the search.
        if (codeOf(error) === 'failed') throw error
        continue
      }
      try {
        inFolder(next, inside)
      } finally {
        fs.closeSync(next)
      }
    }
  }

  const path = names.join('/')
  const name = names.pop()
  const parent = openFolders(request.root, names)
  if (name === undefined) inFolder(parent, '')
  else {
    let folder = null
    try {
      folder = openFolder(parent, name)
    } catch (error) {
      if (error.code !== 'ENOTDIR') throw error
    }
    if (folder === null) inFile(readFile(parent, name, request.max).bytes, path)
    else inFolder(folder, path)
  }
  return [{ ok: true, op: 'search', hits, more }]
}

const marks = (bytes) => {
  let found = 0
  for (let i = bytes.indexOf(MARK); i >= 0; i = bytes.indexOf(MARK, i + MARK.length)) found += 1
  return found
}

/** The file as it is now, when it is the one that was read before; null when it isn't there and shouldn't be. */
function expected(folder, name, request) {
  let now = null
  try {
    now = readFile(folder, name, request.max)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if ((now === null ? null : sha(now.bytes)) !== request.expect) refuse('changed')
  return now
}

/** A write that was killed leaves its file behind. Only a name of this program's own, and only an old one, is removed. */
function removeStale(folder) {
  for (const name of fs.readdirSync(at(folder, '')))
    if (TEMPORARY.test(name)) {
      try {
        const left = fs.lstatSync(at(folder, name))
        if (left.isFile() && Date.now() - left.mtimeMs > STALE_MS) fs.unlinkSync(at(folder, name))
      } catch {}
    }
}

function write(request, names, text) {
  const name = names.pop()
  if (name === undefined) refuse('not_a_file')
  if (text.length > request.max) refuse('too_big')
  const folder = openFolders(request.root, names, (parent, missing) => {
    // Nothing is made for a write that will be refused.
    if (request.expect !== null) refuse('changed')
    if (marks(text) > 0) refuse('redacted')
    try {
      fs.mkdirSync(at(parent, missing))
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  })
  removeStale(folder)
  const before = expected(folder, name, request)
  if (marks(text) > (before === null ? 0 : marks(before.bytes))) refuse('redacted')
  if (before !== null) {
    // A rename asks only for rights on the folder.
    const { file } = openFile(folder, name)
    try {
      fs.accessSync('/proc/self/fd/' + file, fs.constants.W_OK)
    } finally {
      fs.closeSync(file)
    }
  }
  const temporary = '.score-' + randomBytes(16).toString('hex') + '.tmp'
  const file = fs.openSync(at(folder, temporary), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o666)
  try {
    try {
      fs.writeFileSync(file, text)
      if (before !== null) fs.fchmodSync(file, before.mode)
      fs.fsyncSync(file)
    } finally {
      fs.closeSync(file)
    }
    expected(folder, name, request)
    if (before !== null) fs.renameSync(at(folder, temporary), at(folder, name))
    else placeNew(folder, temporary, name)
  } finally {
    try {
      fs.unlinkSync(at(folder, temporary))
    } catch {}
  }
  try {
    fs.fsyncSync(folder)
  } catch {}
  return [{ ok: true, op: 'write', bytes: text.length, hash: sha(text) }]
}

/** Unlike a rename, a second name never replaces a file that appeared in the meantime. */
function placeNew(folder, temporary, name) {
  try {
    fs.linkSync(at(folder, temporary), at(folder, name))
  } catch (error) {
    if (error.code === 'EEXIST') refuse('changed')
    // Some file systems have no second names.
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK'].includes(error.code)) throw error
    fs.renameSync(at(folder, temporary), at(folder, name))
  }
}

const OPERATIONS = { read, search, stat, write }

const input = []
process.stdin.on('data', (part) => input.push(part))
process.stdin.on('end', () => {
  const all = Buffer.concat(input)
  const end = all.indexOf(10)
  const request = JSON.parse(all.toString('utf8', 0, end))
  const text = all.subarray(end + 1)
  let answer
  try {
    // Half a request must never become half a file.
    if (text.length !== request.length) throw new Error('The request is not whole')
    const names = request.path.split('/').filter((name) => name !== '' && name !== '.')
    if (names.includes('..')) refuse('not_found')
    answer = OPERATIONS[request.op](request, names, text)
  } catch (error) {
    answer = [{ ok: false, code: codeOf(error) }]
  }
  const head = Buffer.from(request.word + ' ' + JSON.stringify(answer[0]) + '\n')
  process.stdout.write(Buffer.concat([head, answer[1] ?? Buffer.alloc(0)]))
})
`

/** The image's own Node, by its full path: a bare name could be a file of the workspace. */
export const IMAGE_NODE = '/usr/local/bin/node'

/** Node's arguments. The module kind is named, so that nothing in the workspace can choose it. */
export const FILE_PROGRAM_ARGS: readonly string[] = ['--input-type=commonjs', '-e', FILE_SCRIPT]

/** What a sandbox starts for a file request, and what it hands in. Its output goes back as it is. */
export function fileProgram(
  request: FileRequest,
  requestId: string,
): { program: readonly string[]; stdin: Buffer } {
  return {
    program: [IMAGE_NODE, ...FILE_PROGRAM_ARGS],
    stdin: encodeRequest(request, answerWord(requestId), WORKSPACE),
  }
}
