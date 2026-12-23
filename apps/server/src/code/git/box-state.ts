// The part of the box's program that says where a branch stands at its remote, whether the repository's settings name programs,
// and which files may be run (RT.U4-11). It only reads.

export const STATE_SCRIPT = String.raw`
/** As text, or null when no text has these bytes: an argument of Git is text. */
const wordOf = (latin1) => {
  const text = bytes(latin1).toString('utf8')
  return nameOf(text) === latin1 ? text : null
}
/** The remote as "remoteIn" of git-parse.ts chooses it; the server compares, and believes no other. */
function remoteName(settings, branch) {
  const values = new Map()
  for (const one of settings.split('\0')) {
    const at = one.indexOf('\n')
    if (at >= 0) values.set(one.slice(0, at), one.slice(at + 1))
  }
  const names = [...values.keys()].flatMap((key) => /^remote\.(.*)\.url$/s.exec(key)?.[1] ?? [])
  return [values.get('branch.' + branch + '.remote'), 'origin', ...names].find((name) => names.includes(name))
}
/** Against the place that Push and Pull use, not the one the branch follows. Null: the folder doesn't know it there. */
function atRemote({ ref, head }, settings) {
  if (!ref?.startsWith('refs/heads/')) return null
  const branch = ref.slice(11)
  const remote = remoteName(settings, branch)
  const place = remote === undefined ? null : wordOf('refs/remotes/' + remote + '/' + branch)
  if (place === null) return null
  const found = git('exact', { fill: { '{ref}': place } })
  if (found.code !== 0) return null
  const id = found.out.trim()
  const done = git('count', { fill: { '{range}': head === null ? id : head + '...' + id } })
  if (done.code !== 0) return null
  const [ahead, behind] = done.out.trim().split('\t').map(Number)
  return { remote, ahead, behind }
}
/** The names of such settings, never what they say. Null: there are too many to read. */
function programSettings() {
  const done = git('programs', { max: 100000 })
  return done.cut || done.code > 1 ? null : done.out
}
function executable() {
  const fill = { '{paths}': ask.paths }
  const modes = new Map()
  // The last commit has the last word: what a run left in the index is the run's.
  for (const command of ['modesIndex', 'modesHead'])
    for (const line of git(command, { fill }).out.split('\0')) {
      const at = line.indexOf('\t')
      if (at >= 0) modes.set(line.slice(at + 1), line.slice(0, 6))
    }
  return { executable: ask.paths.filter((path) => modes.get(nameOf(path)) === '100755') }
}
`
