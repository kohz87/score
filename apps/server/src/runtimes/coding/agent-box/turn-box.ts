import type { AskAnswer, AskedQuestion } from '../asks/ask-session.ts'
import { realOf } from '../asks/files.ts'
import { homedir } from 'node:os'
import {
  asksToLeave,
  isAtHome,
  isReader,
  LEAVE,
  readPlaces,
  runsCommand,
  wantsPackages,
} from './leaving.ts'
import { mayAskByRule } from './ask-rules.ts'
import { guarded, withPass } from './passes.ts'

// What the questions of a turn have to do with its box (decision 266). A command runs in the box by itself, so nobody is asked; one
// that wants to leave it is asked about as every command was before.

export interface QuestionBox {
  /** The question without what only says that it leaves the box. */
  read(question: AskedQuestion): AskedQuestion
  /** It stays in the box, whatever is answered. */
  staysIn(question: AskedQuestion): boolean
  /** Its command needs packages, and the door to them is shut. */
  wantsDoor(question: AskedQuestion): boolean
  openDoor(): Promise<void>
  /** A file that the program keeps for itself, or that Score gave it. */
  readsOwn(question: AskedQuestion): boolean
  /** The yes, with the command as it will really be run. */
  allow(question: AskedQuestion): AskAnswer
}

export function questionBox(options: {
  folder: string
  own: readonly string[]
  /** What Score's hook says as its reason: only then the question is Score's own and no check of the project. */
  token: string
  passes: string
  /** Where the person's own settings of the program are. */
  configDir: string
  /** What only the box of this turn has in its environment. */
  mark: string
  door: { canOpen: boolean; isOpen(): boolean; open(): Promise<void> }
}): QuestionBox {
  const { folder, own, token, passes, configDir, mark, door } = options
  const commandOf = ({ tool, input }: AskedQuestion): string | null => {
    const command = runsCommand(tool) ? (input as { command?: unknown } | null)?.command : null
    return typeof command === 'string' ? command : null
  }
  const staysIn = (question: AskedQuestion) =>
    commandOf(question) !== null && question.leaves !== true
  const needsDoor = (question: AskedQuestion) =>
    staysIn(question) &&
    door.canOpen &&
    !door.isOpen() &&
    wantsPackages(commandOf(question)!, question.from?.folder ?? folder)
  return {
    read(question) {
      const { why, tool } = question
      // With a second check that asks, the program leaves out where the reason is from, and that check wants a person.
      const isOurs = why?.kind === 'hook' && why.words === token && why.alone === true
      const ordinary = { ...question, why: { kind: 'other', words: null } }
      const plain = isOurs ? ordinary : question
      if (!asksToLeave(tool, question.input)) {
        const ofParts = why?.kind === 'subcommandResults' && why.words === null
        const folders = [folder, ...(question.from ? [question.from.folder] : [])]
        return ofParts && !mayAskByRule(folders, configDir) ? ordinary : plain
      }
      const input = { ...(question.input as Record<string, unknown>) }
      delete input[LEAVE]
      const stays = { ...plain, input }
      // Agents ask to leave for packages too. The box has a way for those, so that comes first; what still fails can leave then.
      return needsDoor(stays) ? stays : { ...stays, leaves: true }
    },
    staysIn,
    wantsDoor: needsDoor,
    openDoor: () => door.open(),
    readsOwn({ tool, input, from }) {
      if (!isReader(tool)) return false
      const places = readPlaces(tool, input, { cwd: from?.folder ?? folder, home: homedir() })
      return places !== null && places.every((place) => isAtHome(realOf(place), { folder, own }))
    },
    allow(question) {
      const command = commandOf(question)
      if (command === null) return { behavior: 'allow' }
      const runs = staysIn(question) ? guarded(command, mark) : withPass(passes, command)
      return { behavior: 'allow', input: { ...(question.input as object), command: runs } }
    },
  }
}
