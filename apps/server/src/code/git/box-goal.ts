// The part of the box's program for a goal's work in a copy (decision 241): what its files are now, and the commit of a round. What
// an agent left half done is never an error here: it is said, and before the next goal it is put on a branch of its own.

export const GOAL_SCRIPT = String.raw`
/** Where Claude Code lets its sub-agents work: each has a worktree of this repository there. */
const SUBS = '.claude/worktrees/'
/** Those that were there before this goal. */
const OLD_ONES = '.git/score-old-worktrees'
const OPEN_ACTS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']
const isUnfinished = () => OPEN_ACTS.some((name) => fs.existsSync('.git/' + name))

/** So that the agent's own "git add" doesn't take them either. */
function neverSubs() {
  const file = '.git/info/exclude'
  const line = '/' + SUBS
  const now = fs.existsSync(file) ? fs.readFileSync(file, 'latin1') : ''
  if (now.split('\n').includes(line)) return
  fs.mkdirSync('.git/info', { recursive: true })
  fs.appendFileSync(file, '\n' + line + '\n')
}
const modules = () => {
  const text = fs.existsSync('.gitmodules') ? fs.readFileSync('.gitmodules', 'latin1') : ''
  return new Set(text.split('\n').flatMap((line) => /^\s*path\s*=\s*(.*?)\s*$/.exec(line)?.[1] ?? []))
}
const linksIn = (entries) =>
  entries.split('\0').flatMap((line) => (line.startsWith('160000 ') ? [line.slice(line.indexOf('\t') + 1)] : []))

/**
 * Every change into this index. A repository inside the copy would be a link that leads nowhere, so it is left out: those that
 * aren't of a sub-agent come back by name.
 */
function takeAll(env, rows, base) {
  const inside = rows.filter((row) => row.kind === '?' && row.module).map(({ path }) => path.slice(0, -1))
  const folder = fs.mkdtempSync('/tmp/score-git-')
  try {
    const skip = [SUBS.slice(0, -1), ...inside].map((name) => '/' + name.replace(/[*?[\]!# \\]/g, '\\$&') + '/\n')
    fs.writeFileSync(folder + '/skip', bytes(skip.join('')))
    const also = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.excludesFile', GIT_CONFIG_VALUE_0: folder + '/skip' }
    must('addAll', { env: inside.length > 0 ? { ...env, ...also } : env })
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
  const known = new Set([...(base === null ? [] : linksIn(must('files', { fill: { '{id}': base } }).out)), ...modules()])
  const links = linksIn(must('entries', { env }).out).filter((name) => name.startsWith(SUBS) || !known.has(name))
  if (links.length > 0) must('index', { env, input: list(links.map((name) => place(name, null))) })
  return [...new Set([...inside, ...links])].filter((name) => !name.startsWith(SUBS))
}

const allWorktrees = () => (worktrees() === 0 ? [] : fs.readdirSync('.git/worktrees'))
/** Of the sub-agents' worktrees of this goal: those with something that "tip" doesn't have. */
function leftBehind(tip) {
  const old = new Set(fs.existsSync(OLD_ONES) ? JSON.parse(fs.readFileSync(OLD_ONES, 'utf8')) : [])
  return allWorktrees().filter((id) => !old.has(id)).slice(0, 50).flatMap((id) => {
    const own = '.git/worktrees/' + id
    const read = (name) => (fs.existsSync(own + '/' + name) ? fs.readFileSync(own + '/' + name, 'latin1').trim() : '')
    const at = read('gitdir').replace(/\/\.git$/, '')
    const from = at.lastIndexOf('/' + SUBS)
    const name = from < 0 ? at.slice(at.lastIndexOf('/') + 1) : at.slice(from + 1)
    const here = from >= 0 && fs.existsSync(name + '/.git')
    // Its folder is gone, and with it what was open there.
    if (from >= 0 && !here) return []
    const head = read('HEAD')
    const id0 = head.startsWith('ref: ') ? idOf(head.slice(5)) : head
    if (id0 && (tip === null || !isWithin(id0, tip))) return [name]
    if (!here) return []
    const open = git('statusThere', { env: { GIT_DIR: own, GIT_WORK_TREE: name } })
    return open.code === 0 && open.out.split('\0').some((line) => line !== '' && !line.startsWith('# ')) ? [name] : []
  })
}

/** Every change in the copy as the id of one tree; with a text it is committed too, on the goal's own branch. */
function save() {
  neverSubs()
  const seen = look()
  const own = ownIndex()
  try {
    const inside = takeAll(own.env, seen.rows, ask.base)
    const tree = must('tree', { env: own.env }).out.trim()
    const ref = nameOf(HEADS + ask.branch)
    const trouble = isUnfinished()
      ? { kind: 'unfinished', names: [] }
      : seen.ref !== ref || seen.head === null
        ? { kind: 'moved', names: [] }
        : inside.length > 0
          ? { kind: 'inside', names: inside.slice(0, 5) }
          : undefined
    let id = seen.head
    const canCommit = trouble === undefined || trouble.kind === 'inside'
    if (body.length > 0 && canCommit && must('headTree').out.trim() !== tree) {
      const made = must('commit', { fill: { '{tree}': tree, '{head}': id }, input: body }).out.trim()
      must('move', { fill: { '{ref}': ref, '{id}': made, '{old}': id } })
      id = made
      takeAll({}, seen.rows, ask.base)
    }
    const lines = must('counted', { fill: { '{old}': ask.base, '{id}': tree } }).out.split('\0').filter(Boolean)
    const counts = lines.slice(0, ask.show).map((line) => {
      const [added, removed, ...path] = line.split('\t')
      return { path: path.join('\t'), added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) }
    })
    return { tree, id: canCommit ? id : undefined, counts, files: lines.length, trouble, left: leftBehind(id) }
  } finally {
    own.remove()
  }
}

/**
 * Before the next goal: all that is open goes into one commit on a branch of its own, and the copy stands there, with nothing open.
 * Repositories inside it are moved into ".git", out of the way. Nothing is thrown away.
 */
function setAside(name) {
  neverSubs()
  const seen = look()
  const ids = [seen.head].filter(Boolean)
  if (fs.existsSync('.git/MERGE_HEAD')) ids.push(...fs.readFileSync('.git/MERGE_HEAD', 'latin1').split('\n').filter(Boolean))
  if (!isUnfinished() && seen.rows.length === 0) return { ...seen, kept: [] }
  const inside = takeAll({}, seen.rows, seen.head)
  const tree = must('tree').out.trim()
  const [first, ...others] = ids
  const text = { input: 'What was open before the next goal in Score\n' }
  let made = must(first === undefined ? 'firstCommit' : 'commit', { fill: { '{tree}': tree, '{head}': first }, ...text }).out.trim()
  for (const other of others) made = must('joinCommit', { fill: { '{tree}': tree, '{old}': made, '{id}': other }, ...text }).out.trim()
  must('track', { fill: { '{ref}': nameOf(HEADS + name), '{id}': made } })
  must('detach', { fill: { '{id}': made } })
  for (const one of [...OPEN_ACTS, 'MERGE_MSG', 'MERGE_MODE', 'AUTO_MERGE', 'REBASE_HEAD']) fs.rmSync('.git/' + one, { recursive: true, force: true })
  inside.forEach((path, n) => {
    if (!fs.existsSync(bytes(path))) return
    const to = '.git/score-kept/' + name + '/' + n
    fs.mkdirSync(to, { recursive: true })
    fs.renameSync(bytes(path), Buffer.concat([Buffer.from(to + '/'), bytes(path.slice(path.lastIndexOf('/') + 1))]))
  })
  return { ...look(), kept: [name] }
}
const GOALS = { save }
`
