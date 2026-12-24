import { gitOptions } from '../../../domain/engine/command-check/carriers.ts'
import type { Kind } from './words.ts'

// What git and the programs of GitHub and its like do. Some options of git name a program that it runs: then nobody can tell.

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/))
const READS = set(
  `status log diff show blame ls-files ls-tree ls-remote rev-parse rev-list describe grep reflog shortlog fetch pull clone help
   version cat-file merge-base name-rev count-objects for-each-ref show-ref check-ignore whatchanged var cherry`,
)
const DRAFTS = set(
  'add commit checkout switch restore merge rebase cherry-pick revert init apply am mv reset archive bundle format-patch notes sparse-checkout',
)
/** Settings that name no program; `core.pager`, `alias.*` and whatever isn't here may. */
const SETTINGS =
  /^(?:user\.(?:name|email)|color\.[\w.]+|advice\.\w+|column\.\w+|init\.defaultbranch|pull\.(?:rebase|ff)|push\.(?:default|autosetupremote|followtags)|fetch\.(?:prune|parallel)|merge\.(?:conflictstyle|ff)|rebase\.(?:autostash|autosquash)|log\.\w+|diff\.(?:algorithm|renames|context|colormoved)|core\.(?:autocrlf|eol|quotepath|filemode|ignorecase|longpaths|symlinks|abbrev|safecrlf)|safe\.directory|commit\.gpgsign|tag\.sort|branch\.sort|http\.(?:postbuffer|version))$/i
/** git takes any beginning of a long option that is clear: `--upload-p=`. */
const RUNS =
  /^--(?:up(?!d)[a-z-]*|rec(?!u)[a-z-]*|op[a-z-]*|ext-[a-z]*|textc[a-z]*|exe[a-z-]*|tem[a-z]*|config-e[a-z]*)(?:=|$)|^(?:ext|fd)::/

type Args = readonly string[]
const flagged = (args: Args, flags: RegExp): boolean => args.some((arg) => flags.test(arg))
const isSafe = (setting: string): boolean => SETTINGS.test(setting.split('=')[0]!)

function settingsRun(args: Args, short: RegExp): boolean {
  return args.some((arg, at) => {
    if (/^--config=/.test(arg)) return !isSafe(arg.slice(9))
    if (arg === '--config' || short.test(arg)) return !isSafe(args[at + 1] ?? '')
    return /^-c./.test(arg) && short.test('-c') && !isSafe(arg.slice(2))
  })
}

/** `inside`: a sandbox, where taking something out of the project's own history is a change like any other. */
export function kindsOfGit(all: Args, inside: boolean): Kind[] {
  const count = gitOptions(all)
  const [globals, [does = 'help', ...rest]] = [all.slice(0, count), all.slice(count)]
  const runs =
    settingsRun(globals, /^-c$/) ||
    flagged(globals, /^--(?:exec-path=|config-env)/) ||
    flagged(rest, RUNS) ||
    (does === 'clone' && (settingsRun(rest, /^-c$/) || flagged(rest, /^-[a-zA-Z]*u/))) ||
    (does === 'grep' && flagged(rest, /^-[a-zA-Z]*O/)) ||
    (does === 'rebase' && flagged(rest, /^-[a-z]*x/))
  return [...(runs ? (['unknown'] as const) : []), ...kindsOfDeed(does, rest, inside)]
}

function kindsOfDeed(does: string, rest: Args, inside: boolean): Kind[] {
  const gone: Kind[] = [inside ? 'draft' : 'delete']
  const [first = ''] = rest
  switch (does) {
    case 'push':
      return flagged(rest, /^(?:--delete|--mirror|--prune|-\w*d\w*|:.+)$/) ? ['publish', 'delete'] : ['publish'] // prettier-ignore
    case 'send-email':
      return ['send']
    case 'clean':
      return flagged(rest, /^(?:--dry-run|-[a-z]*n[a-z]*)$/) ? ['read'] : gone
    case 'rm':
      return gone
    case 'branch':
    case 'tag':
      if (flagged(rest, /^(?:--delete|-\w*[dD]\w*)$/)) return gone
      return rest.length === 0 || flagged(rest, /^(?:--list|--show-current|-l|-a|-r|-v+)$/) ? ['read'] : ['draft'] // prettier-ignore
    case 'stash':
    case 'worktree':
      if (/^(?:drop|clear|remove|prune)$/.test(first)) return gone
      return /^(?:list|show)$/.test(first) ? ['read'] : ['draft']
    case 'reflog':
      return /^(?:expire|delete)$/.test(first) ? gone : ['read']
    case 'remote':
      return rest.every((arg) => arg.startsWith('-')) || /^(?:show|get-url)$/.test(first) ? ['read'] : ['draft'] // prettier-ignore
    case 'config': {
      const words = rest.filter((arg) => !arg.startsWith('-'))
      if (flagged(rest, /^(?:--get(?:-all|-regexp)?|--list|-l)$/)) return ['read']
      if (flagged(rest, /^(?:--edit|-e)$/)) return ['unknown']
      const [key = '', ...value] = /^(?:get|set|list|unset)$/.test(first) ? words.slice(1) : words
      if (first === 'get' || first === 'list' || (first !== 'set' && value.length === 0)) return ['read'] // prettier-ignore
      return isSafe(key) ? ['draft'] : ['unknown']
    }
    // `git lfs push`, `git subtree push`, `git svn dcommit`.
    case 'lfs':
    case 'subtree':
    case 'svn':
      return /^(?:push|dcommit)$/.test(first) ? ['publish'] : ['unknown']
  }
  if (READS.has(does)) return flagged(rest, /^(?:--output(?:=|$)|-o)/) ? ['draft'] : ['read']
  return DRAFTS.has(does) ? ['draft'] : ['unknown']
}

const HUB_READS = set('view list status diff checks browse search watch ls verify')
/** What it brings stays on this computer. */
const HUB_BRINGS = set('checkout clone download')

/** `gh`, `glab`, `tea`: whatever they change there, others see. */
export function kindsOfHub(args: Args): Kind[] {
  const words = args.filter(
    (arg, at) => !arg.startsWith('-') && !/^(?:-R|--repo|--hostname)$/.test(args[at - 1] ?? ''),
  )
  const [what, does = ''] = words
  if (what === undefined) return ['read']
  if (what === 'api') {
    const deletes = args.some(
      (arg, at) =>
        /^(?:-X|--method=)DELETE$/i.test(arg) ||
        (/^DELETE$/i.test(arg) && /^(?:-X|--method)$/.test(args[at - 1] ?? '')),
    )
    if (deletes) return ['publish', 'delete']
    return flagged(args, /^(?:-[XfF]|--(?:method|field|raw-field|input))/) ? ['publish'] : ['read']
  }
  if (what === 'search' || what === 'status' || what === 'version' || HUB_READS.has(does)) return ['read'] // prettier-ignore
  if (HUB_BRINGS.has(does)) return ['draft']
  // Its own settings, sign-in and additions, which are programs.
  if (/^(?:auth|config|alias|extension|completion)$/.test(what)) return ['unknown']
  return /^(?:delete|rm|remove)/.test(does) ? ['publish', 'delete'] : ['publish']
}
