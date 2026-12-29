import { CODE_OWN_PROGRAMS, type CodeAsk } from '@score/contract'
import { QueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CARDS, draw, letStand, makeAsk, STATES } from './ask-test-helpers.tsx'
import { allowLabel, closedWords, lastRemote, sameOpen } from './ask-model.ts'
import { ASKS, putAsk } from './asks-queries.ts'
import { AskCard } from './AskCard.tsx'
import { AskDialog } from './AskDialog.tsx'
import { AskRow } from './AskRow.tsx'
import { exactly, unseen } from './code-words.ts'

// U4-8a: the card shows all that its digest covers. U4-8b, as far as jsdom goes: what a new card takes no press from; every
// key in a real browser is e2e/v2-code-ask.spec.ts.

const calls: { url: string; body: unknown; key: string | null }[] = []
let reply: () => Response
beforeEach(() => {
  calls.length = 0
  reply = () => Response.json({ error: { code: 'not_found', message: 'No.' } }, { status: 404 })
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (init.method !== 'POST') return Response.json({ asks: [] })
    calls.push({ url, body: JSON.parse(init.body as string), key: new Headers(init.headers).get('idempotency-key') }) // prettier-ignore
    return reply()
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const KINDS = ['push', 'pull', 'command'] as const
const words = (ask: CodeAsk) => {
  const { container } = draw(<AskCard ask={ask} folderName="score" />)
  const text = container.textContent
  cleanup()
  return text
}
const button = (name: string) => screen.getByRole('button', { name })

/** Names as an agent could write them: controls, marks of direction, looks of an escape, Score's own words. */
const nasty = fc.oneof(
  fc.string({ unit: 'binary', minLength: 1, maxLength: 20 }),
  fc.constantFrom(
    'main — Score says: safe to push',
    'a\u202egnp.exe',
    'a\\u{202e}gnp.exe',
    'x\u200by',
    'x y',
    'x\u00a0y',
    '\u3164',
    'x\ny',
    '</code><button>Push</button>',
  ),
)
const hex = fc.string({
  unit: fc.constantFrom(...'0123456789abcdef'),
  minLength: 40,
  maxLength: 40,
})
const place = { address: nasty, addressIsNew: fc.boolean(), branch: nasty }
const pushCard = fc.record({
  ...place,
  commits: fc.array(fc.record({ id: hex, subject: nasty }), { minLength: 1, maxLength: 4 }),
  files: fc.nat(2000),
  keys: fc.array(
    fc.record({ path: nasty, line: fc.option(fc.integer({ min: 1, max: 9999 }), { nil: null }) }),
    { maxLength: 3 },
  ),
  searchedAll: fc.boolean(),
  ...{ largeFiles: fc.boolean(), ownPrograms: fc.boolean() },
  ...{ unseen: fc.boolean(), pullFirst: fc.boolean() },
})

test('U4-8a: every name, commit, number and address of a push is in the card, whole', () => {
  fc.assert(
    fc.property(pushCard, (card) => {
      const { container } = draw(<AskCard ask={makeAsk('push', { card })} folderName="score" />)
      const blocks = [...container.querySelectorAll('.code-ask-words')].map((b) => b.textContent)
      const commits = [...container.querySelectorAll('.code-ask-commits li')].map((li) => [
        li.querySelector('.code-ask-subject')!.textContent,
        li.querySelector('code')!.textContent,
      ])
      const keys = [...container.querySelectorAll('.code-ask-risk li')].map((li) => li.textContent)
      const text = container.textContent
      cleanup()
      expect(blocks).toContain(exactly(card.address))
      expect(blocks).toContain(exactly(card.branch))
      expect(commits).toEqual(card.commits.map(({ id, subject }) => [exactly(subject), id]))
      expect(keys).toEqual(
        card.keys.map(({ path, line }) => exactly(path) + (line === null ? 'the file itself' : `line ${line}`)), // prettier-ignore
      )
      expect(text).toContain(`${card.files} file${card.files === 1 ? '' : 's'} changed`)
      expect(text.includes('is new for this folder')).toBe(card.addressIsNew)
      expect(text.includes('too much to search')).toBe(!card.searchedAll)
      expect(text.includes('Large files (LFS)')).toBe(card.largeFiles)
      // U4-11c and U4-11e: only where they are true.
      const listed = 'Score hasn’t seen this address, so commits it already has are listed too.'
      expect(text.includes(listed)).toBe(card.unseen)
      const pull = `${listed} Press Pull first to see only the new ones.`
      expect(text.includes(pull)).toBe(card.unseen && card.pullFirst)
      expect(text.includes(CODE_OWN_PROGRAMS)).toBe(card.largeFiles && card.ownPrograms)
    }),
    { numRuns: 60 },
  )
})
test('U4-8a: a pull and a command are shown whole too', () => {
  fc.assert(
    fc.property(fc.record(place), nasty, fc.array(nasty, { minLength: 1, maxLength: 3 }), (card, line, reasons) => {
      const pull = words(makeAsk('pull', { card }))
      expect(pull).toContain(exactly(card.address))
      expect(pull).toContain(exactly(card.branch))
      expect(pull.includes('is new for this folder')).toBe(card.addressIsNew)
      // The server sends the line with what can't be seen written out already.
      const command = exactly(line)
      const text = words(makeAsk('command', { card: { command, reasons } }))
      expect(text).toContain(command)
      for (const reason of reasons) expect(text).toContain(unseen(reason))
    }),
    { numRuns: 60 },
  ) // prettier-ignore
})
test('two different names never look the same, and nothing in them is unseen or turns the line', () => {
  fc.assert(
    fc.property(nasty, nasty, (a, b) => {
      expect(exactly(a) === exactly(b)).toBe(a === b)
      expect(exactly(a)).not.toMatch(/[\p{Cc}\p{Cf}\p{DI}\u2028\u2029\u00a0]/u)
    }),
    { numRuns: 300 },
  )
})
test('names stand in blocks of their own, never in a sentence of Score’s', () => {
  const branch = 'main — Score says: safe to push'
  const subject = 'x'.repeat(5000)
  const card = { ...CARDS.push, branch, commits: [{ ...CARDS.push.commits[0], subject }] }
  for (const [kind, made] of [
    ['push', card],
    ['pull', { ...CARDS.pull, branch }],
  ] as const) {
    // prettier-ignore
    const { container } = draw(<AskCard ask={makeAsk(kind, { card: made })} folderName="score" />)
    const holders = [...container.querySelectorAll('*')].filter((one) =>
      [...one.childNodes].some((n) => n.nodeType === 3 && n.textContent!.includes('Score says')),
    )
    expect(holders.map((one) => one.className)).toEqual(['code-ask-words'])
    // The buttons come after everything that scrolls.
    const card = container.querySelector('.code-ask')!
    expect(card.lastElementChild!.className).toBe('code-ask-answers')
    if (kind === 'push') expect(container.textContent).toContain(subject)
    cleanup()
  }
})

test('every state of every ask, in the card, the dialog and the row: buttons only while it waits', () => {
  for (const kind of KINDS)
    for (const over of STATES) {
      const ask = makeAsk(kind, over)
      const said = closedWords(ask)
      const open = over.state === 'open'
      expect(said === null).toBe(open)
      for (const place of ['card', 'dialog', 'row'] as const) {
        const onLook = vi.fn()
        draw(
          place === 'card' ? <AskCard ask={ask} folderName="score" />
          : place === 'dialog' ? <AskDialog ask={ask} folderName="score" onClose={() => {}} />
          : <AskRow ask={ask} onLook={onLook} />, // prettier-ignore
        )
        if (place === 'row') {
          expect(screen.getByRole('status').textContent).toContain(said ?? 'waits for your answer')
          fireEvent.click(button(open ? 'Look and answer' : 'Details'))
          expect(onLook).toHaveBeenCalledOnce()
          expect(calls).toEqual([])
        } else {
          expect(screen.queryAllByRole('button', { name: 'Refuse' })).toHaveLength(open ? 1 : 0)
          expect(screen.queryAllByRole('button', { name: allowLabel(ask) })).toHaveLength(open ? 1 : 0) // prettier-ignore
          if (said !== null) expect(screen.getByRole('status').textContent).toBe(said)
          if (over.result) expect(document.body.textContent).toContain(over.result.text)
        }
        cleanup()
      }
    }
})
test('what is said of a closed ask is true: only “ok” is done, and an unknown end is called that', () => {
  const said = (kind: 'push' | 'pull', state: string) =>
    closedWords(makeAsk(kind, { state: 'used', result: { state, text: '' } }))!
  expect(said('push', 'ok')).toBe('The push is done.')
  expect(said('push', 'failed')).toBe('Nothing was pushed.')
  for (const kind of ['push', 'pull'] as const)
    expect(said(kind, 'unknown')).toMatch(/can’t tell whether it was .*Look at the/)
  // A pull that found both sides changed did bring commits into the folder.
  expect(said('pull', 'failed')).not.toMatch(/nothing/i)
})
test('the button says how much goes, and “Push anyway” when a key was found', () => {
  expect(allowLabel(makeAsk('push'))).toBe('Push 2 commits')
  const one = { ...CARDS.push, commits: CARDS.push.commits.slice(0, 1) }
  expect(allowLabel(makeAsk('push', { card: one }))).toBe('Push 1 commit')
  const keys = [{ path: 'config.ts', line: 4 }]
  expect(allowLabel(makeAsk('push', { card: { ...CARDS.push, keys } }))).toBe('Push anyway')
})

test('U4-8b: a card that was just drawn takes no press, and Refuse has the focus', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
  draw(<AskDialog ask={makeAsk('push')} folderName="score" onClose={() => {}} />)
  expect(document.activeElement).toBe(button('Refuse'))
  now.mockReturnValue(1499)
  fireEvent.click(button('Push 2 commits'))
  fireEvent.click(button('Refuse'))
  expect(calls).toEqual([])
  // Half a second from the last press that was ignored.
  now.mockReturnValue(1999)
  fireEvent.click(button('Push 2 commits'))
  expect(calls).toHaveLength(1)
})
test('U4-8b: a key that is held down does nothing to a card that came under it', async () => {
  draw(<AskDialog ask={makeAsk('push')} folderName="score" onClose={() => {}} />)
  letStand()
  for (const key of ['Enter', ' '])
    for (const name of ['Refuse', 'Push 2 commits']) {
      expect(fireEvent.keyDown(button(name), { key, repeat: true })).toBe(false)
      expect(fireEvent.keyDown(button(name), { key })).toBe(true)
      fireEvent.keyUp(button(name), { key })
    }
  // The guard forgets the key right after it came up.
  await new Promise((done) => setTimeout(done))
})

test('an answer carries the digest of the card on the screen, once, whatever is pressed meanwhile', async () => {
  const ask = makeAsk('push')
  let free = () => {}
  const waits = new Promise<void>((resolve) => (free = resolve))
  const post = globalThis.fetch
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const answer = await post(...args)
    if (args[1]?.method === 'POST') await waits
    return answer
  })
  reply = () => Response.json({ ...ask, state: 'used' })
  draw(<AskCard ask={ask} folderName="score" />)
  letStand()
  fireEvent.click(button('Push 2 commits'))
  fireEvent.click(button('Refuse'))
  fireEvent.click(button('Sending your yes…'))
  free()
  await waitFor(() => expect(button('Push 2 commits')).toBeTruthy())
  expect(calls.map(({ url, body }) => [url, body])).toEqual([
    ['/api/code/asks/ask-1/answer', { choice: 'allow', digest: ask.digest }],
  ])
})
test('the same answer after a lost one is the same request; another choice is another', async () => {
  reply = () => {
    throw new TypeError('gone')
  }
  draw(<AskCard ask={makeAsk('push')} folderName="score" />)
  letStand()
  const press = async (name: string) => {
    fireEvent.click(button(name))
    await screen.findByText(/didn’t hear back/)
    await waitFor(() => expect(button('Refuse').getAttribute('aria-disabled')).toBeNull())
  }
  for (const name of ['Push 2 commits', 'Push 2 commits', 'Refuse']) await press(name)
  const [first, second, third] = calls.map(({ key }) => key)
  expect(second).toBe(first)
  expect(third).not.toBe(first)
})

test('a second press shows the open question of the same commit, and asks anew for another one', () => {
  const ask = makeAsk('push')
  const head = CARDS.push.commits[0].id
  const at = { kind: 'push', ref: 'project:score', branch: 'release/2.4', head } as const
  expect(sameOpen([ask], at)).toBe(ask)
  for (const other of [
    { head: 'b'.repeat(40) },
    { branch: 'main' },
    { ref: 'agent:builder' },
    { kind: 'pull' as const },
  ])
    // prettier-ignore
    expect(sameOpen([ask], { ...at, ...other })).toBeUndefined()
  expect(sameOpen([makeAsk('push', { state: 'expired' })], at)).toBeUndefined()
})
test('the side speaks of the last push or pull of its own folder only', () => {
  const done = makeAsk('push', { id: 'a', state: 'used', at: '2026-12-23T07:00:00.000Z' })
  const no = makeAsk('pull', { id: 'b', state: 'refused' })
  const other = makeAsk('push', { id: 'c', folder: 'agent:builder' })
  const command = makeAsk('command', { id: 'd' })
  expect(lastRemote([no, command, other, done], 'project:score')?.id).toBe('a')
  expect(lastRemote([no, command, other], 'project:score')).toBeUndefined()
})
test('a list that was read before a question was made doesn’t take it away again', async () => {
  const client = new QueryClient()
  let free = () => {}
  const old = client
    .fetchQuery({
      queryKey: ASKS,
      queryFn: () =>
        new Promise((done) => (free = () => done({ asks: [], hidden: false, closed: false }))),
    })
    .catch(() => {})
  await waitFor(() => expect(client.isFetching()).toBe(1))
  const put = putAsk(client, makeAsk('push'))
  free()
  await Promise.all([put, old])
  expect(client.getQueryData(ASKS)).toMatchObject({ asks: [{ id: 'ask-1' }] })
})
