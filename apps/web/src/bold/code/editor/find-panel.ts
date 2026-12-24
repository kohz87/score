import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  setSearchQuery,
  type SearchQuery,
} from '@codemirror/search'
import { StateEffect } from '@codemirror/state'
import { EditorView, runScopeHandlers, type Panel, type ViewUpdate } from '@codemirror/view'
import { COUNTED, hitsIn, hitWords, queryOf, type Hit } from './find-hits.ts'
import { createTrials } from './slow-pattern.ts'
import './code-find.css'

// Find and replace over the text of a file (RT.U4-13). The editor's own search does the work; this is its look, its words, the
// count, and the check that an expression comes to an end.

/** Opens or closes the row to replace. */
export const showReplace = StateEffect.define<boolean>()
const COUNT_AFTER_MS = 120

function make<Name extends keyof HTMLElementTagNameMap>(
  name: Name,
  className: string,
  attributes: Record<string, string> = {},
): HTMLElementTagNameMap[Name] {
  const element = document.createElement(name)
  element.className = className
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
  return element
}
function button(label: string, text: string, press: () => void, className = 'code-find-button') {
  const one = make('button', className, { type: 'button' })
  one.textContent = text
  if (text !== label) {
    one.title = label
    one.setAttribute('aria-label', label)
  }
  one.onclick = press
  return one
}
const field = (label: string) =>
  make('input', 'code-find-field', {
    ...{ type: 'text', placeholder: label, 'aria-label': label, autocomplete: 'off' },
    ...{ spellcheck: 'false', autocapitalize: 'off', enterkeyhint: 'search' },
  })

export function findPanel(view: EditorView): Panel {
  const trials = createTrials()
  const dom = make('div', 'code-find', { role: 'search', 'aria-label': 'Find in this file' })
  const wanted = field('Find')
  wanted.setAttribute('main-field', 'true')
  const instead = field('Replace with')
  const state = make('span', 'code-find-state', { role: 'status' })
  const toggle = (label: string, text: string) => {
    const one = button(label, text, () => {
      one.setAttribute('aria-pressed', String(one.getAttribute('aria-pressed') !== 'true'))
      void ask()
    })
    one.classList.add('code-find-toggle')
    one.setAttribute('aria-pressed', 'false')
    return one
  }
  const isOn = (one: HTMLElement) => one.getAttribute('aria-pressed') === 'true'
  const [matchCase, wholeWord, regexp] = [
    toggle('Match case', 'Aa'),
    toggle('Whole word', 'ab'),
    toggle('Regular expression', '.*'),
  ]
  wholeWord.classList.add('code-find-word')

  const more = button('Replace', '', () => setReplace(Boolean(second.hidden)), 'code-find-button')
  more.append(make('span', 'code-turn'))
  const second = make('div', 'code-find-row')
  const step = (go: typeof findNext) => () => {
    go(view)
    count()
  }
  const replaced = (go: typeof replaceNext) => () => {
    const before = hits.length
    if (!getSearchQuery(view.state).valid) return
    // What stands in the second field is known only now.
    put(queryNow())
    if (go !== replaceAll) step(go)()
    else if (go(view)) state.textContent = before > COUNTED ? 'Replaced all' : `Replaced ${before}`
  }
  const first = make('div', 'code-find-row')
  const toggles = make('span', 'code-find-toggles')
  toggles.append(matchCase, wholeWord, regexp)
  const close = button('Close', '×', () => closeSearchPanel(view))
  close.classList.add('code-find-close')
  first.append(
    ...[more, wanted, toggles, state],
    ...[button('Previous hit', '↑', step(findPrevious)), button('Next hit', '↓', step(findNext))],
    close,
  )
  second.append(
    instead,
    button('Replace', 'Replace', replaced(replaceNext), 'code-pill'),
    button('Replace all', 'Replace all', replaced(replaceAll), 'code-pill'),
  )
  dom.append(first, second)

  function setReplace(shown: boolean) {
    second.hidden = !shown
    more.setAttribute('aria-expanded', String(shown))
    more.firstElementChild!.toggleAttribute('data-open', shown)
  }
  function lock() {
    more.hidden = view.state.readOnly
    if (more.hidden) setReplace(false)
  }

  const queryNow = (search = wanted.value) =>
    queryOf({
      ...{ search, replace: instead.value, regexp: isOn(regexp) },
      ...{ matchCase: isOn(matchCase), wholeWord: isOn(wholeWord) },
    })
  /** From here the first hit is looked for while one types, so that the text doesn't run away. */
  let start = view.state.selection.main.from
  let asked = 0
  /** What is in the fields goes to the editor, an expression only once it was seen to come to an end. */
  async function ask(jump = true) {
    const mine = ++asked
    const query = queryNow()
    if (query.search === '' || !query.valid) {
      trials.end()
      put(queryNow(''))
      state.textContent = query.search === '' ? '' : 'Not a whole expression'
      return
    }
    if (query.regexp) {
      state.textContent = 'Searching…'
      const text = view.state.doc.toString()
      const quick = await trials.isQuick({ text, pattern: query.search, ignoreCase: !query.caseSensitive }) // prettier-ignore
      if (mine !== asked) return
      if (!quick) {
        put(queryNow(''))
        state.textContent = 'This expression takes too long'
        return
      }
    }
    put(query)
    if (!jump) return count()
    const next = query.getCursor(view.state, Math.min(start, view.state.doc.length)).next()
    const hit = next.done ? hits[0] : next.value
    if (hit)
      view.dispatch({
        selection: { anchor: hit.from, head: hit.to },
        effects: EditorView.scrollIntoView(hit.from, { y: 'center' }),
        userEvent: 'select.search',
      })
    count()
  }
  let hits: Hit[] = []
  let own = false
  function put(query: SearchQuery) {
    own = true
    view.dispatch({ effects: setSearchQuery.of(query) })
    own = false
    hits = query.valid ? hitsIn(view.state, query) : []
  }
  const count = () => {
    if (getSearchQuery(view.state).valid)
      state.textContent = hitWords(hits, view.state.selection.main)
  }
  let timer: number | undefined

  wanted.oninput = () => void ask()
  dom.onkeydown = (event) => {
    if (runScopeHandlers(view, event, 'search-panel')) event.preventDefault()
    else if (event.key === 'Enter' && event.target === wanted) {
      event.preventDefault()
      step(event.shiftKey ? findPrevious : findNext)()
    } else if (event.key === 'Enter' && event.target === instead) {
      event.preventDefault()
      replaced(replaceNext)()
    }
  }
  function show(query: SearchQuery) {
    wanted.value = query.search
    instead.value = query.replace
    matchCase.setAttribute('aria-pressed', String(query.caseSensitive))
    wholeWord.setAttribute('aria-pressed', String(query.wholeWord))
    regexp.setAttribute('aria-pressed', String(query.regexp))
  }
  show(getSearchQuery(view.state))
  setReplace(false)
  lock()
  return {
    dom,
    top: true,
    mount() {
      wanted.focus()
      wanted.select()
      // Not in the middle of the change that opens this. The text stays where the person was reading.
      queueMicrotask(() => void ask(false))
    },
    update(update: ViewUpdate) {
      for (const { effects } of update.transactions)
        for (const effect of effects) {
          if (effect.is(showReplace)) setReplace(effect.value)
          if (effect.is(setSearchQuery) && !own) {
            show(effect.value)
            start = update.state.selection.main.from
            // Not in the middle of this change.
            queueMicrotask(() => void ask(false))
          }
        }
      if (update.startState.readOnly !== update.state.readOnly) lock()
      if (update.docChanged) {
        window.clearTimeout(timer)
        const said = update.transactions.some((one) => one.isUserEvent('input.replace.all'))
        timer = window.setTimeout(() => {
          const query = getSearchQuery(view.state)
          hits = query.valid ? hitsIn(view.state, query) : []
          if (!said) count()
        }, COUNT_AFTER_MS)
      } else if (update.selectionSet && dom.isConnected) {
        const { from, to } = update.state.selection.main
        if (!dom.contains(document.activeElement)) start = from
        if (hits.length > 0) state.textContent = hitWords(hits, { from, to })
      }
    },
    destroy() {
      asked += 1
      window.clearTimeout(timer)
      trials.end()
    },
  }
}
