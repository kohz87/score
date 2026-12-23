// navigator.clipboard exists only in secure contexts (HTTPS or localhost); over plain HTTP on a LAN it is undefined.
// Fall back to the classic selected-textarea copy, which browsers still allow from a click.
// `html` (3.8.3): also put a rich version on the clipboard where the browser allows it (a table pastes as a table).
export async function copyText(text: string, html?: string): Promise<boolean> {
  if (html !== undefined)
    try {
      // eslint-disable-next-line no-restricted-syntax -- the sanctioned rich copy, guarded like the plain one
      const clipboard = navigator.clipboard as Clipboard | undefined
      if (clipboard?.write && typeof ClipboardItem !== 'undefined') {
        await clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([text], { type: 'text/plain' }),
            'text/html': new Blob([html], { type: 'text/html' }),
          }),
        ])
        return true
      }
    } catch {
      // Fall through to plain text.
    }
  try {
    // eslint-disable-next-line no-restricted-syntax -- the one sanctioned use, guarded for insecure contexts
    const clipboard = navigator.clipboard as Clipboard | undefined
    if (clipboard?.writeText) {
      await clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the legacy path.
  }
  // The copy borrows the focus; it goes back where it was (a table cell keeps its keyboard).
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.opacity = '0'
  document.body.append(area)
  area.select()
  let copied: boolean
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  area.remove()
  previous?.focus({ preventScroll: true })
  return copied
}

/**
 * The clipboard's text for a Paste button, or null where the browser won't hand it over (plain HTTP, a refused
 * permission): the person can still press Ctrl+V, which needs no permission.
 */
export async function readClipboardText(): Promise<string | null> {
  try {
    // eslint-disable-next-line no-restricted-syntax -- the sanctioned read, from a click, guarded like copyText
    const clipboard = navigator.clipboard as Clipboard | undefined
    return clipboard?.readText ? await clipboard.readText() : null
  } catch {
    return null
  }
}

export interface ClipboardContents {
  text: string
  html: string
  files: File[]
}
/** All of the clipboard, pictures too, for a Paste in a menu; null where the browser won't hand it over. */
export async function readClipboard(): Promise<ClipboardContents | null> {
  try {
    // eslint-disable-next-line no-restricted-syntax -- the sanctioned read, from a click, guarded like copyText
    const clipboard = navigator.clipboard as Clipboard | undefined
    if (!clipboard?.read) return null
    const contents: ClipboardContents = { text: '', html: '', files: [] }
    for (const item of await clipboard.read())
      for (const type of item.types) {
        const blob = await item.getType(type)
        if (type === 'text/plain') contents.text += await blob.text()
        else if (type === 'text/html') contents.html += await blob.text()
        else if (type.startsWith('image/')) contents.files.push(new File([blob], '', { type }))
      }
    return contents
  } catch {
    return null
  }
}

/** Selects an element's text so the person can press Ctrl+C when no copy path works. */
export function selectText(element: HTMLElement | null) {
  if (!element) return
  const range = document.createRange()
  range.selectNodeContents(element)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}
