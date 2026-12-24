import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// What a click does, by the page's own word for it. A button does what it says, so its whole label counts. A link or a tab leads
// somewhere, so it counts only when it begins like an order: "Buy now", not "Order history".

/** A button that buys, in other languages than English. One word is enough: a button too many that is refused costs a click. */
const BUYS_ELSEWHERE =
  /kaufen|bestellen|kostenpflichtig|zahlungspflichtig|jetzt buchen|bezahlen|acheter|commander|payer|valider (?:la|ma|votre) commande|compra|pagar|pedido(?!s)|acquist|ordina ora|paga ora|kopen|koop nu|betalen|afrekenen|(?<!\p{L})köp(?!\p{L})|betala|kupuj|zamawiam|zapłać|купить|оплатить|заказать|satın al|öde|beli sekarang|bayar|mua ngay|thanh toán|ซื้อ|ชำระเงิน|购买|購買|下单|下單|付款|支付|结账|結帳|購入|注文|支払|구매|결제|주문/iu
/** "My orders": what was bought, not buying. */
const MINE_ELSEWHERE = /^(?:meus?|minhas?|mis?|mes|meine?|mijn|mina|i miei|le mie)\s/iu

/** An amount with its currency, wherever it stands. */
const PRICE =
  /(?:\p{Sc}|\b(?:usd|eur|gbp|chf|sek|nok|dkk|pln|jpy|cad|aud|kr|zł|rs|r)\b)\s*\d[\d.,'\u00a0]*|\d[\d.,'\u00a0]*\s*(?:\p{Sc}|(?:usd|eur|gbp|chf|sek|nok|dkk|pln|jpy|cad|aud|kr|zł)(?!\p{L}))/giu

/** Whole labels that only sound like a deed. "Cancel order" isn't one of them. */
const ORDINARY = [
  /^(?:no )?cancel(?: and (?:go back|close)| edit(?:ing)?| search| selection| upload| reply)?$/,
  /^(?:close|back|go back)$/,
  /^clear(?: (?:all|search|selection|(?:all )?(?:the |my )?filters?))?$/,
  /^(?:i )?forgot(?:ten)? (?:your |my )?password$/,
  /^book (?:a|your|my) (?:free |live )?demo$/,
  /^(?:(?:view|see|show|all|your|my) )*(?:order|payment) (?:status|history|details|methods?|options|summary)$/,
  /^(?:(?:view|see|show|all|your|my) )*(?:orders|payments|release notes)$/,
  /^subscribe to (?:our |the |this )?newsletter$/,
]

const DELETES = /^(?:delete|remove|erase|unsubscribe)\b|^cancel (?:my |your |the |this )?(?:subscription|order|booking|reservation|membership|plan|account)\b/ // prettier-ignore
const CANCELS_ORDER = /^cancel (?:my |your |the |this )?(?:order|booking|reservation)$/
/** How a link has to begin, or be as a whole, to be more than a way to somewhere. */
const ORDERS: readonly (readonly [Kind, RegExp])[] = [
  ['delete', DELETES],
  [
    'buy',
    /^(?:buy|order|book|purchase|reserve|subscribe|checkout|check out)(?: it| them| this)? now\b|^(?:buy|purchase)$|^(?:place|submit|confirm|complete) (?:my |your |the |this )?(?:order|purchase|booking)\b/,
  ],
  [
    'money',
    /^(?:pay|withdraw|transfer|donate)(?: it| this)? now\b|^(?:pay|withdraw)$|^pay (?:with|by) |^(?:make|confirm) (?:a |my |your |the |this )?payment\b/,
  ],
  ['send', /^send(?: it)?(?: now)?$/],
  ['publish', /^(?:publish|deploy)(?: it)?(?: now)?$/],
]

/** `target`: the element as the page was read (`targetOf`). Empty: a click like any other. */
export function kindsOfClick(target: string): Kind[] {
  const [, what = '', label = ''] = /^([^“]*)“(.*)”$/s.exec(target) ?? []
  const words = wordsOf(label.replace(PRICE, ' ')).filter((word) => !/^\d+$/.test(word))
  const said = words.join(' ')
  if (/^(?:link|tab)\b/.test(what))
    return ORDERS.filter(([, begins]) => begins.test(said)).map(([kind]) => kind)
  const isButton = what.startsWith('button')
  if (isButton && ORDINARY.some((whole) => whole.test(said))) return []
  // What is chosen or filled in does nothing yet; a long text there is something to read.
  if (!isButton && words.length > 5) return []
  const kinds = new Set(kindsOfWords(words))
  if (DELETES.test(said)) kinds.add('delete')
  if (CANCELS_ORDER.test(said)) kinds.delete('buy')
  if (isButton && BUYS_ELSEWHERE.test(label) && !MINE_ELSEWHERE.test(label.trim())) kinds.add('buy')
  return [...kinds].filter((kind) => kind !== 'read' && kind !== 'draft')
}
