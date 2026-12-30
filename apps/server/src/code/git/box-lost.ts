// The part of the box's program that says what goes with a copy of a project when it is removed (decision 239). What Git ignores counts
// too: an agent's report often lies in such a folder. Only what is surely made again is left out, and what was brought along and
// is as it came.

export const LOST_SCRIPT = String.raw`
const LOOKED_MAX = 100000
const isFolder = (name) => fs.lstatSync(bytes(name)).isDirectory()
/** By its own name; a folder of packages is one only beside, or with, the file that says how to make it. */
function isMadeAgain(name) {
  const cut = name.lastIndexOf('/') + 1
  const own = name.slice(cut)
  if (!isFolder(name)) return ask.again.files.some((one) => (one[0] === '*' ? own.endsWith(one.slice(1)) : own === one))
  if (!Object.hasOwn(ask.again.folders, own)) return false
  const tells = ask.again.folders[own]
  return tells.length === 0 || tells.some((tell) => fs.existsSync(bytes(name.slice(0, cut) + tell)))
}
/** A worktree of this repository: it is told as one, and not by its files. */
function isWorktree(name, known) {
  const file = bytes(name + '/.git')
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false
  return known.has(/\/worktrees\/([^/\n]+)\n?$/.exec(fs.readFileSync(file, 'latin1'))?.[1])
}
/** Every file below, a link as itself; what can't be looked into too. */
function* filesIn(name, known, isTold = false) {
  if (Date.now() > deadline) end('late')
  let inIt = null
  try {
    if (isMadeAgain(name)) return
    if (isFolder(name)) {
      inIt = fs.readdirSync(bytes(name), { encoding: 'latin1' }).sort()
      isTold ||= isWorktree(name, known)
    }
  } catch (error) {
    if (error.code === 'ENOENT') return
  }
  if (inIt === null) yield [name, isTold]
  else for (const one of inIt) yield* filesIn(name + '/' + one, known, isTold)
}
/** What programs often make: told last, and never left out for its name. */
const LATER = /^(?:\..*cache.*|\.(?:next|nuxt|output|turbo|gradle|venv|tox|vite|svelte-kit|nyc_output)|__pycache__|node_modules|bower_components|build|dist|out|target|coverage|vendor|venv|env)\/$/i
const isInMadeAgain = (name) =>
  name.split('/').some((_, n, parts) => n > 0 && isMadeAgain(parts.slice(0, n).join('/')))

/** Files by the folder at the top; one that is alone there by its whole name. */
function placesOf() {
  const found = new Map()
  return {
    tell(name, n = 1) {
      const cut = name.indexOf('/') + 1
      const place = cut ? name.slice(0, cut) : name
      const one = found.get(place) ?? { count: 0, name }
      one.count += n
      found.set(place, one)
    },
    all() {
      const later = ([place]) => Number(LATER.test(place))
      const sorted = [...found].sort((a, b) => later(a) - later(b) || (a[0] < b[0] ? -1 : 1))
      const named = sorted.map(([place, { count, name }]) => ({ name: count === 1 ? name : place, count }))
      return { first: named.slice(0, 8), places: named.length, files: named.reduce((sum, one) => sum + one.count, 0) }
    },
  }
}
const ignoredNow = () =>
  must('withIgnored').out.split('\0').filter((line) => line.startsWith('! ')).map((line) => line.slice(2).replace(/\/$/, '')).filter((name) => !isInMadeAgain(name))
/** The list that Score puts beside a person's attachments (domain/attachment-input.ts), as it came. */
function isOfAttachments(name) {
  if (!/(?:^|\/)attachments\/\d{4}-\d\d-\d\d\/\.gitignore$/.test(name)) return false
  const st = fs.lstatSync(bytes(name), { throwIfNoEntry: false })
  return st?.isFile() === true && st.size === 2 && fs.readFileSync(bytes(name), 'latin1') === '*\n'
}
/** A repository inside: its own Git isn't told of. */
const isOfInner = (name) => name.includes('/.git/')

/** What the project has and its commits don't, so a copy won't have it either; "but" is told elsewhere. */
function stays() {
  const [known, but, places] = [new Set(allWorktrees()), new Set(ask.but.map(nameOf)), placesOf()]
  const open = look().rows.filter((row) => row.kind === '?').map((row) => row.path.replace(/\/$/, ''))
  let looked = 0
  for (const name of [...open, ...ignoredNow()])
    for (const [file, isTold] of filesIn(name, known)) {
      looked += 1
      if (looked > LOOKED_MAX) return { places: places.all(), more: true }
      if (!isTold && !isOfInner(file) && !but.has(file) && !isOfAttachments(file)) places.tell(file)
    }
  return { places: places.all(), more: false }
}

/** "mark": another one when anything of it is another, also where there is as much of it as before. */
function lost() {
  const { rows, head } = look()
  const known = new Set(allWorktrees())
  const cameAs = new Map(ask.brought.map(({ name, ids }) => [nameOf(name), new Set(ids)]))
  const isAsItCame = (name) => {
    const ids = cameAs.get(name)
    const st = ids && fs.lstatSync(bytes(name), { throwIfNoEntry: false })
    if (!st?.isFile() || st.size > 1048576) return false
    const text = fs.readFileSync(bytes(name))
    return ['sha1', 'sha256'].some((kind) => ids.has(createHash(kind).update('blob ' + text.length + '\0').update(text).digest('hex')))
  }
  const state = createHash('sha256')
  const note = (...what) => state.update(JSON.stringify(what) + '\n')
  let looked = 0
  /** Notes each of them; comes back with those that nothing else tells of. */
  function* noted(name) {
    for (const [file, isTold] of filesIn(name, known)) {
      looked += 1
      if (looked > LOOKED_MAX) return
      note(file, statOf(file))
      if (!isTold && !isAsItCame(file)) yield file
    }
  }
  const open = rows.filter((row) => row.kind !== '?' || !isAsItCame(row.path))
  const places = placesOf()
  for (const row of open) {
    note(row.line, row.from, statOf(row.path))
    let n = 0
    if (row.path.endsWith('/')) for (const file of noted(row.path.slice(0, -1))) n += isOfInner(file) ? 0 : 1
    places.tell(row.path, Math.max(1, n))
  }
  for (const id of known) note(id, statOf('.git/worktrees/' + id + '/HEAD'), statOf('.git/worktrees/' + id + '/logs/HEAD'))
  const tips = tipsHere(head)
  note(head, tips)
  let count = 0
  for (const name of ignoredNow())
    for (const file of noted(name)) {
      if (isOfAttachments(file)) continue
      count += 1
      places.tell(file)
    }
  return {
    ...{ files: open.length, tips: tips.slice(0, 1000), more: tips.length > 1000, worktrees: worktrees() },
    ignored: { count, more: looked > LOOKED_MAX },
    places: places.all(),
    mark: state.digest('hex'),
  }
}
const LOSSES = { lost, stays }
`
