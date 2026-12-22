// Checks the v2 lists of fixed bugs and invariants (AGENTS.md "Fixed bugs and invariants"): every row is complete, has a
// valid status and names evidence that exists. Run by structure-check.mjs.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const BUGS = 'docs/bugs/v2.md'
const INVARIANTS = 'docs/invariants/v2-runtime.md'
const STATUS =
  /^(PROVEN \((exhaustive|types|database|static check)\)|PROPERTY-TESTED|COUNTEREXAMPLE \((FIXED|OPEN)\))$/

/** The cells of each body row; an escaped pipe stays inside its cell. */
export function tableRows(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) =>
      line
        .replace(/^\||\|\s*$/g, '')
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim()),
    )
}

function missingPaths(root, cell) {
  const paths = [...cell.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1])
    .filter((name) => /^[\w.@-]+(\/[\w.@()[\]-]+)+\.\w+$/.test(name))
  const missing = paths.filter((path) => {
    const full = join(root, path)
    return !existsSync(full) || !statSync(full).isFile()
  })
  return { count: paths.length, missing }
}

function checkTable(root, path, columns, checkRow) {
  const full = join(root, path)
  if (!existsSync(full)) return [`${path} is missing.`]
  const errors = []
  const seen = new Set()
  for (const cells of tableRows(readFileSync(full, 'utf8'))) {
    const at = `${path} row ${cells[0] || '?'}`
    if (cells.length !== columns || cells.some((cell) => !cell)) {
      errors.push(`${at} needs ${columns} filled columns.`)
      continue
    }
    if (seen.has(cells[0])) errors.push(`${at} is listed twice.`)
    seen.add(cells[0])
    errors.push(...checkRow(cells).map((problem) => `${at} ${problem}`))
  }
  return errors
}

export function checkLedgers(root) {
  const evidence = (cell) => {
    const { count, missing } = missingPaths(root, cell)
    if (!count) return ['names no file in backticks.']
    return missing.map((path) => `names ${path}, which does not exist.`)
  }
  return [
    ...checkTable(root, BUGS, 4, (cells) => (/^none: \S/.test(cells[3]) ? [] : evidence(cells[3]))),
    ...checkTable(root, INVARIANTS, 5, (cells) => [
      ...(STATUS.test(cells[3]) ? [] : [`has the unknown status "${cells[3]}".`]),
      ...evidence(cells[4]),
    ]),
  ]
}
