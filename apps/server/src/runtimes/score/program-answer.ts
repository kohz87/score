import type { WebSource } from '@score/contract'
import { listed, NOTICE, prose, tidyAnswer, tidyPages } from './search-answer.ts'
import type { ServicePage } from './search-services/types.ts'
import type { SearchReply } from './search-types.ts'
import { readWebAddress } from './tools/web-address.ts'

// What an agent and a person get of a search that a program made (RT.R3-30). The program writes its own text with addresses in
// it: one that is among the pages it found becomes the number of that page, and every other one goes.

type Pieces = SearchReply['pieces'][number][]

const TEXT_MAX = 20_000
/** Marks around the names that OpenAI's models give pages among themselves. */
const INNER_CITES = /\uE200[^\uE201]{0,300}\uE201?|[\uE000-\uF8FF]/g
const TARGET = String.raw`(?:[^\s()<>]|\([^\s()<>]{0,300}\))`
/** With a scheme, or as people write it without one. */
const BARE = String.raw`(?:[a-z][a-z0-9+.-]{0,20}:\/\/|\bwww\.)${TARGET}*`
/** A Markdown link, or an address alone. */
const ADDRESS = new RegExp(
  String.raw`\[([^\[\]\n]{0,300})\]\(\s{0,5}<?(${TARGET}{1,2048})>?(?:\s[^()\n]{0,300})?\)|(${BARE})`,
  'gi',
)

/** Two ways to write the address of one page are the same: with a slash at the end, and with a place in the page. */
function sameFor(url: string): string | null {
  const href = readWebAddress(url)?.href
  return href === undefined ? null : href.replace(/\/$/, '')
}

/** Each page once: the program opens again what it found before, with another way to write the address. */
function byAddressOf(pages: readonly ServicePage[]): Map<string, ServicePage> {
  const byAddress = new Map<string, ServicePage>()
  for (const page of pages) {
    const same = sameFor(page.url)
    if (same === null) continue
    const known = byAddress.get(same)
    byAddress.set(same, known ? { ...known, snippet: known.snippet ?? page.snippet } : page)
  }
  return byAddress
}

/** The text in pieces, each with the page it names. In none is an address left. */
function citedPieces(summary: string, byAddress: ReadonlyMap<string, ServicePage>): Pieces {
  const pageAt = (address: string) => {
    // The dot after an address belongs to the sentence.
    const same = sameFor(address) ?? ''
    return (
      byAddress.get(same) ?? byAddress.get(sameFor(address.replace(/[.,;:!?'"*_]+$/, '')) ?? '')
    )
  }
  const pieces: Pieces = []
  let text = ''
  const whole = prose(summary.slice(0, TEXT_MAX).replace(INNER_CITES, ''))
  let from = 0
  for (const found of whole.matchAll(ADDRESS)) {
    const [all, label, target, alone] = found
    text += whole.slice(from, found.index)
    from = found.index + all.length
    // A space, so that what stood before and after it can't become an address together.
    text += `${(label ?? '').replace(new RegExp(BARE, 'gi'), ' ')} `
    const page = pageAt(target ?? alone!)
    const end = /[.,;:!?]$/.exec(alone ?? '')?.[0] ?? ''
    if (page) {
      pieces.push({ text: tidy(text), cites: [page] })
      text = end
    } else text += end
  }
  text += whole.slice(from)
  if (text.trim() !== '') pieces.push({ text: tidy(text), cites: [] })
  return pieces
}
const tidy = (text: string) =>
  text
    .replaceAll('://', ': ')
    .replace(/\(\s{0,9}\)/g, '')
    .replace(/ +(?=[.,;:!?](?:\s|$))/g, '')

/** For the model, and for the step in the chat; null when no page was found. */
export function programAnswer(
  summary: string,
  pages: readonly ServicePage[],
): { text: string; sources: WebSource[] } | null {
  const byAddress = byAddressOf(pages)
  const pieces = citedPieces(summary, byAddress)
  const { findings, sources } = tidyAnswer([{ pieces, found: [...byAddress.values()] }])
  if (sources.length === 0) return null
  const list = sources.map((source, index) => {
    const page = byAddress.get(sameFor(source.url) ?? '')
    const snippet = page ? (tidyPages([page])[0]?.snippet ?? null) : null
    return `${listed(source, index)}${snippet === null ? '' : `\n${snippet}`}`
  })
  const text = [
    NOTICE,
    findings || 'There is no summary.',
    'Sources, with a short piece of each. Name the ones you use, with their addresses:',
    ...list,
  ].join('\n\n')
  return { text, sources }
}
