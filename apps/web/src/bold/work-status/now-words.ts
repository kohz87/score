// What an agent does now, in the words of the other lines. The server tells its newest step as "Tool: what".

const DOES = new Map<string, string>([
  ...['Bash', 'Monitor', 'terminal'].map((tool) => [tool, 'Runs'] as const),
  ...['Read', 'NotebookRead', 'read_file', 'WebFetch', 'web_fetch'].map((tool) => [tool, 'Reads'] as const), // prettier-ignore
  ...['Edit', 'MultiEdit', 'NotebookEdit', 'edit_file', 'patch'].map((tool) => [tool, 'Changes'] as const), // prettier-ignore
  ...['Write', 'write_file'].map((tool) => [tool, 'Writes'] as const),
  ...['Grep', 'Glob', 'search_files', 'WebSearch', 'web_search'].map((tool) => [tool, 'Looks for'] as const), // prettier-ignore
  ...['Agent', 'Task'].map((tool) => [tool, 'Starts'] as const),
])
/** What these do comes in words already: "Remembers: Uses tabs". */
const IN_WORDS = new Set(['memory', 'desktop', 'advisor'])
/** By the end of its name, as each program puts something of its own before it. */
const SAYS = new Map([
  ['score_ask', 'Asks another agent'],
  ['score_reply', 'Answers another agent'],
  ['score_handoff', 'Hands its work on'],
  ['score_review', 'Asks for a review'],
  ['ask_person', 'Asks you'],
  ['delegate', 'Starts a sub-agent'],
  ['browser', 'Uses the browser'],
])

function stepIn(now: string): string | null {
  const [, tool = '', about = ''] = /^(\w+): (.+)$/s.exec(now) ?? []
  if (IN_WORDS.has(tool)) return about
  const does = DOES.get(tool)
  if (does === undefined) return null
  if (does === 'Runs') {
    const command = /^(?:\/\S+\/)?(?:ba|z)?sh -l?c (['"]?)(.+)\1$/s.exec(about)?.[2] ?? about
    // The model's own name for a command.
    return /^[A-Z][a-z]+(?: |$)/.test(command) ? command : `Runs ${command}`
  }
  // Of a whole path the line would show only the beginning.
  return `${does} ${/^~?\/./.test(about) ? about.replace(/\/+$/, '').split('/').at(-1) : about}`
}

/** Of a tool that Score has no word for, only its name: what it was given is written for a program. */
function toolIn(now: string): string | null {
  const name = now.replace(/: \{.*$/s, '')
  const last = name.split(/__|\./).at(-1)!
  const said = SAYS.get(last) ?? SAYS.get(name.split(': ')[0]!)
  if (said) return said
  const isTool = name !== now || /^\w+(?:__|\.)\w[\w.]*$/.test(now)
  return isTool ? `Uses ${last.replaceAll('_', ' ').trim() || 'a tool'}` : null
}

/** `instead`: what says more than the bare name of a tool. */
export const nowWords = (now: string, instead?: string): string =>
  stepIn(now) ?? instead ?? toolIn(now) ?? now
