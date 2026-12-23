import type { CopyItem } from '@score/contract'
import { parseSkill, SKILL_FILE, type ParsedSkill, type SkillFile } from '../skills/parse.ts'
import { hashOf, idMaker, itemOf, KEY_REMOVED, keyRemovedFrom } from './plan-items.ts'

export interface FoundSkill {
  name: string
  builtin: boolean
  files: SkillFile[]
  left: { path: string; why: string }[]
}
export interface PlannedSkill {
  id: string
  skill: ParsedSkill
}

const NAME_MAX = 64
const HEAD = /^(\uFEFF?---[ \t]*\r?\n)([^]*?\r?\n)(?=---[ \t]*(?:\r?\n|$))/

/** The skill under another name, which its `SKILL.md` has to say too; null when that can't be written there. */
function renamed(skill: ParsedSkill, name: string): ParsedSkill | null {
  const files = skill.files.map((file) =>
    file.path !== SKILL_FILE
      ? file
      : {
          ...file,
          text: file.text.replace(HEAD, (_all, open: string, head: string) =>
            /^name[ \t]*:/m.test(head)
              ? open + head.replace(/^name[ \t]*:.*$/m, () => `name: "${name}"`)
              : `${open}name: "${name}"\n${head}`,
          ),
        },
  )
  const parsed = parseSkill(files)
  return parsed.ok && parsed.name === name && parsed.description === skill.description
    ? parsed
    : null
}

/** The skill under a name that nothing else has, or under the one where Score has exactly this. */
function place(
  skill: ParsedSkill,
  taken: ReadonlyMap<string, string>,
): { skill: ParsedSkill; joined: boolean } | null {
  for (let n = 1; ; n += 1) {
    const end = `-${n}`
    const name = n === 1 ? skill.name : skill.name.slice(0, NAME_MAX - end.length) + end
    const next = n === 1 ? skill : renamed(skill, name)
    if (next === null) return null
    const digest = taken.get(name)
    if (digest === undefined || digest === next.digest)
      return { skill: next, joined: digest !== undefined }
  }
}

/** Every file, as the person has to judge all of them. */
const shownText = (files: readonly SkillFile[]): string =>
  files.length === 1
    ? files[0]!.text
    : files.map(({ path, text }) => `----- ${path} -----\n${text}`).join('\n\n')

/** `have`: the team's skills in Score, by name and digest. The order of `found` decides who keeps a name. */
export function planSkills(
  found: readonly FoundSkill[],
  have: readonly { name: string; digest: string }[],
): { skills: PlannedSkill[]; items: CopyItem[] } {
  const taken = new Map(have.map(({ name, digest }) => [name, digest]))
  const id = idMaker()
  const skills: PlannedSkill[] = []
  const items = found.map(({ name, builtin, files, left }) => {
    const shown = {
      id: id(
        `skill-${hashOf(JSON.stringify([name, files.map(({ path, text }) => [path, text])]))}`,
      ),
      label: name,
      text: files.length > 0 ? shownText(files) : null,
    }
    const notes = [
      // The reader names a file it took a key out of here too, and that one is copied.
      ...left.map(({ path, why }) =>
        why === KEY_REMOVED ? keyRemovedFrom(path) : `“${path}” isn’t copied: ${why}`,
      ),
      builtin ? 'This skill came with Hermes.' : null,
    ]
    const parsed = parseSkill(files, name)
    if (!parsed.ok) return itemOf(shown, 'left', [parsed.text, ...notes])
    const placed = place(parsed, taken)
    if (placed === null)
      return itemOf(shown, 'left', [
        `The team has another skill called “${parsed.name}”, and Score can’t rename this one.`,
        ...notes,
      ])
    const { skill, joined } = placed
    taken.set(skill.name, skill.digest)
    skills.push({ id: shown.id, skill })
    const other = skill.name !== parsed.name
    return itemOf(shown, other || left.length > 0 ? 'changed' : 'copied', [
      other
        ? `The team has another skill called “${parsed.name}”, so this one is called “${skill.name}”.`
        : null,
      joined ? 'Score has this skill already, and the agent gets that one.' : null,
      ...notes,
    ])
  })
  return { skills, items }
}
