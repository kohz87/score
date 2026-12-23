// The findings in a reviewer's answer: lines of the form `path:line: text` (RT.U4-6). Pure. Whether there is such a file and such
// a line is for the caller to find out.

export interface Finding {
  path: string
  line: number
  text: string
}

export const FINDINGS_MAX = 100
const LINE_MAX = 10_000
/** Behind a mark of a list, and the place in quotes or bold: that is how models like to write it. A column is passed over. */
const FINDING =
  /^\s*(?:[-*+]\s+|\d{1,3}[.)]\s+)?(?:\*\*)?`?((?:\.\/)?[^\s`:*][^`:]*):([1-9]\d{0,8})(?::\d{1,9})?`?(?:\*\*)?:(?:\*\*)?\s+(\S.*)$/u

export function findingsIn(answer: string): Finding[] {
  const found = new Map<string, Finding>()
  for (const line of answer.split(/\r\n?|\n/)) {
    const match = line.length > LINE_MAX ? null : FINDING.exec(line)
    if (!match) continue
    const finding = {
      path: match[1]!.replace(/^\.\//, ''),
      line: Number(match[2]),
      text: match[3]!.trimEnd(),
    }
    found.set(JSON.stringify(finding), finding)
    if (found.size === FINDINGS_MAX) break
  }
  return [...found.values()]
}
