import {
  CODING_INSTRUCTIONS_MAX,
  PROFILE_TEXT_MAX_BYTES,
  type CopyBlocker,
  type CopyItem,
} from '@score/contract'
import { itemOf } from './plan-items.ts'
import { soulHash } from './standard-texts.ts'

/** What a role can hold (contract, section 23). */
export const ROLE_MAX = 200

export interface PlannedTexts {
  role: string
  persona: string
  instructions: string
}

/** The one text a coding program gets, as `oneText` makes it of a stored profile. */
export const joinedText = ({ persona, instructions }: Omit<PlannedTexts, 'role'>): string =>
  [persona, instructions].filter((text) => text.trim() !== '').join('\n\n')

/** Where the role ends: between two words if there is a place, and never inside a character. */
function cutRole(text: string): { role: string; rest: string } {
  if (text.length <= ROLE_MAX) return { role: text, rest: '' }
  const head = text.slice(0, ROLE_MAX + 1)
  const space = head.search(/\s\S*$/)
  const inside = /[\uD800-\uDBFF]/.test(text[ROLE_MAX - 1]!) ? ROLE_MAX - 1 : ROLE_MAX
  const at = space > 0 ? space : inside
  return { role: text.slice(0, at).trimEnd(), rest: text.slice(at).trim() }
}

/** Role, Persona and Instructions, and what of them is too long for the engine. */
export function planTexts(
  found: { role: string; soul: string | null; agents: string | null },
  coding: boolean,
  standardSouls: ReadonlySet<string>,
): {
  texts: PlannedTexts
  items: { role: CopyItem[]; persona: CopyItem[]; instructions: CopyItem[] }
  tooLong: CopyBlocker[]
} {
  const items = {
    role: [] as CopyItem[],
    persona: [] as CopyItem[],
    instructions: [] as CopyItem[],
  }
  const { role, rest } = cutRole(found.role.trim())
  if (role !== '')
    items.role.push(
      rest === ''
        ? itemOf({ id: 'role', label: 'Role', text: role }, 'copied')
        : itemOf({ id: 'role', label: 'Role', text: found.role.trim() }, 'changed', [
            `A role has at most ${ROLE_MAX} characters. The rest is on top of Instructions.`,
          ]),
    )

  let persona = found.soul ?? ''
  if (persona.trim() === '') persona = ''
  else if (standardSouls.has(soulHash(persona))) {
    items.persona.push(
      itemOf({ id: 'persona', label: 'SOUL.md', text: persona }, 'left', [
        'Hermes’ standard text.',
      ]),
    )
    persona = ''
  } else items.persona.push(itemOf({ id: 'persona', label: 'SOUL.md', text: persona }, 'copied'))

  const own = found.agents?.trim() ? found.agents : ''
  const instructions = [rest, own].filter((text) => text !== '').join('\n\n')
  if (instructions !== '')
    items.instructions.push(
      itemOf(
        {
          id: 'instructions',
          label: own === '' ? 'Instructions' : 'AGENTS.md',
          text: instructions,
        },
        rest === '' ? 'copied' : 'changed',
        [rest === '' ? null : 'The rest of the role is on top.'],
      ),
    )

  const texts = { role, persona, instructions }
  return { texts, items, tooLong: tooLongFor(texts, coding) }
}

/** Nothing is ever cut to fit: the person shortens it. */
export function tooLongFor(texts: PlannedTexts, coding: boolean): CopyBlocker[] {
  if (coding) {
    const bytes = Buffer.byteLength(joinedText(texts))
    return bytes <= CODING_INSTRUCTIONS_MAX
      ? []
      : [
          {
            kind: 'hermes_part',
            id: 'instructions',
            label: `Persona and Instructions are ${bytes} bytes together. Codex takes ${CODING_INSTRUCTIONS_MAX} at most, so shorten them in Hermes first.`,
          },
        ]
  }
  return (['persona', 'instructions'] as const).flatMap((part): CopyBlocker[] => {
    const bytes = Buffer.byteLength(texts[part])
    const name = part === 'persona' ? 'Persona is' : 'Instructions are'
    return bytes <= PROFILE_TEXT_MAX_BYTES
      ? []
      : [
          {
            kind: 'hermes_part',
            id: part,
            label: `${name} ${bytes} bytes. Score takes ${PROFILE_TEXT_MAX_BYTES} at most, so shorten the text in Hermes first.`,
          },
        ]
  })
}
