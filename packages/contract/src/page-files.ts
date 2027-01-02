import { readTag } from './markup.ts'

/** What a browser takes as words until this tag ends, whatever stands in it. */
const WORDS = /^(?:script|style|textarea|title|xmp|noframes)$/
/**
 * No `\s*` stands beside another: a long run of spaces would take its square in time. A file's name begins with a letter, a dot, a slash
 * or one of these: `from "2024"` is only words.
 */
const IMPORTS = /\bfrom\s*["'](?!data:)[a-z./@#_~$]|\bimport\s*(?:\(\s*)?["'](?!data:)[a-z./@#_~$]/i

/**
 * Whether a page has scripts in other files, its own or from the internet: they don't come here, and it would be an empty box (decision
 * 284). A missing font, style or picture leaves a page that can be read. The phone's app goes by the same rule.
 */
export function pageNeedsFiles(code: string): boolean {
  const lower = code.toLowerCase()
  for (let at = lower.indexOf('<'); at >= 0; at = lower.indexOf('<', at)) {
    if (lower.startsWith('<!--', at)) {
      const end = lower.indexOf('-->', at)
      if (end < 0) return false
      at = end
      continue
    }
    if (!/[a-z]/.test(lower[at + 1] ?? '')) {
      at++
      continue
    }
    const tag = readTag(lower, at + 1)
    if (!tag) return false
    at = tag.end
    if (!WORDS.test(tag.name)) continue
    const close = lower.indexOf(`</${tag.name}`, at)
    const end = close < 0 ? lower.length : close
    if (tag.name === 'script') {
      const src = tag.attributes.get('src')?.trim()
      if (src && !src.startsWith('data:')) return true
      if (tag.attributes.get('type')?.trim() === 'module' && IMPORTS.test(lower.slice(at, end)))
        return true
    }
    at = end
  }
  return false
}
