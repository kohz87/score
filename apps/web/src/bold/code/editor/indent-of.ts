/** One step of indentation as the file has it: a tab, or so many spaces. Two spaces where it doesn't say. */
export function indentOf(text: string): string {
  const steps = new Map<number, number>()
  let tabs = 0
  let spaced = 0
  let before = 0
  // The start of a long file says enough.
  for (const line of text.slice(0, 200_000).split('\n', 5_000)) {
    const [lead = ''] = /^[\t ]*/.exec(line) ?? []
    // ` * ` in a comment is one space more than the step.
    if (lead.length === line.length || line[lead.length] === '*') continue
    if (lead.startsWith('\t')) tabs += 1
    else {
      if (lead !== '') spaced += 1
      const step = lead.length - before
      if (step >= 2 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1)
      before = lead.length
    }
  }
  if (tabs > spaced) return '\t'
  const [most] = [...steps].sort(([a, n], [b, m]) => m - n || a - b)
  return ' '.repeat(most?.[0] ?? 2)
}
