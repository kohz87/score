// The part of the box's program for the first version of a folder (decision 258). The server looked at every file and put the bytes of
// each that is saved into "texts": Git gets exactly those. No filter, hook or template of anybody has a part in it.

export const FIRST_SCRIPT = String.raw`
const LIST = '.gitignore'
const INDEX = '.git/index'
const LOCK = INDEX + '.lock'
/** Every name in this index with its entry. */
function entriesIn(env) {
  const found = new Map()
  for (const line of must('entries', { env }).out.split('\0').filter(Boolean)) {
    const [entry, ...path] = line.split('\t')
    const [mode, id] = entry.split(' ')
    found.set(path.join('\t'), [mode, id])
  }
  return found
}
/** Nothing has a name here yet, and whatever is staged is in the list as it is now. */
function assertEmpty(rows) {
  if (git('head').code === 0 || must('branches').out.trim() !== '') end('changed')
  const wanted = new Map(rows.map((row) => [row.path, row]))
  for (const [path, [mode, id]] of entriesIn({})) {
    const own = wanted.get(path)
    // Of the list an older one that it still begins with: only lines were added, by a run that was killed, or are now.
    const isOlder = () => path === LIST && fs.readFileSync(own.text).indexOf(Buffer.from(blobs([id]).get(id), 'base64')) === 0
    if (own?.entry[0] !== mode || (own.entry[1] !== id && !isOlder())) end('staged')
  }
}

/** The whole of it, in the folder "at" that is there for it alone: a new repository, or the index and the commit for the one here. */
function first() {
  const { files, message } = JSON.parse(body.toString('utf8'))
  if (ask.isNew) must('init', { fill: { '{format}': 'sha1', '{branch}': 'main' } })
  const texts = files.map(([, , n]) => ask.at + '/texts/' + n)
  const ids = texts.length === 0 ? [] : must('store', { input: texts.join('\n') + '\n' }).out.trim().split('\n')
  const rows = files.map(([path, mode], n) => ({ path: nameOf(path), entry: [mode, ids[n]], text: texts[n] }))
  const before = ask.isNew ? null : statOf(INDEX)
  if (!ask.isNew) assertEmpty(rows)
  const env = { GIT_INDEX_FILE: ask.isNew ? INDEX : ask.at + '/index' }
  if (before !== null) fs.copyFileSync(INDEX, env.GIT_INDEX_FILE)
  if (rows.length > 0) must('index', { env, input: list(rows.map(({ path, entry }) => place(path, entry))) })
  // Git leaves a name out without a word when it doesn't like it.
  const now = entriesIn(env)
  if (now.size !== rows.length || rows.some(({ path, entry }) => !same(now.get(path), entry))) end('failed', 'the names differ')
  const made = git('firstCommit', { fill: { '{tree}': must('tree', { env }).out.trim() }, input: message })
  if (/ident name|disallowed characters/.test(made.err)) end('author')
  if (made.code !== 0) failed(made)
  const id = made.out.trim()
  if (ask.isNew) putName(id)
  return { id, before }
}
/** The branch gets its first commit, if it has none. */
function putName(id) {
  const moved = git('move', { fill: { '{ref}': must('branch').out.trim(), '{id}': id, '{old}': '0'.repeat(id.length) } })
  if (/but expected|reference already exists/.test(moved.err)) end('changed')
  if (moved.code !== 0) failed(moved)
}
/** The finished index in the place of the one that was looked at, under Git's own lock. */
function putIndex(before) {
  try {
    fs.linkSync(ask.at + '/index', LOCK)
  } catch (error) {
    if (error.code === 'EEXIST') end('busy')
    throw error
  }
  if (!same(statOf(INDEX), before)) {
    fs.unlinkSync(LOCK)
    end('changed')
  }
  fs.renameSync(LOCK, INDEX)
}
/** What Git would take after all, by its own word. All of it, when Git doesn't say. */
function notIgnored(out) {
  if (out.length === 0) return []
  const done = git('ignored', { input: list(out.map((name) => './' + name)) })
  const kept = new Set(done.code > 1 ? [] : done.out.split('\0').map((name) => name.slice(2)))
  return out.filter((name) => !kept.has(name))
}
/** In the person's folder. A new repository stands there by now; one that was there gets its index and its commit. */
function firstSet() {
  const { id, before, out } = JSON.parse(body.toString('utf8'))
  if (!ask.isNew) {
    if (statOf(ask.at + '/index') !== null) putIndex(before)
    putName(id)
  }
  // Whatever happened in the meantime: it is set up only when this very commit stands here.
  const found = git('beyond', { input: id + '\n^HEAD\n' })
  if (found.code !== 0 || found.out.trim() !== '') end('changed')
  // It compares by the folder's filters, so only where nobody can have set one.
  if (ask.isNew) git('refresh')
  return { left: notIgnored(out.map(nameOf)) }
}
const FIRSTS = { first, firstSet }
`
