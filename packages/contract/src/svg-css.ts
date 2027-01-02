// What the CSS of an SVG names, as a browser reads it (svg-weight.ts). Every value of an attribute is read so too.

/** The names; null: what it names can't be told from its text, or it holds another document. */
export type SvgCss = string[] | null

const SIGNS = /[&%\\]/
/** What an address may hold that can't be a drawing itself: dots, or a font. */
const HARMLESS =
  '(?:image/(?:png|jpe?g|gif|webp|avif)(?![\\w.+-])|font/|application/(?:x-)?font-|application/vnd\\.ms-fontobject)'
const ORDINARY = new RegExp(`^\\s*data:\\s*${HARMLESS}`, 'i')
/** Any other document, wherever an address can begin. */
const DOCUMENT = new RegExp(`(?:^|[\\s,;"'(])data:\\s*(?!${HARMLESS})[\\w.+-]+/[\\w.+-]`, 'i')
const URL_BEGINS = /url\(\s*(["']?)/gi

const sign = (code: number) => String.fromCodePoint(code > 0 && code <= 0x10ffff ? code : 0xfffd)
/** With references and escapes as the signs they stand for. */
const undone = (text: string) =>
  text
    .replace(/&#(?:x([\da-f]+)|(\d+));/gi, (_, hex: string | undefined, ten: string) =>
      sign(hex ? parseInt(hex, 16) : Number(ten)),
    )
    .replace(/\\(?:([\da-f]{1,6})\s?|([^]))/gi, (_, hex: string | undefined, other: string) =>
      hex ? sign(parseInt(hex, 16)) : other,
    )
const urlsIn = (text: string) => text.match(/url\(/gi)?.length ?? 0
/** A browser takes these out of an address. */
const unbroken = (text: string) => text.replace(/[\t\r\n]/g, '')

/** Whether nothing of this CSS, or this value, would be asked for anywhere: only names in the drawing, and dots or fonts in it. */
export function staysInside(text: string, isSheet = false): boolean {
  if (!/[(&\\@]/.test(text)) return true
  const plain = unbroken(SIGNS.test(text) ? undone(text) : text)
  if (isSheet && /@import/i.test(plain)) return false
  if (/image-set\(|\bsrc\(/i.test(plain)) return false
  return [...plain.matchAll(URL_BEGINS)].every(({ 0: all, index }) =>
    isInside(plain.slice(index + all.length, index + all.length + 100)),
  )
}
/** From the internet: it names nothing of the drawing, and nothing of it is loaded where a drawing is shown. */
const WEB = /^\s*https?:\/\//i
/** An `@import` that isn't plainly from there. No `\s*` stands beside another: a long run of spaces would take its square in time. */
const IMPORTS = /@import(?!\s*(?:url\(\s*)?(?:["']\s*)?https?:\/\/)/i
/** An address of a place in the drawing, or with the whole picture in it. */
export const isInside = (address: string): boolean =>
  /^\s*(?:#|$|['")])/.test(address) || ORDINARY.test(address)

/** The name in one address. */
export function svgNamed(address: string): SvgCss {
  if (ORDINARY.test(address) || WEB.test(address)) return []
  if (SIGNS.test(address) || DOCUMENT.test(address)) return null
  const at = address.indexOf('#')
  return at < 0 ? [] : [address.slice(at + 1).trim()]
}

export function svgCss(text: string, isSheet = false): SvgCss {
  if (!/[(&\\@]|data:/i.test(text)) return []
  const plain = SIGNS.test(text) ? undone(text) : text
  if (plain !== text && urlsIn(plain) > urlsIn(text)) return null
  if (DOCUMENT.test(unbroken(plain)) || (isSheet && IMPORTS.test(plain))) return null
  const names: string[] = []
  const urls = new RegExp(URL_BEGINS)
  for (let found = urls.exec(text); found; found = urls.exec(text)) {
    const from = urls.lastIndex
    const ends = text.indexOf(found[1] || ')', from)
    const to = ends < 0 ? text.length : ends
    const address = unbroken(text.slice(from, to))
    // A bracket in it: that "url(" was only words, and may hide the next one.
    if (address.includes('(') && !ORDINARY.test(address)) return null
    const named = svgNamed(address)
    if (!named) return null
    names.push(...named)
    urls.lastIndex = to
  }
  return names
}
