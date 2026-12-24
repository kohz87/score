import { DATA_WORDS, RESERVED, WRAPPERS } from '../../../domain/engine/command-check/carriers.ts'
import { split } from '../../../domain/engine/command-check/split.ts'
import { kindsOfWords, type Kind } from './words.ts'

// What a shell command does, by the programs it names. A script can do anything, so a program that isn't here is `unknown`.

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/))
const READS = set(
  `ls cat head tail wc sort uniq grep egrep fgrep rg find stat file du df tree pwd cd whoami id date uname which type test [ [[
   true false echo printf sleep diff cmp cut tr nl tac column jq basename dirname realpath readlink md5sum sha1sum sha256sum
   strings less more ps printenv hostname seq expr export unset wait exit return read shift local declare set : man`,
)
const DRAFTS = set('cp mv mkdir touch ln tee patch chmod zip unzip gzip gunzip truncate')
const DELETES = set('rm rmdir unlink shred trash trash-put dropdb')
const SENDS = set('mail mailx mutt sendmail msmtp swaks scp sftp ftp')
const PASSWORDS = set('passwd chpasswd htpasswd')
const PACKAGES = set('npm pnpm yarn bun cargo twine gem poetry uv')
const DEPLOYS = set('vercel netlify wrangler fly flyctl firebase heroku surge railway')
const GIT_READS = set(
  'status log diff show blame ls-files rev-parse describe grep reflog shortlog fetch pull clone help version',
)
const GIT_DRAFTS = set(
  'add commit checkout switch restore merge rebase cherry-pick revert init apply mv reset',
)
const GH_READS = set('view list status diff checks browse search')

type Args = readonly string[]
const flagged = (args: Args, flags: RegExp): boolean => args.some((arg) => flags.test(arg))

function git(args: Args): Kind[] {
  const [does = 'help', ...rest] = args
  if (does === 'push')
    return flagged(rest, /^(?:--delete|--mirror|--prune|-\w*d\w*|:.+)$/) ? ['publish', 'delete'] : ['publish'] // prettier-ignore
  if (does === 'send-email') return ['send']
  if (does === 'rm' || does === 'clean') return ['delete']
  if (does === 'branch' || does === 'tag')
    return flagged(rest, /^(?:--delete|-\w*[dD]\w*)$/) ? ['delete'] : ['draft']
  if (does === 'stash' || does === 'worktree')
    return flagged(rest.slice(0, 1), /^(?:drop|clear|remove|prune)$/) ? ['delete'] : ['draft']
  if (does === 'remote' && !rest.some((arg) => !arg.startsWith('-'))) return ['read']
  return GIT_READS.has(does) ? ['read'] : GIT_DRAFTS.has(does) ? ['draft'] : ['unknown']
}

/** curl and wget: read unless they carry something there. */
function transfer(args: Args): Kind[] {
  const method = args
    .flatMap((arg, at) => {
      if (/^(?:-\w*X|--request|--method)$/.test(arg)) return [args[at + 1] ?? '']
      return /^(?:-\w*X|--request=|--method=)['"]?([A-Za-z]+)/.exec(arg)?.[1] ?? []
    })
    .map((text) => text.replace(/\W/g, '').toUpperCase())
  // Options from a file, or words that are only known when it runs.
  if (flagged(args, /^(?:-\w*K|--config|-i$|--input-file)|[$`]/)) return ['unknown']
  if (method.includes('DELETE')) return ['delete']
  const carries = flagged(
    args,
    /^(?:-[A-Za-z]*[dFT]|--(?:data|form|json|upload-file|mail|post-|body-|quote))/,
  )
  if (carries || method.some((name) => name !== 'GET' && name !== 'HEAD')) return ['send']
  return ['read']
}

/** GitHub's own program: whatever it changes there, others see. */
function gh(args: Args): Kind[] {
  const [what, does] = args
  if (what === 'api')
    return flagged(args, /^(?:-[XfF]|--(?:method|field|raw-field|input))/) ? ['publish'] : ['read']
  if (what === 'search' || (does !== undefined && GH_READS.has(does))) return ['read']
  return does === 'delete' ? ['publish', 'delete'] : what === undefined ? ['read'] : ['publish']
}

function kindsOfProgram(name: string, args: Args): Kind[] {
  if (name === 'git') return git(args)
  if (name === 'gh') return gh(args)
  if (name === 'curl' || name === 'wget') return transfer(args)
  if (name === 'sed') {
    // Its own `e` runs what it is given.
    if (args.some((arg) => /(?:^|[\s;{}/'"\d$,])[gpIiMm\d]*e(?:$|[\s;}'"])/.test(arg)))
      return ['unknown']
    return flagged(args, /^(?:-\w*i|--in-place)/) ? ['draft'] : ['read']
  }
  if (name === 'sort' && flagged(args, /^(?:-\w*o|--output|--compress)/)) return ['unknown']
  if (name === 'find') {
    if (flagged(args, /^-delete$/)) return ['delete']
    // What `-exec` runs is a command of its own.
    return flagged(args, /^-f(?:print|ls)/) ? ['draft'] : ['read']
  }
  if (name === 'rsync')
    return [
      ...(flagged(args, /^[^-].*:/) ? ['send' as const] : ['draft' as const]),
      ...(flagged(args, /^--(?:del|remove)/) ? ['delete' as const] : []),
    ]
  if (DELETES.has(name)) return ['delete']
  if (SENDS.has(name)) return ['send']
  if (PASSWORDS.has(name)) return ['money']
  if (READS.has(name)) return ['read']
  if (DRAFTS.has(name)) return ['draft']
  const words = args.filter((arg) => !arg.startsWith('-')).slice(0, 3)
  if (PACKAGES.has(name)) {
    if (words[0] === 'unpublish' || words[0] === 'yank') return ['publish', 'delete']
    return words.includes('publish') || words[0] === 'upload' || words[0] === 'dist-tag' || (name === 'gem' && words[0] === 'push') // prettier-ignore
      ? ['publish']
      : ['unknown']
  }
  if (DEPLOYS.has(name)) return ['publish']
  // `docker push`, `kubectl delete`, `himalaya message send`: a program Score doesn't know may still say it.
  const said = kindsOfWords(words.flatMap((word) => (/^[\w-]+$/.test(word) ? word.split('-') : [])))
  return ['unknown', ...said.filter((kind) => kind !== 'read')]
}

/** Never empty. */
export function kindsOfCommand(command: string): Kind[] {
  const kinds = new Set<Kind>()
  try {
    const { contexts, tooComplex, broken } = split(command)
    if (tooComplex || broken) kinds.add('unknown')
    for (const line of contexts.flatMap(({ plain }) => plain.split('\n'))) {
      // Each program stands at the beginning of a line; the operators behind it are no words of its own.
      const [name = '', ...rest] = line
        .trim()
        .replace(/^[()\s]+/, '')
        .split(/\s+/)
      const args = rest.filter((word) => !/^(?:[;&|()]+|\d*[<>]+&?\d*)$/.test(word))
      if (/^(?:[;&|)]+|)$/.test(name) || RESERVED.has(name) || DATA_WORDS.has(name)) continue
      if (/^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/.test(name)) continue
      if (/\/dev\/(?:tcp|udp)\//.test(line)) kinds.add('unknown')
      if (/(?:^|\s)\d*>+&?\s+(?!\d|\/dev\/(?:null|std))/.test(line)) kinds.add('draft')
      // What it wraps begins a line too.
      if (name === 'sudo' || name === 'doas') kinds.add('unknown')
      if (WRAPPERS.has(name) && (name !== 'exec' || rest.length === 0)) continue
      for (const kind of kindsOfProgram(name, args)) kinds.add(kind)
    }
  } catch {
    kinds.add('unknown')
  }
  return kinds.size > 0 ? [...kinds] : ['unknown']
}
