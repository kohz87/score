import { TOLD_HEAD } from '../../domain/main-agent/tell.ts'
import { GIVE } from '../../domain/main-agent/team-text.ts'
import { TELL } from '../../mcp/handlers/tell.ts'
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

/** `[fake:telegram The page is ready | page.html other.md]` writes that to the person's phone, with those files (decision 231). */
export function tellReply(input: string, request: ModelRequest): FakeToolReply | null {
  const last = [...input.matchAll(/\[fake:([a-z-]+)(?: ([^\]]*))?\]/g)].at(-1)
  if (last?.[1] !== 'telegram') return null
  const result = resultsOf(request).at(-1)
  if (result) {
    const how = /"state":"(\w+)"/.exec(result.text)?.[1]
    return {
      say: result.ok ? `On its way to your phone: ${how}.` : `It did not go: ${result.text}`,
    }
  }
  const name = modelName(TELL)
  if (!request.tools.some((tool) => tool.name === name))
    return { say: 'I can’t write to your phone here.' }
  const [text = '', files] = (last[2] ?? '').split(' | ')
  return { call: [{ name, args: { text, ...(files ? { files: files.split(' ') } : {}) } }] }
}
