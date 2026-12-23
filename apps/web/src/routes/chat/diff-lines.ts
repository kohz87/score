// A unified diff as rows with line numbers, for the change card of an edit (RT.U1-12). Pure.

export type DiffRow = {
  kind: 'add' | 'del' | 'same' | 'gap' | 'note'
  /** The line's number in the file as it is now; for a removed line, in the file as it was. */
  n: number | null
  text: string
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/
/** Lines that only name the file or its versions, before a change. */
const NAMING = /^(?:diff --git |index [\da-f]+\.\.|--- |\+\+\+ )/

/**
 * The rows of a text that holds a unified diff, or null when it holds none. The counts of each hunk's head say which
 * lines belong to it, so a removed line that itself starts with "-- " is still a removed line. Words around the change
 * are kept as notes; a diff that was cut short ends where it was cut.
 */
export function diffRows(text: string): DiffRow[] | null {
  const lines = text.replace(/\n$/, '').split('\n')
  if (!lines.some((line) => HUNK.test(line))) return null
  const rows: DiffRow[] = []
  const names = new Set<DiffRow>()
  let [before, after, was, now] = [0, 0, 0, 0]
  let hunks = 0
  for (const line of lines) {
    if (before > 0 || after > 0) {
      const mark = line[0] ?? ' '
      const body = line.slice(1)
      if (mark === '+') {
        rows.push({ kind: 'add', n: now++, text: body })
        after -= 1
      } else if (mark === '-') {
        rows.push({ kind: 'del', n: was++, text: body })
        before -= 1
      } else if (mark === ' ') {
        rows.push({ kind: 'same', n: now++, text: body })
        was += 1
        before -= 1
        after -= 1
      } else if (mark !== '\\') {
        // Not a line of a diff: the hunk was cut, and other words follow.
        before = after = 0
        rows.push({ kind: 'note', n: null, text: line })
      }
      continue
    }
    const head = HUNK.exec(line)
    if (head) {
      ;[was, now] = [Number(head[1]), Number(head[3])]
      ;[before, after] = [Number(head[2] ?? 1), Number(head[4] ?? 1)]
      if (hunks++ > 0) rows.push({ kind: 'gap', n: null, text: '' })
    } else if (NAMING.test(line)) {
      if (!line.startsWith('+++ ')) continue
      const name: DiffRow = { kind: 'note', n: null, text: line.slice(4).replace(/^b\//, '') }
      names.add(name)
      rows.push(name)
    } else if (line.trim() !== '' && !line.startsWith('\\'))
      rows.push({ kind: 'note', n: null, text: line })
  }
  // One file is named by the step itself; several need their names.
  return names.size > 1 ? rows : rows.filter((row) => !names.has(row))
}
