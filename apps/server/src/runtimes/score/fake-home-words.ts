import { TOLD_HEAD } from '../../domain/main-agent/tell.ts'
import { GIVE } from '../../domain/main-agent/team-text.ts'
import { resultsOf, type FakeToolReply } from './fake-tools.ts'
import { modelName } from './tools/names.ts'
import type { ModelRequest } from './types.ts'

// The made-up main agent on Home (RT.U5-1): `[fake:give builder Slow search]` gives that work to builder, `[fake:give builder
// Slow search | slow]` adds the word `[fake:slow]` to it, and `| "More words"` those words. What comes back it repeats.

/** Null unless this is the last `[fake:…]` word, or a result that comes back. */
export function homeReply(input: string, request: ModelRequest): FakeToolReply | null {
  const news = input.lastIndexOf(TOLD_HEAD)
  if (news >= 0) {
    const said = [...input.slice(news).matchAll(/^> (.*)$/gm)].map((match) => match[1])
    return { say: `It came back: ${said.join(' ')}` }
  }
  const last = [...input.matchAll(/\[fake:([a-z-]+)(?: ([^\]]*))?\]/g)].at(-1)
  if (last?.[1] !== 'give') return null
  const result = resultsOf(request).at(-1)
  const [, agentId, title = 'Work', word] =
    /^(\S+)(?: ([^|]*[^| ]))?(?: *\| *(.*))?$/.exec(last[2] ?? '') ?? []
  if (result)
    return {
      say: result.ok
        ? result.text.includes('"startsByItself":false')
          ? `It is ready for ${agentId}. Read it and press Start.`
          : `I gave it to ${agentId}. The result comes back here.`
        : `I could not give it out: ${result.text.slice(0, 300)}`,
    }
  const name = modelName(GIVE)
  if (!request.tools.some((tool) => tool.name === name) || agentId === undefined)
    return { say: 'I can give no work out here.' }
  const args = {
    agentId,
    title,
    ...(word ? { body: /^"(.*)"$/.exec(word)?.[1] ?? `[fake:${word}]` } : {}),
  }
  return { call: [{ name, args }] }
}
