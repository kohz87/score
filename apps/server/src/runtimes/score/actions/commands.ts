import { split, type Program } from '../../../domain/engine/command-check/split.ts'
import { kindsOfGit, kindsOfHub } from './command-git.ts'
import { codeName, kindsOfFile, kindsOfProject, type Where } from './command-project.ts'
import { kindsOfService, kindsOfStranger } from './command-services.ts'
import { fetchesWords, kindsOfHttpie, kindsOfTransfer } from './command-web.ts'
import type { Kind } from './words.ts'

// What a shell command does, by the programs it names. A program that isn't here is `unknown`.

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/))
const READS = set(
  `ls cat head tail wc sort uniq grep egrep fgrep rg ag stat file du df tree pwd cd pushd popd whoami id uname which type test [ [[
   true false echo printf sleep diff cmp cut tr nl tac column jq basename dirname realpath readlink md5sum sha1sum sha256sum
   sha512sum cksum b2sum strings less more ps printenv hostname seq expr export unset wait exit return read shift local declare
   set : man let history alias jobs comm paste join rev fold od hexdump nproc uptime free cal bc groups tty arch locale zcat zgrep
   getconf lsof tput clear`,
)
const DRAFTS = set(
  'cp mv mkdir touch ln tee patch chmod zip unzip gzip gunzip bzip2 xz truncate split mktemp install pdftotext',
)
const DELETES = set('rm rmdir unlink shred trash trash-put')
const SENDS = set('mail mailx mutt sendmail msmtp swaks scp sftp ftp')
/** They make one file from another. */
const CONVERTS = set('pandoc ffmpeg convert magick')
/** Variables that make another program run, by its command and by where it is looked for. */
const RUNS_THIS =
  /^(?:BASH_ENV|ENV|PS4|PROMPT_COMMAND|EDITOR|VISUAL|BROWSER|LESSOPEN|\w*PAGER|\w*COMMAND|\w*ASKPASS|GIT_(?!AUTHOR_|COMMITTER_|TERMINAL_PROMPT)\w+)=/
const FINDS_THIS = /^(?:PATH|LD_\w+|IFS|SHELL|PYTHON\w+|NODE_\w+|PERL5?\w*|RUBY\w+|RUSTC_WRAPPER|CC|CXX)=/ // prettier-ignore

type Args = readonly string[]
const flagged = (args: Args, flags: RegExp): boolean => args.some((arg) => flags.test(arg))
const operands = (args: Args): string[] => args.filter((arg) => !arg.startsWith('-'))

/** Whether a path surely stays in the agent's own folder. */
const isOwn = (path: string, folder: string): boolean =>
  !/(?:^|\/)\.\.(?:\/|$)|^~|[$`]/.test(path) &&
  (!path.startsWith('/') || (folder !== '' && path.startsWith(`${folder}/`)))

interface Scene extends Where {
  folder: string
  /** Everything the command goes to or looks through is in the folder, so what it deletes by a bare name is too. */
  stays: boolean
}

function kindsOfKnown(name: string, args: Args, scene: Scene): Kind[] | null {
  switch (name) {
    case 'git':
      return kindsOfGit(args, scene.inside && scene.stays)
    case 'gh':
    case 'glab':
    case 'tea':
      return kindsOfHub(args)
    case 'curl':
    case 'wget':
      return kindsOfTransfer(args)
    case 'http':
    case 'https':
    case 'xh':
      return kindsOfHttpie(args)
    case 'sed':
      // Its own `e` runs what it is given.
      if (args.some((arg) => /(?:^|[\s;{}/'"\d$,])[gpIiMm\d]*e(?:$|[\s;}'"])/.test(arg)))
        return ['unknown']
      return flagged(args, /^(?:-\w*i|--in-place)/) ? ['draft'] : ['read']
    case 'awk':
    case 'gawk':
    case 'mawk':
      if (flagged(args, /^(?:-f|--file|-i|--include|-l|--load|-E|--exec)/)) return ['code']
      if (flagged(args, /system|\||getline|@load|@include/)) return ['unknown']
      return flagged(args, />/) ? ['draft'] : ['read']
    case 'sort':
      if (flagged(args, /^(?:-\w*o|--output|--compress)/)) return ['unknown']
      return ['read']
    case 'uniq':
    case 'xxd':
      return operands(args).length > 1 ? ['draft'] : ['read']
    case 'yq':
      return flagged(args, /^(?:-\w*i|--inplace)/) ? ['draft'] : ['read']
    case 'date':
      return flagged(args, /^(?:-s|--set)/) ? ['unknown'] : ['read']
    case 'tar':
      if (
        flagged(
          args,
          /^(?:--to-command|--use-compress|--checkpoint-action|--rsh|--rmt|--info-script|--new-volume|-[IF]|[\w.@-]+:)/,
        )
      )
        // prettier-ignore
        return ['unknown']
      return /^-?[^-]*t/.test(args[0] ?? '') || flagged(args, /^--list$/) ? ['read'] : ['draft']
    case 'find':
      if (flagged(args, /^-delete$/)) return [scene.inside && scene.stays ? 'draft' : 'delete']
      // What `-exec` runs is a command of its own.
      return flagged(args, /^-f(?:print|ls)/) ? ['draft'] : ['read']
    case 'rsync':
      return [
        ...(flagged(args, /^[^-].*:/) ? ['send' as const] : ['draft' as const]),
        ...(flagged(args, /^--(?:del|remove)/) ? ['delete' as const] : []),
        ...(flagged(args, /^(?:-\w*e|--rsh|--rsync-path)/) ? ['unknown' as const] : []),
      ]
    case 'ssh': {
      const at = args.findIndex((arg, n) => !arg.startsWith('-') && !/^-[iploFJLRDbcEeImOQSWw]$/.test(args[n - 1] ?? '')) // prettier-ignore
      const there = at < 0 ? [] : kindsOfCommand(args.slice(at + 1).join(' ')).kinds
      return ['unknown', ...there.filter((kind) => kind !== 'read' && kind !== 'draft' && kind !== 'code')] // prettier-ignore
    }
    case 'dropdb':
      return ['delete']
  }
  if (/^zip/.test(name) && flagged(args, /^(?:-[a-zA-Z]*T|--test|--unzip-command)/)) return ['unknown'] // prettier-ignore
  if (DELETES.has(name)) {
    const gone = operands(args)
    const own = gone.length > 0 && gone.every((path) => isOwn(path, scene.folder))
    return [scene.inside && scene.stays && own ? 'draft' : 'delete']
  }
  if (SENDS.has(name)) return ['send']
  if (READS.has(name)) return ['read']
  if (DRAFTS.has(name)) return ['draft']
  if (CONVERTS.has(name)) {
    if (flagged(args, /:\/\//)) return ['unknown']
    return flagged(args, /^(?:-F|--filter|--lua-filter|-L|--pdf-engine|-t.*\.lua)/) ? ['code'] : ['draft'] // prettier-ignore
  }
  return null
}

function kindsOfProgram(name: string, args: Args, scene: Scene): Kind[] {
  if (args.length === 1 && /^(?:--version|--help|-V)$/.test(args[0]!)) return ['read']
  return (
    kindsOfKnown(name, args, scene) ??
    kindsOfService(name, args) ??
    kindsOfProject(name, args, scene, (does, rest) => kindsOfProgram(does, rest, scene)) ??
    kindsOfStranger(args)
  )
}

/** Where the programs of the system are; one from elsewhere is a file somebody made. */
const SYSTEM =
  /^(?:\/usr(?:\/local)?|\/opt\/homebrew|\/snap|\/home\/linuxbrew\/\.linuxbrew)?\/s?bin\/[^/]+$/

function kindsOfStarted(program: Program, scene: Scene): Kind[] {
  const { name, path, args, before } = program
  const kinds: Kind[] = []
  // `export PAGER=…` counts as `PAGER=… git log`.
  const assigned = [...before, ...(name === 'export' || name === 'declare' ? args : [])]
  if (flagged(assigned, RUNS_THIS)) kinds.push('unknown')
  if (flagged(assigned, FINDS_THIS)) kinds.push('code')
  if (flagged(before, /^(?:.*\/)?(?:sudo|doas)$/)) kinds.push('unknown')
  for (const file of program.files) {
    if (/^\/dev\/(?:tcp|udp)\//.test(file.name)) kinds.push('unknown')
    if (file.op.includes('>') && !/^(?:\d+|-|\/dev\/(?:null|std\w+|tty|fd\/\d+))$/.test(file.name))
      kinds.push('draft')
  }
  if (name === null) return [...kinds, ...(before.length > 0 || !kinds.length ? (['read'] as const) : [])] // prettier-ignore
  if (!path.includes('/') || SYSTEM.test(path))
    return [...kinds, ...kindsOfProgram(name, args, scene)]
  // A file of its own may still be one of the programs Score knows, as `node_modules/.bin/tsc` or `~/bin/gh` is.
  // So may the wrapper a project brings along: `./gradlew publish`.
  const known =
    kindsOfKnown(name, args, scene) ??
    kindsOfService(name, args) ??
    kindsOfProject(name, args, scene, (does, rest) => kindsOfProgram(does, rest, scene)) ??
    []
  return [...kinds, ...known, ...kindsOfFile(path, scene)]
}

export interface Sorted {
  /** Never empty. */
  kinds: Kind[]
  /** The programs of the project it runs, each with what it is told to do: `npm test`. */
  code: string[]
  /** Whether words of others arrive with it. */
  fetches: boolean
}

/** `folder`: a sandbox with this folder. Without one, everything counts as it does on a person's own computer. */
export function kindsOfCommand(
  command: string,
  sandbox: { folder: string; network: boolean } | null = null,
): Sorted {
  // prettier-ignore
  const kinds = new Set<Kind>()
  const code = new Set<string>()
  let fetches = false
  try {
    const { programs, tooComplex, broken } = split(command)
    if (tooComplex || broken) kinds.add('unknown')
    const folder = sandbox?.folder ?? ''
    const scene: Scene = {
      ...{ inside: sandbox !== null, network: sandbox?.network ?? true, folder },
      stays: programs.every(({ name, args, before }) => {
        if (name === 'cd' || name === 'pushd') return isOwn(operands(args)[0] ?? '~', folder)
        if (name === 'git') return !args.some((arg, at) => /^(?:-C|--git-dir|--work-tree)$/.test(args[at - 1] ?? '') && !isOwn(arg, folder)) // prettier-ignore
        const end = args.findIndex((arg) => /^[-(!]/.test(arg))
        if (name === 'find') return args.slice(0, end < 0 ? args.length : end).every((arg) => isOwn(arg, folder)) // prettier-ignore
        // What `xargs` hands over nobody can read here.
        return !before.some((word) => /(?:^|\/)xargs$/.test(word)) || !DELETES.has(name ?? '')
      }),
    }
    const defined = new Set(
      [...command.matchAll(/([\w-]+)\s*\(\s*\)/g)].map(([, name]) => name!.toLowerCase()),
    )
    for (const program of programs) {
      const { name, path, args, before } = program
      const own = name !== null && defined.has(name) && !path.includes('/')
      const found = kindsOfStarted(program, scene)
      // What the function does stands in the command itself.
      for (const kind of found)
        if (!(own && kind === 'unknown' && args.length === 0)) kinds.add(kind)
      if (own && found.every((kind) => kind === 'unknown')) kinds.add('read')
      if (found.includes('code')) {
        const setting = [...before, ...args].find((word) => FINDS_THIS.test(word))
        if (setting !== undefined) code.add(setting)
        if (name !== null) code.add(codeName(name, path, args))
      }
      if (name !== null)
        fetches ||= fetchesWords(name, args, name === 'git' ? operands(args.filter((arg, at) => !/^(?:-C|-c)$/.test(args[at - 1] ?? '')))[0] : undefined) // prettier-ignore
    }
  } catch {
    kinds.add('unknown')
  }
  return { kinds: kinds.size > 0 ? [...kinds] : ['unknown'], code: [...code].sort(), fetches }
}
