// The part of the box's program that reads for a review (RT.U4-9): the newest commit of a branch, what was changed since it left
// another one, and files as a commit has them. Nothing of the folder's own files is looked at, and nothing is changed.

export const REVIEW_SCRIPT = String.raw`
/** Of diffs together, and of whole files: what an answer of the box has room for. */
const DIFFS = 1048576
const TEXTS = 2000000
/** A line that Git wrote itself: what a file holds has a sign in front, and a "\r" begins no line. */
const BINARY = /(?<![^\n])Binary files [^\n]* differ(?![^\n])/

function branchTip() {
  return { id: idOf('refs/heads/' + ask.branch) ?? undefined }
}

function compare() {
  const left = git('base', { fill: { '{ref}': 'refs/heads/' + ask.base, '{id}': ask.id } })
  const old = left.code === 0 ? left.out.split('\n')[0] : ''
  if (old === '') return {}
  const fill = { '{old}': old, '{id}': ask.id }
  const names = must('changedNames', { fill }).out.split('\0')
  const files = []
  for (let n = 0; names[n]?.startsWith(':'); ) {
    const kind = names[n].split(' ')[4][0]
    const moved = kind === 'R' || kind === 'C'
    // A file that became a link is told as one that went and one that came.
    files.push({ path: names[n + (moved ? 2 : 1)], from: moved ? names[n + 1] : null, parts: kind === 'T' ? 2 : 1 })
    n += moved ? 3 : 2
  }
  if (files.length > ask.most) end('too_large')
  const done = git('changedTexts', { fill, max: 32000000 })
  if (done.code !== 0 && !done.cut) failed(done)
  const texts = done.out.split(/(?<![^\n])(?=diff --git )/).filter(Boolean)
  if (done.cut) texts.pop()
  else if (texts.length !== files.reduce((sum, { parts }) => sum + parts, 0)) end('failed')
  let room = DIFFS
  let at = 0
  const changes = files.map(({ path, from, parts }) => {
    const own = texts.slice(at, (at += parts))
    const text = own.join('')
    if (own.length < parts || text.length > room || BINARY.test(text)) return { path, from, text: null }
    room -= text.length
    return { path, from, text }
  })
  return { changes }
}

/** Those of the files that are texts and fit in, in the order they were asked for. */
function texts() {
  const input = ask.paths.map((path) => ask.id + ':' + nameOf(path) + '\n').join('')
  const lines = must('check', { input }).out.split('\n')
  let room = TEXTS
  const wanted = ask.paths.flatMap((path, n) => {
    const [, id, size] = /^([0-9a-f]+) blob (\d+)$/.exec(lines[n]) ?? []
    if (id === undefined || Number(size) > room) return []
    room -= Number(size)
    return [{ path, id }]
  })
  const found = blobs([...new Set(wanted.map(({ id }) => id))])
  return {
    texts: wanted.flatMap(({ path, id }) => {
      const text = Buffer.from(found.get(id), 'base64').toString('latin1')
      return text.includes('\0') ? [] : [{ path, text }]
    }),
  }
}
const REVIEWS = { branchTip, compare, texts }
`
