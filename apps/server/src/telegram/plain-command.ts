import { checkCommand } from '../domain/engine/command-check/check.ts'
import { normalise } from '../domain/engine/command-check/normalise.ts'
import { TOO_COMPLEX } from '../domain/engine/command-check/score-patterns.ts'
import { split, type Simple } from '../domain/engine/command-check/split.ts'
import { programOf } from '../domain/engine/command-check/words.ts'

// Whether a command may be answered from a phone (RT.U5-2, 5): only when Score reads it to its end and knows each program that
// it starts. Whatever isn't sure is answered in Score, so a program too many on these lists costs a walk and nothing else.

const set = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/))

/** Programs that take other rights. Looked for in every text, also inside what another program is given. */
const RIGHTS = set(
  `sudo sudoedit sudo-rs doas doasedit su pkexec run0 systemd-run machinectl runuser setpriv gosu su-exec dzdo sudoreplay visudo`,
)
/** Words of the shell itself that give others another meaning, or run a text. */
const BUILTINS = set(
  'source eval trap alias unalias export declare typeset readonly local set enable hash complete function',
)
/** Programs that start others where nobody sees it: later, elsewhere, as somebody else, or from a text or a file. */
const STARTS_OTHERS = set(`
  please super calife ksu newgrp sg login capsh runcon nsenter unshare chroot pivot_root bwrap firejail fakeroot proot
  at batch crontab anacron fcrontab incrontab systemctl service loginctl busctl dbus-send gdbus qdbus start-stop-daemon
  daemonize daemon run-parts run-one run-this-one initctl launchctl
  ssh scp sftp sshpass autossh mosh rsh rlogin rexec telnet pssh ansible ansible-playbook salt fab nc ncat netcat socat
  docker podman nerdctl buildah ctr crictl kubectl oc helm lxc lxc-attach incus vagrant virsh qemu flatpak flatpak-spawn snap
  distrobox toolbox
  sh bash zsh ksh mksh dash ash fish csh tcsh rbash pwsh powershell
  tmux screen dtach abduco script expect unbuffer parallel sem rush strace ltrace gdb lldb valgrind perf rr catchsegv
  chpst softlimit setuidgid envuidgid envdir setlock s6-setuidgid cgexec prlimit numactl cpulimit setarch linux32 linux64
  choom uclampset ld.so ld-linux.so.2 ld-linux-x86-64.so.2 ld-linux-aarch64.so.1 nsrun pipexec dbus-run-session xvfb-run
  gnome-terminal konsole xterm xdg-open open entr watchexec nodemon inotifywait
  awk gawk mawk nawk sed gsed ed ex vi vim nvim view emacs emacsclient nano less more most pg split csplit m4 dc bc
  npx bunx pnpx uvx pipx dlx corepack
`)
/** They run a text from what is piped into them, unless a file comes first. */
const INTERPRETER =
  /^(?:py|pypy\d*|python[\d.]*|node|nodejs|perl[\d.]*|ruby[\d.]*|php[\d.]*|lua[\d.]*|luajit|tclsh[\d.]*|wish|bun|deno|tsx|ts-node|rscript|r|julia|ghci?|irb|osascript|guile|racket|clojure|groovy|scala|jshell|sqlite3|psql|mysql|mariadb)$/
/** `--pager=x`, `-to-command x`: what comes after it is a program. */
const NAMES_PROGRAM =
  /^(?!--no-)--?[\w-]*(?:command|cmd|program|prog|exec|action|rsh|pager|editor|shell|hook|script|helper|plugin|interpreter)(?:=|$)/i
const FIND_RUNS = set('-exec -execdir -ok -okdir')
const PLAIN = /^(?:[a-z0-9_][\w.+-]*|\[|\[\[|:)$/
const ASSIGNMENT = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/

const isListed = (name: string) => RIGHTS.has(name) || STARTS_OTHERS.has(name)

/** Options by which this program starts another one that no list would see. */
function handsOn(name: string, args: readonly string[]): boolean {
  if (args.some((arg) => NAMES_PROGRAM.test(arg) && !(name === 'find' && FIND_RUNS.has(arg))))
    return true
  switch (name) {
    case 'git':
      // `git -c alias.x='!…' x`.
      return args.some((arg) => /^-c|^--(?:config-env|exec-path)/.test(arg))
    case 'tar':
      return args.some((arg, at) => /^-[A-Za-z]*[IF]/.test(arg) || (at === 0 && /[IF]/.test(arg)))
    case 'rsync':
      return args.some((arg) => /^-[A-Za-z]*e/.test(arg))
    case 'zip':
      return args.some((arg) => /^-[A-Za-z]*T/.test(arg))
    case 'npm':
    case 'pnpm':
    case 'yarn':
      return args.some((arg) => ['exec', 'x', 'dlx', 'create', 'init'].includes(arg))
  }
  return INTERPRETER.test(name) && !/^[^-]/.test(args[0] ?? '')
}

function isPlain({ words, program, wrappers }: Simple): boolean {
  const names = words.map((word) => programOf(word))
  // Also as a word of another one, that may start it: `anything sudo ls`.
  if (names.some(({ name }) => isListed(name))) return false
  const before = program < 0 ? words : words.slice(0, program)
  // `PAGER=x git log`: a program named by a variable.
  if (before.some((word) => ASSIGNMENT.test(word))) return false
  // `xargs -I X X`: the program comes from what is read.
  for (const at of wrappers)
    if (names[at]!.name === 'xargs' && before.slice(at).some((word) => /^(?:-[iI]|--replace)/.test(word)))
      return false // prettier-ignore
  if (program < 0) return true
  const { name, rest } = names[program]!
  if (BUILTINS.has(name)) return false
  return rest === '' && PLAIN.test(name) && !handsOn(name, words.slice(program + 1))
}

/**
 * Whether a text of any kind names a program that takes other rights. JSON writes a backslash twice and a line break as `\n`, so
 * it is also read without them.
 */
export const namesRights = (text: string): boolean =>
  [text, text.replace(/\\+[nrt]/g, ' '), text.replaceAll('\\', '')].some((one) =>
    normalise(one)
      .split(/[^\w.+-]+/)
      .some((word) => RIGHTS.has(word.toLowerCase())),
  )

export function isPlainCommand(command: string): boolean {
  const check = checkCommand(command)
  if (check.kind === 'blocked') return false
  if (check.kind === 'match' && (check.partial || check.keys.includes(TOO_COMPLEX))) return false
  const { commands } = split(command)
  return commands.length > 0 && commands.every(isPlain) && !namesRights(command)
}
