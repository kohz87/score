import { z } from 'zod'
import { DESKTOP_INPUTS, DESKTOP_WORDS, type DesktopAction, type DesktopDoes } from '../../../desks/desktop/actions.ts' // prettier-ignore

// The tools of a Score agent for its Linux desktop (decision 263). Each is one action, and its name says which.

type Does = DesktopDoes | 'close'
export type DesktopTool = `desktop_${Does}`
const INPUTS: Record<Does, z.ZodType> = { ...DESKTOP_INPUTS, close: z.strictObject({}) }
const WORDS: Record<Does, string> = {
  ...DESKTOP_WORDS,
  look: `${DESKTOP_WORDS.look} A person can watch, and take over.`,
  close: 'Turns your desktop off when you no longer need it. All that is open there is lost.',
}

/** The schemas a model is sent are made from these (`tool-specs.ts`). In the order they are sent. */
export const DESKTOP_ARGUMENTS = Object.fromEntries(
  Object.entries(INPUTS).map(([does, input]) => [`desktop_${does}`, input]),
) as Record<DesktopTool, z.ZodType>
export const DESKTOP_DESCRIPTIONS = Object.entries(WORDS).map(
  ([does, words]) => [`desktop_${does}` as DesktopTool, words] as const,
)
export const isDesktopTool = (name: string): name is DesktopTool =>
  Object.hasOwn(DESKTOP_ARGUMENTS, name)

/** `args` have passed the schema of `name`. */
export const desktopCall = (name: DesktopTool, args: unknown) => ({
  tool: 'desktop' as const,
  action: { do: name.slice('desktop_'.length), ...(args as object) } as
    DesktopAction | { do: 'close' },
})
