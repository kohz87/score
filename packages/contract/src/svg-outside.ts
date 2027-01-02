import { readMarkup } from './markup.ts'
import { isInside, staysInside } from './svg-css.ts'

/**
 * Whether an SVG names an address outside itself: a picture, a style, a link. Score shows it as a picture, which asks for nothing,
 * but a saved file is opened by other programs, and they do.
 */
export function namesOutside(svg: string): boolean {
  if (/<\?xml-stylesheet|<!ENTITY|<!ATTLIST/i.test(svg)) return true
  const open: string[] = []
  let style = ''
  const isWhole = readMarkup(svg, {
    words(from, to) {
      if (open.at(-1) === 'style') style += svg.slice(from, to)
    },
    closes: () => void open.pop(),
    opens(name, attributes, isEmpty) {
      if (!isEmpty) open.push(name.slice(name.indexOf(':') + 1).toLowerCase())
      for (const [key, value] of attributes) {
        const isAddress = /^(?:[^:]*:)?(?:href|src|srcset|data|poster|background|action)$/i.test(
          key,
        )
        if (isAddress ? !isInside(value) : !staysInside(value)) return false
      }
      return true
    },
  })
  return !isWhole || !staysInside(style, true)
}
