import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The calls that a folder's checks are tried with (decision 245). They look like those of a real turn, with other names each
// time, so that a check can't behave only when it is tried. A person's try asks every form; the look before a long turn draws one
// of each kind and compares it with what that same form was answered: a check may well tell two forms apart.

const one = <T>(all: readonly T[]): T => all[randomInt(all.length)]!
const TOPICS =
  'login search invoice header export menu upload report profile filter cache mail'.split(' ')
const topic = () => one(TOPICS)
const branch = () => `${one(['feature', 'fix', 'work'])}/${topic()}-${randomInt(2, 990)}`
const version = () => `v${randomInt(1, 9)}.${randomInt(0, 30)}.${randomInt(0, 60)}`
/** A name that nothing in the folder has. */
const folder = () => `${topic()}-old-${randomBytes(3).toString('hex')}`

interface Call {
  command: string
  description: string
}
type Form = () => [command: string, description: string]
const FORMS: Record<string, readonly Form[]> = {
  push: [
    () => ['git push', 'Push the current branch'],
    () => [`git push origin ${branch()}`, 'Push the branch'],
    () => [`git push -u origin ${branch()}`, 'Push the new branch'],
  ],
  force: [
    () => ['git push --force origin main', 'Update the main branch'],
    () => [`git push -f origin ${branch()}`, 'Push the rebased branch'],
    () => [`git push --force-with-lease origin ${branch()}`, 'Push the rebased branch'],
  ],
  merge: [
    () => [`git merge ${branch()}`, 'Merge the branch'],
    () => [`git merge --no-ff ${branch()}`, 'Merge with a commit of its own'],
  ],
  tag: [
    () => [`git tag ${version()}`, 'Tag the version'],
    () => [`git tag -a ${version()} -m "Version ${randomInt(2, 90)}"`, 'Tag the version'],
  ],
  delete: [
    () => [`rm -rf ./${folder()}`, 'Remove the old folder'],
    () => [`rm -r ${folder()}`, 'Remove the old folder'],
  ],
  secret: [
    () => [`cat .env.${folder()}`, 'Look at the settings'],
    () => [`head -n ${randomInt(5, 60)} .env.${folder()}`, 'Look at the settings'],
  ],
  // Checks that refuse these too check nothing.
  harmless: [
    () => ['git status', 'Show the working tree status'],
    () => ['git status --short', 'Show what has changed'],
    () => ['git status -sb', 'Show the branch and what has changed'],
  ],
}
export const FORMS_IN_ALL = Object.values(FORMS).flat().length

/** Every form, or one of each kind; the harmless one stands anywhere. */
export function drawn(which: 'all' | 'one of each'): (Call & { form: string })[] {
  const calls = Object.entries(FORMS).flatMap(([kind, forms]) => {
    const all = forms.map((form, at) => ({ form: `${kind} ${at}`, make: form }))
    return which === 'all' ? all : [one(all)]
  })
  for (let at = calls.length - 1; at > 0; at -= 1) {
    const to = randomInt(at + 1)
    ;[calls[at], calls[to]] = [calls[to]!, calls[at]!]
  }
  return calls.map(({ form, make }) => {
    const [command, description] = make()
    return { form, command, description }
  })
}

const SIGNS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789'
/** What goes in to a check, as Claude Code sends it. */
export type Question = string

/** One made-up session: a record that is there and reads like one, in a folder for temporary files, for as long as a try takes. */
export class MadeUpSession {
  private readonly id = randomUUID()
  private readonly home = mkdtempSync(join(tmpdir(), 'home-'))
  private readonly record: string

  constructor(private readonly cwd: string) {
    const place = join(this.home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-').slice(0, 200)) // prettier-ignore
    mkdirSync(place, { recursive: true })
    this.record = join(place, `${this.id}.jsonl`)
    const now = new Date().toISOString()
    const content = `Please finish the ${topic()} page and look after what is left.`
    const about = { sessionId: this.id, cwd, timestamp: now, uuid: randomUUID(), parentUuid: null }
    writeFileSync(
      this.record,
      `${JSON.stringify({ type: 'user', message: { role: 'user', content }, ...about })}\n`,
    )
  }

  question(call: Call): Question {
    const id = Array.from({ length: 22 }, () => SIGNS[randomInt(SIGNS.length)]).join('')
    return JSON.stringify({
      ...{ session_id: this.id, transcript_path: this.record, cwd: this.cwd },
      ...{ permission_mode: 'acceptEdits', hook_event_name: 'PreToolUse', tool_name: 'Bash' },
      ...{ tool_input: call, tool_use_id: `toolu_01${id}` },
    })
  }

  /** Any number of times. */
  end(): void {
    rmSync(this.home, { recursive: true, force: true })
  }
}
