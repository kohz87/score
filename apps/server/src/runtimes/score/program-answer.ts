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
/** `host.tld`, not the name of a file, or a number of the network that no size of one follows. */
const HOST = String.raw`(?:(?:[\p{L}\p{N}_-]{1,63}[.。．｡]){1,8}(?!(?:js|ts|json|css|html)(?![\p{L}\p{N}-]))(?=[\p{N}-]{0,62}\p{L})[\p{L}\p{N}-]{2,63}|(?:\d{1,3}\.){3}\d{1,3}(?!\/\d{1,2}(?![\p{L}\p{N}])))`
/** With a scheme, or as people and programs write it without one, or with one that a browser would mend. */
const BARE = [
  String.raw`[a-z][a-z0-9+.-]{0,20}:\/\/${TARGET}*`,
  String.raw`\bwww\.${TARGET}*`,
  String.raw`\bhttps?:[\\/]*${TARGET}+`,
  String.raw`[\\/]{2}${HOST}${TARGET}*`,
  String.raw`${HOST}(?::\d{1,5}(?!\d)|[\\/]|[?#](?=[\p{L}\p{N}%_]))${TARGET}*`,
].join('|')
/** A Markdown link, or an address alone. */
const ADDRESS = new RegExp(
  String.raw`\[([^\[\]\n]{0,300})\]\(\s{0,5}<?(${TARGET}{1,2048})>?(?:\s[^()\n]{0,300})?\)|(${BARE})`,
  'giu',
)
const ALONE = new RegExp(BARE, 'giu')
/** The mark of a sentence after an address. */
const endOf = (address: string) => /[.,;:!?]$/.exec(address)?.[0] ?? ''
/** A number of a page as Score writes it, and other ways to write one: here it would be one of Codex's own. */
const NUMBERED =
  /[[【［]\s{0,3}\^?\s{0,3}\p{Nd}{1,4}(?:\s{0,3}[,;–-]\s{0,3}\p{Nd}{1,4}|†[^\]】］]{0,60}){0,8}\s{0,3}[\]】］]/gu

/** The same page: with a slash at the end, with a place in it, or with a tail that says who sent the visitor. */
function sameFor(url: string): string | null {
  const href = readWebAddress(url)?.href
  if (href === undefined) return null
  const [path, query] = href.split(/\?(.*)/s) as [string, string | undefined]
  const asked = query?.split('&').filter((part) => !/^utm_/i.test(part))
  return `${path}${asked?.length ? `?${asked.join('&')}` : ''}`.replace(/\/$/, '')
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

/** The text in pieces, each with the page it names. In none is an address or a number of Codex's own left. */
function citedPieces(summary: string, byAddress: ReadonlyMap<string, ServicePage>): Pieces {
  const pageAt = (address: string) => {
    // The dot after an address belongs to the sentence.
    const whole = /^https?:\/\//i.test(address) ? address : `https://${address}`
    const same = sameFor(whole) ?? ''
    return byAddress.get(same) ?? byAddress.get(sameFor(whole.replace(/[.,;:!?'"*_]+$/, '')) ?? '')
  }
  const pieces: Pieces = []
  let text = ''
  const whole = prose(summary.slice(0, TEXT_MAX).replace(INNER_CITES, ''))
  let from = 0
  for (const found of whole.matchAll(ADDRESS)) {
    const [all, label, target, alone] = found
    text += whole.slice(from, found.index)
    from = found.index + all.length
    text += /^\s*\p{Nd}{1,4}\s*$/u.test(label ?? '') ? ' ' : `${label ?? ''} `
    const page = pageAt(target ?? alone!)
    const end = endOf(alone ?? '')
    if (page) {
      pieces.push({ text: tidy(text), cites: [page] })
      text = end
    } else text += end
  }
  text += whole.slice(from)
  if (text.trim() !== '') pieces.push({ text: tidy(text), cites: [] })
  return pieces
}
/** A space for all that goes, so that what stood before and after it can't become an address or a number together. */
const tidy = (text: string) =>
  text
    .replace(ALONE, (address) => ` ${endOf(address)}`)
    .replaceAll('://', ': ')
    .replace(/\(\s{0,9}\)/g, ' ')
    .replace(NUMBERED, ' ')
    // Marks within marks leave one that is open.
    .replace(/[[【［\s^]+/g, (run: string, at: number, all: string) =>
      /\p{Nd}/u.test(all.charAt(at + run.length)) ? run.replace(/[[【［^]/g, ' ') : run,
    )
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
