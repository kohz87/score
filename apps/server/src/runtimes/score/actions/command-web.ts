import { deedsOfAddress } from './addresses.ts'
import type { Kind } from './words.ts'

// curl, wget and their like: they read unless they carry something there, do something by the address, or run something.

type Args = readonly string[]
const flagged = (args: Args, flags: RegExp): boolean => args.some((arg) => flags.test(arg))

/** Not `https://`: a mail, a remote shell or any other line to somewhere. */
const OTHER_LINE = /^(?!https?:|ftps?:|file:)[a-z][\w+.-]*:\/\//i

function kindsOfAddresses(args: Args): Kind[] {
  return args
    .filter(
      (arg) =>
        /^(?:--url=)?[a-z][\w+.-]*:\/\//i.test(arg) ||
        (!arg.startsWith('-') && /[\w-]\.[a-z]{2,}[/?]/i.test(arg)),
    ) // prettier-ignore
    .flatMap((arg) => {
      const address = arg.replace(/^--url=/, '')
      const { kinds, asks } = deedsOfAddress(/:\/\//.test(address) ? address : `https://${address}`)
      return kinds.length === 0 ? [] : asks ? kinds : (['unknown'] as const)
    })
}

export function kindsOfTransfer(args: Args): Kind[] {
  const kinds = new Set<Kind>(kindsOfAddresses(args))
  const method = args
    .flatMap((arg, at) => {
      if (/^(?:-\w*X|--request|--method)$/.test(arg)) return [args[at + 1] ?? '']
      return /^(?:-\w*X|--request=|--method=)['"]?([A-Za-z]+)/.exec(arg)?.[1] ?? []
    })
    .map((text) => text.replace(/\W/g, '').toUpperCase())
  // Options from a file, commands for the other side, a line of its own, or words that are only known when it runs.
  if (
    flagged(args, /^(?:-\w*K|--config|-i$|--input-file|--unix-socket|--abstract-unix|-e|--execute|--use-askpass)|[$`]/) || // prettier-ignore
    flagged(args, OTHER_LINE)
  )
    kinds.add('unknown')
  args.forEach((arg, at) => {
    if (!/^(?:-[a-zA-Z]*Q|--quote)/.test(arg)) return
    const said = `${arg} ${args[at + 1] ?? ''}`
    kinds.add(/\b(?:DELE|RMD|rm|rmdir)\b/i.test(said) ? 'delete' : 'unknown')
  })
  if (method.includes('DELETE')) kinds.add('delete')
  const carries = flagged(
    args,
    /^(?:-[A-Za-z]*[dFT]|--(?:data|form|json|upload-file|mail|post-|body-))/,
  )
  if (carries || method.some((name) => !['GET', 'HEAD', 'DELETE'].includes(name))) kinds.add('send')
  return kinds.size > 0 ? [...kinds] : ['read']
}

/** HTTPie: `http POST x a=b`. A body makes it a POST. */
export function kindsOfHttpie(args: Args): Kind[] {
  const words = args.filter((arg) => !arg.startsWith('-'))
  const [method = ''] = words
  const kinds = kindsOfAddresses(words)
  if (/^DELETE$/i.test(method)) kinds.push('delete')
  else if (/^[A-Z]+$/i.test(method) && !/^(?:GET|HEAD|OPTIONS)$/i.test(method) && words.length > 1)
    kinds.push('send')
  if (words.slice(1).some((word) => /^[^=/?]*(?::=@?|=@?|@)/.test(word) && !/^[^=]*==/.test(word)))
    kinds.push('send')
  return kinds.length > 0 ? kinds : ['read']
}

const HUBS = /^(?:gh|glab|tea)$/
const FETCHERS = /^(?:curl|wget|https?|xh|aria2c|lynx|w3m|links|elinks|yt-dlp)$/

/** What a registry says about a package, written by whoever made it. */
const ASKS_REGISTRY: Readonly<Record<string, RegExp>> = {
  npm: /^(?:view|v|info|show|search|s|se|find)$/,
  pnpm: /^(?:view|v|info|show|search|s|se|find)$/,
  yarn: /^(?:info|search)$/,
}

/** Whether words of others arrive with it. What a package manager installs is no text it reads. */
export function fetchesWords(name: string, args: Args, does: string | undefined): boolean {
  if (args.length === 0 || flagged(args.slice(0, 1), /^(?:--version|--help|-V)$/)) return false
  if (name === 'git') return /^(?:clone|fetch|pull|ls-remote|submodule)$/.test(does ?? '')
  const asks = ASKS_REGISTRY[name]
  if (asks) {
    for (const [at, arg] of args.entries()) {
      if (arg.startsWith('-')) continue
      if (asks.test(arg)) return true
      // It may belong to the option before it; `yarn npm info` is the same question.
      if (!args[at - 1]?.startsWith('-') && !(name === 'yarn' && arg === 'npm')) return false
    }
    return false
  }
  return FETCHERS.test(name) || HUBS.test(name)
}
