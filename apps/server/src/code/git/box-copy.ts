// The part of the box's program for a copy of a project (decision 239): it makes the copy's repository and begins a job in it, and it
// says what in it isn't merged. The project's own folder is only read here.

/** The note in `.git` while a job changes the files. */
export const SWITCHING = 'score-switching'

export const COPY_SCRIPT = String.raw`
const NOTE = '.git/${SWITCHING}'
/** A new repository, with nothing of the project's settings, checks or files; only where its remotes are. */
function begin() {
  if (fs.existsSync('.git')) end('changed')
  must('init', { fill: { '{format}': ask.format, '{branch}': ask.main } })
  for (const [name, value] of ask.settings) must('follow', { fill: { '{name}': name, '{value}': value } })
  return {}
}
/** Git can be told to overlook what changes in a file; it would then write over it without a word. One that isn't there may stay so. */
function overlookNothing() {
  const signs = must('overlooked').out.split('\0').filter(Boolean).map((line) => [line[0], line.slice(2)])
  const again = (act, names) => names.length > 0 && must(act, { input: list(names) })
  again('lookAgain', signs.filter(([sign]) => sign !== sign.toUpperCase()).map(([, name]) => name))
  again('lookAgainToo', signs.filter(([sign, name]) => sign.toUpperCase() === 'S' && statOf(name) !== null).map(([, name]) => name))
}
const isWithin = (old, id) => git('within', { fill: { '{old}': old, '{id}': id } }).code === 0

const HEADS = 'refs/heads/'
function moveMain(main, from, to) {
  if (from !== to) must('move', { fill: { '{ref}': main, '{id}': to, '{old}': from ?? '0'.repeat(to.length) } })
}

/**
 * The newest main branch comes in, and a new branch begins there. The files change last, or, on the main branch, first. Before
 * they do, a note says how to take it back: Git can be stopped after half of them.
 */
function job() {
  try {
    const main = HEADS + ask.main
    overlookNothing()
    const seen = ask.aside === undefined ? look() : setAside(ask.aside)
    nothingUnfinished()
    if (seen.rows.length > 0) end('unsaved')
    if (ask.packed)
      must('unpack', {
        fill: { '{file}': TRANSFER + '/' + ask.name, '{source}': main },
        env: { GIT_ALLOW_PROTOCOL: 'file' },
      })
    if (present([ask.id]).length === 0) end('changed')
    const old = idOf(main)
    // What Score itself put there last may have been written anew in the project since; it is still in the old branches.
    if (old !== null && old !== ask.known && !isWithin(old, ask.id)) {
      if (ask.aside === undefined) end('own_commits')
      must('track', { fill: { '{ref}': nameOf(HEADS + ask.aside + '-' + ask.main), '{id}': old } })
      seen.kept.push(ask.aside + '-' + ask.main)
    }
    if (idOf(HEADS + ask.branch) !== null) end('branch_exists')
    if (seen.head !== null) {
      const added = must('added', { fill: { '{old}': seen.head, '{id}': ask.id } }).out.split('\0').filter(Boolean)
      // None of these is there now, so each that is there afterwards is Git's.
      const fresh = added.filter((name) => statOf(name) === null)
      fs.writeFileSync(NOTE + '.new', JSON.stringify({ main, branch: ask.branch, id: ask.id, old, fresh }))
      fs.renameSync(NOTE + '.new', NOTE)
    }
    const isOnMain = seen.ref === nameOf(main)
    if (!isOnMain) moveMain(main, old, ask.id)
    const done = git('start', { fill: { '{branch}': ask.branch, '{id}': ask.id } })
    if (/would be (?:overwritten|removed)|would lose untracked/.test(done.err)) end('in_the_way')
    if (done.code !== 0) failed(done)
    if (isOnMain) moveMain(main, old, ask.id)
    fs.rmSync(NOTE, { force: true })
    if (ask.aside !== undefined) fs.writeFileSync(OLD_ONES, JSON.stringify(allWorktrees()))
    return { kept: seen.kept }
  } finally {
    noTransfer()
  }
}
/** Longer than any start of the box: whoever made a lock before that is gone. */
const STALE = 180000
/** After a job that didn't come to its end: it is finished when the new branch is there, and else taken back to the last file. */
function putBack() {
  if (!fs.existsSync(NOTE)) return { moved: false }
  const { main, branch, id, old, fresh } = JSON.parse(fs.readFileSync(NOTE, 'utf8'))
  const now = git('branch')
  const moved = now.code === 0 && now.out.trim() === nameOf(HEADS + branch)
  if (moved) moveMain(main, idOf(main), id)
  else {
    const lock = '.git/index.lock'
    if (fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs > STALE) fs.unlinkSync(lock)
    for (const name of fresh) dropFile(name)
    must('reset')
    if (old !== null && idOf(main) === id) moveMain(main, id, old)
  }
  fs.rmSync(NOTE, { force: true })
  return { moved }
}
/** With the folders that are empty then. */
function dropFile(name) {
  try {
    fs.unlinkSync(bytes(name))
    for (let at = name.lastIndexOf('/'); at > 0; at = name.lastIndexOf('/', at - 1)) fs.rmdirSync(bytes(name.slice(0, at)))
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EISDIR', 'EPERM', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
  }
}

/** Of the folders that belong to this repository beside its own. Where they lie the box doesn't see, nor what is open in them. */
function worktrees() {
  try {
    return fs.readdirSync('.git/worktrees').length
  } catch (error) {
    if (error.code === 'ENOENT') return 0
    throw error
  }
}
/** The newest commit of everything that has a name here, a stash too. */
function tipsHere(head) {
  const ids = new Set(must('named').out.split('\n').filter(Boolean))
  if (head !== null) ids.add(head)
  return present([...ids])
}
/** How many files aren't committed. */
function work() {
  const { rows } = look()
  const isOne = broughtOnes(null)
  const open = rows.filter((row) => row.kind !== '?' || isOne === null || !isOne(row.path, '').name)
  return { files: open.length }
}
/** Those of these commits that the main branch of the project doesn't have. */
function unmerged() {
  const id = idOf('refs/heads/' + ask.main)
  if (id === null) end('no_branch')
  const here = present(ask.ids)
  // One question for all of them: a Git for each made a person who removes a copy with many names wait for seconds.
  const done = git('beyond', { input: [...here, '^' + id].join('\n') + '\n' })
  // What can't be told counts as work.
  if (done.code !== 0 || done.cut) return { tips: ask.ids }
  const merged = new Set(here)
  for (const one of done.out.split('\n')) merged.delete(one)
  return { tips: ask.ids.filter((one) => !merged.has(one)) }
}

const TRACKED_MAX = 20000
const links = new Map()
/** Whether a folder above this name is a link now. */
function isBehindLink(name) {
  const folder = name.slice(0, Math.max(0, name.lastIndexOf('/')))
  if (folder === '') return false
  if (!links.has(folder)) {
    let isLink = false
    try {
      isLink = fs.lstatSync(bytes(folder)).isSymbolicLink()
    } catch {
      // Not there any more, so no link.
    }
    links.set(folder, isLink || isBehindLink(folder))
  }
  return links.get(folder)
}
/** What a person should know of the main branch before it is copied. */
function about() {
  const id = idOf(HEADS + ask.main)
  if (id === null) end('no_branch')
  let behind = 0
  for (const remote of ask.remotes) {
    const there = idOf('refs/remotes/' + remote + '/' + ask.main)
    if (there === null) continue
    behind = Math.max(behind, Number(must('count', { fill: { '{range}': id + '...' + there } }).out.trim().split('\t')[1]))
  }
  // Every name there ever was: what is ignored now can have been committed once, and then it is in the history.
  const ever = [...new Set(must('ever', { fill: { '{id}': id } }).out.split(/[\0\n]/).filter(Boolean))]
  // Git asks nothing at all when one of them lies behind a link.
  const askable = ever.filter((name) => !isBehindLink(name))
  const ignored = git('ignored', { input: list(askable.map((name) => './' + name)) })
  const isTold = ignored.code === 0 || ignored.code === 1
  const once = isTold ? ignored.out.split('\0').filter(Boolean).map((name) => name.slice(2)) : []
  const unsure = ever.length - (isTold ? askable.length : 0)
  const here = new Set()
  const rules = must('files', { fill: { '{id}': id } }).out.split('\0').flatMap((line) => {
    const [entry, name = ''] = line.split('\t')
    here.add(name)
    return /(?:^|\/)\.gitattributes$/.test(name) && entry.startsWith('100') ? [entry.split(' ')[2]] : []
  })
  const lfs = [...blobs([...new Set(rules)]).values()].some((text) => /\bfilter=lfs\b/.test(Buffer.from(text, 'base64').toString('latin1')))
  const tracked = [...here].filter((name) => ask.from.includes(name.split('/')[0]))
  return { about: { unsure, tracked: tracked.length > TRACKED_MAX ? null : tracked, behind, lfs, once: once.length, names: once.slice(0, 5) } }
}
/** Which of these folders Git ignores, by the rules alone. */
function ignoredOnes() {
  const found = git('ignored', { input: list(ask.names.map((name) => './' + name + '/')) })
  if (found.code !== 0 && found.code !== 1) failed(found)
  return { names: found.out.split('\0').filter(Boolean).map((name) => name.slice(2, -1)) }
}
const COPIES = { ignored: ignoredOnes, begin, job, putBack, work, unmerged, about }
`
