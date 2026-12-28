// The part of the box's program that takes the work of a goal back into the person's own folder (decision 243), after their press. The
// two sides are joined among Git's objects first, so when they don't fit no file, branch or index was touched.

export const HOME_SCRIPT = String.raw`
/** Both sides as one commit, or an end when they don't fit. */
function joined(head, id) {
  const done = git('joinTrees', { fill: { '{old}': head, '{id}': id } })
  if (done.code === 1) end('merge_conflict')
  if (done.code !== 0) failed(done)
  const fill = { '{tree}': done.out.split('\n')[0], '{old}': head, '{id}': id }
  return must('joinCommit', { fill, input: body }).out.trim()
}
/** The branch comes in under its own name; with "into" its commits also go into the branch the folder is on. */
function home() {
  const ref = HEADS + ask.branch
  try {
    const now = git('branch')
    const on = now.code === 0 ? now.out.trim() : null
    if (ask.into !== null) {
      if (ask.into === ask.branch || on !== nameOf(HEADS + ask.into) || idOf('HEAD') !== ask.head) end('changed')
      nothingUnfinished()
      if (look().rows.length > 0) end('not_clean')
    }
    wholeHistory()
    if (ask.packed)
      must('unpack', { fill: { '{file}': TRANSFER + '/' + ask.name, '{source}': ref }, env: { GIT_ALLOW_PROTOCOL: 'file' } })
    if (present([ask.id]).length === 0) end('changed')
    const old = idOf(ref)
    if (old !== null && old !== ask.id) {
      if (!isWithin(old, ask.id)) end('branch_exists')
      // Its files lie in a folder, and those would then be another commit's.
      if (on === nameOf(ref) || worktrees() > 0) end('elsewhere')
    }
    if (ask.into !== null && !isWithin(ask.id, ask.head)) {
      const next = isWithin(ask.head, ask.id) ? ask.id : joined(ask.head, ask.id)
      const done = git('forward', { fill: { '{id}': next } })
      if (/would be overwritten by merge/.test(done.err)) end('merge_in_the_way')
      if (done.code !== 0) failed(done)
      if (idOf('HEAD') !== next) end('failed')
    }
    if (old !== ask.id) must('move', { fill: { '{ref}': ref, '{id}': ask.id, '{old}': old ?? '0'.repeat(ask.id.length) } })
    return {}
  } finally {
    noTransfer()
  }
}
const HOMES = { home }
`
