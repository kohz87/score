/** How the panel shows a file, told by its name; the bytes still decide whether it is text at all. */
export type FileKind = 'picture' | 'drawing' | 'page' | 'markdown' | 'table' | 'pdf' | 'text'

const KINDS: Record<string, FileKind> = {
  png: 'picture',
  jpg: 'picture',
  jpeg: 'picture',
  gif: 'picture',
  webp: 'picture',
  svg: 'drawing',
  html: 'page',
  htm: 'page',
  md: 'markdown',
  markdown: 'markdown',
  csv: 'table',
  pdf: 'pdf',
}
const PLAIN = new Set(['txt', 'text', 'log'])

const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''

export const fileKind = (name: string): FileKind =>
  Object.hasOwn(KINDS, extension(name)) ? KINDS[extension(name)]! : 'text'

/** The language named above the file's text and used to colour it; null for plain text. */
export function fileLanguage(name: string): string | null {
  const ending = extension(name)
  return ending === '' || PLAIN.has(ending) ? null : ending
}

/** Kinds with two faces: how the file looks, and its text. */
export const hasPreview = (kind: FileKind) =>
  kind === 'page' || kind === 'markdown' || kind === 'table' || kind === 'drawing'

/** JSON on one line can't be read: laid out when it is valid, left alone when it isn't. */
export function readableText(name: string, text: string): string {
  if (extension(name) !== 'json') return text
  try {
    const laidOut = JSON.stringify(JSON.parse(text), null, 2)
    // Numbers JavaScript can't hold exactly would change: then the file is shown as it is.
    const bare = (value: string) => value.replace(/\s+/g, '')
    return bare(laidOut) === bare(text) ? laidOut : text
  } catch {
    return text
  }
}

/** Whether a page has something that a browser would run: a script, or an attribute or a link with one. */
export const hasScripts = (page: string): boolean =>
  /<script[\s/>]|<[a-z][^>]*[\s"'/]on[a-z]+\s*=|(?:href|src|action)\s*=\s*["']?\s*javascript:/i.test(
    page,
  )
