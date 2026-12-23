import { z } from 'zod'
import { hostKeyOf } from './host-key.ts'
import { BROWSER_KEYS, type BrowserAction, type BrowserNow, type CheckedCall } from './types.ts'

// The five browser tools of a model become one kind of call here. What an element is called, and on which site it stands,
// comes from Score's own last reading of the page: the model names only a number.

const TEXT_MAX = 2000
const SCROLL_MAX = 10_000
const URL_MAX_BYTES = 4096

const ref = z
  .string({ error: 'must be text' })
  .regex(/^e[0-9]{1,9}$/, { error: 'must be a number of the last browser_read, like e12' })
const by = z
  .int({ error: `must be a whole number from -${SCROLL_MAX} to ${SCROLL_MAX}` })
  .min(-SCROLL_MAX)
  .max(SCROLL_MAX)

/** The schemas a model is sent are made from these (`tool-specs.ts`). */
export const BROWSER_ARGUMENTS = {
  browser_open: z.strictObject({
    url: z
      .string({ error: 'must be text' })
      .refine((url) => Buffer.byteLength(url) <= URL_MAX_BYTES && hostKeyOf(url) !== null, {
        error: 'must be a whole http or https address of at most 4096 bytes',
      }),
    shared: z.boolean({ error: 'must be true or false' }).default(false),
  }),
  browser_read: z.strictObject({}),
  browser_look: z.strictObject({}),
  browser_act: z.strictObject({
    do: z.enum(['click', 'type', 'key', 'scroll', 'back'], {
      error: 'must be click, type, key, scroll or back',
    }),
    ref: ref.optional(),
    text: z
      .string({ error: 'must be text' })
      .refine((text) => text !== '' && [...text].length <= TEXT_MAX, {
        error: `must be 1 to ${TEXT_MAX} characters long`,
      })
      .optional(),
    enter: z.boolean({ error: 'must be true or false' }).optional(),
    key: z.enum(BROWSER_KEYS, { error: `must be one of ${BROWSER_KEYS.join(', ')}` }).optional(),
    by: by.optional(),
  }),
  browser_close: z.strictObject({}),
}
export type BrowserTool = keyof typeof BROWSER_ARGUMENTS
export const isBrowserTool = (name: string): name is BrowserTool =>
  Object.hasOwn(BROWSER_ARGUMENTS, name)

type Act = z.infer<typeof BROWSER_ARGUMENTS.browser_act>
type Field = Exclude<keyof Act, 'do'>
/** What each action takes: `true` is needed, `false` may be there. */
const FIELDS: Record<Act['do'], Partial<Record<Field, boolean>>> = {
  click: { ref: true },
  type: { ref: true, text: true, enter: false },
  key: { key: true },
  scroll: { by: true },
  back: {},
}

type Answer =
  { ok: true; call: Extract<CheckedCall, { tool: 'browser' }> } | { ok: false; text: string }
const no = (text: string): Answer => ({ ok: false, text })
export const UNKNOWN_REF =
  'The last browser_read has no such element, or the page has changed since. Read the page again.'

/** `args` have passed the schema of `name`. `now`: the browser this session uses; null when it can have none. */
export function browserCall(name: BrowserTool, args: unknown, now: BrowserNow | null): Answer {
  const { desk, site } = now ?? { desk: 'own' as const, site: null }
  const call = (action: BrowserAction, at = site ?? ''): Answer => ({
    ok: true,
    call: { tool: 'browser', desk, action, site: at },
  })
  switch (name) {
    case 'browser_open': {
      const { url, shared } = args as z.infer<typeof BROWSER_ARGUMENTS.browser_open>
      const opened: Answer = call({ do: 'open', url }, hostKeyOf(url)!)
      return opened.ok
        ? { ok: true, call: { ...opened.call, desk: shared ? 'shared' : 'own' } }
        : opened
    }
    case 'browser_read':
      return call({ do: 'read' })
    case 'browser_look':
      return call({ do: 'look' })
    case 'browser_close':
      return call({ do: 'close' })
    case 'browser_act':
      return act(args as Act, now, call)
  }
}

function act(
  given: Act,
  now: BrowserNow | null,
  call: (action: BrowserAction, at?: string) => Answer,
): Answer {
  const fields = FIELDS[given.do]
  for (const field of ['ref', 'text', 'enter', 'key', 'by'] as const) {
    if (given[field] === undefined ? fields[field] === true : fields[field] === undefined)
      return no(
        fields[field] === undefined
          ? `\`${field}\` doesn't belong to ${given.do}.`
          : `\`${field}\` is needed to ${given.do}.`,
      )
  }
  if (given.do === 'back') return call({ do: 'back' })
  if (given.do === 'scroll') return call({ do: 'scroll', by: given.by! })
  if (given.do === 'key') return call({ do: 'key', key: given.key! })
  const element = now?.element(given.ref!) ?? null
  if (!element) return no(UNKNOWN_REF)
  const { site, target } = element
  const named = { ref: given.ref!, target }
  if (given.do === 'click') return call({ do: 'click', ...named }, site)
  const typed = { text: given.text!, enter: given.enter ?? false, replaces: element.holds }
  return call({ do: 'type', ...named, ...typed }, site)
}
