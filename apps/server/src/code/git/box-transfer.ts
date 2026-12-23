// The part of the box's program that hands commits over and takes them in (RT.U4-5). A push and a pull never happen here: the box
// has no network. Commits go in and out as one file, a bundle, in a folder of its own below `.git`. What is in that file is
// checked where it arrives, for whoever writes in this folder can change it on the way.

export const TRANSFER_FOLDER = 'score-transfer'

export const TRANSFER_SCRIPT = String.raw`
const TRANSFER = '.git/${TRANSFER_FOLDER}'
const noTransfer = () => fs.rmSync(TRANSFER, { recursive: true, force: true })
const idOf = (ref) => {
  const found = git('tip', { fill: { '{ref}': ref } })
  return found.code === 0 ? found.out.trim() : null
}
/** Those of these ids that are commits of this folder. */
function present(ids) {
  if (ids.length === 0) return []
  const lines = must('check', { input: ids.join('\n') + '\n' }).out.split('\n')
  return lines.flatMap((line) => (line.split(' ')[1] === 'commit' ? [line.split(' ')[0]] : []))
}
const settingsNow = () => git('settings', { max: 1000000 }).out
const isThere = () => atRemote({ ref: nameOf('refs/heads/' + ask.branch), head: ask.head }, settingsNow()) !== null
/** Only the newest part of the history is here: the rest can't be handed over, nor compared. */
function wholeHistory() {
  if (fs.existsSync('.git/shallow')) end('shallow')
}

/** Of a push: the commits of the branch that Score doesn't have yet. */
function pack() {
  const ref = 'refs/heads/' + ask.branch
  if (idOf(ref) !== ask.head) end('changed')
  wholeHistory()
  noTransfer()
  const fill = { '{ref}': ref, '{known}': present(ask.known).map((id) => '^' + id) }
  if (must('newest', { fill }).out.trim() === '') return { packed: false, there: isThere(), settings: settingsNow() }
  fs.mkdirSync(TRANSFER, { mode: 0o700 })
  const file = TRANSFER + '/' + ask.name
  must('pack', { fill: { ...fill, '{file}': file } })
  if (fs.statSync(file).size > ask.most) {
    noTransfer()
    end('too_large')
  }
  return { packed: true, there: isThere(), settings: settingsNow() }
}

function onItsBranch() {
  const now = git('branch')
  if (now.code !== 0 || now.out.trim() !== nameOf('refs/heads/' + ask.branch)) end('changed')
  nothingUnfinished()
  wholeHistory()
}
/** Before a pull: whether it could work, and what needn't be sent. */
function aim() {
  onItsBranch()
  if (idOf('HEAD') !== ask.head) end('changed')
  return { settings: settingsNow(), tips: [...new Set(must('tips').out.split('\n').filter(Boolean))] }
}
/** The commits of a pull, by their id and not by what the file calls them. Only forwards, or not at all. */
function pull() {
  try {
    onItsBranch()
    if (ask.packed)
      must('unpack', {
        fill: { '{file}': TRANSFER + '/' + ask.name, '{source}': ask.source },
        env: { GIT_ALLOW_PROTOCOL: 'file' },
      })
    if (present([ask.id]).length === 0) end('changed')
    must('track', { fill: { '{ref}': ask.tracking, '{id}': ask.id } })
    const head = idOf('HEAD')
    const within = (old, id) => git('within', { fill: { '{old}': old, '{id}': id } }).code === 0
    if (head !== null && within(ask.id, head)) return { moved: false }
    if (head !== null && !within(head, ask.id)) end('both_changed')
    const done = git('forward', { fill: { '{id}': ask.id } })
    if (/would be overwritten by merge/.test(done.err)) end('pull_in_the_way')
    if (done.code !== 0) failed(done)
    if (idOf('HEAD') !== ask.id) end('failed')
    return { moved: true }
  } finally {
    noTransfer()
  }
}
/**
 * After a push: what the remote has now, so that these commits no longer count as "to push". Git counts only for a branch that
 * follows another one: a new one follows its own at the remote from here on, and one that has a choice keeps it.
 */
function pushed() {
  must('track', { fill: { '{ref}': ask.tracking, '{id}': ask.id } })
  const own = { remote: ask.remote, merge: 'refs/heads/' + ask.branch }
  const names = Object.keys(own).map((name) => ['branch.' + ask.branch + '.' + name, own[name]])
  if (names.every(([name]) => git('follows', { fill: { '{name}': name } }).code === 0)) return {}
  for (const [name, value] of names) must('follow', { fill: { '{name}': name, '{value}': value } })
  return {}
}
const TRANSFERS = { pack, aim, pull, pushed }
`
