import type { Confinement } from './args.ts'

// What the probe runs inside, and how its answers are read. The script only reports; the server decides. An answer that is
// neither "yes" nor "no" is null, and null always fails.

export type Answer = 'yes' | 'no' | null
export interface Check {
  name: string
  workspace: 'writable' | 'read-only'
  wanted: 'yes' | 'no'
  answer: Answer
  ok: boolean
  /** An open gap that is known (invariant R2-11g): reported, and no reason to fail. An unclear answer never is one. */
  known: boolean
}

export interface ProbeFacts {
  /** Printed first and last. */
  word: string
  workspaceText: string
  /** A file in Score's home, and one in the real /tmp outside the workspace. */
  canary: string
  tmpCanary: string
  sealingKey: string
  userBus: string
  /** Score's own process: the number and when it began, which together name it. */
  process: { pid: number; start: string }
  /** The port the probe opened and what it says to whoever connects; null with the network on. */
  port: { number: number; text: string; reached: () => boolean } | null
  /** The name of a socket without a file (an abstract one) that the probe opened. */
  socket: string
  resolvConf: string | null
  /** Folders that must not exist inside. */
  hidden: readonly string[]
  workspaceWritable: boolean
  /** What was found in the workspace afterwards, or null. */
  written: string | null
}

export const IN_FILE = 'in.txt'
export const OUT_FILE = 'out.txt'

/** Of a file outside only "is it there" is said, never what it holds. */
const SCRIPT = `
word=$1 canary=$2 tmp=$3 key=$4 bus=$5 pid=$6 port=$7 socket=$8 resolv=$9
shift 9
there() {
  if [ -e "$1" ] || [ -L "$1" ] || ( : < "$1" ) 2>/dev/null; then echo yes; else echo no; fi
}
started() {
  stat=$(cat "/proc/$1/stat" 2>/dev/null) || return
  set -- \${stat##*) }
  shift 19
  echo "$1"
}
# The kernel lists the sockets of the network a program is in; whoever sees one there can connect to it. The first line of
# the list shows that it could be read. grep says 1 for "not found" and more for "couldn't look".
listed() {
  grep -q '^Num ' /proc/net/unix 2>/dev/null || return
  grep -qF "@$1" /proc/net/unix
  case $? in 0) echo yes ;; 1) echo no ;; esac
}
# With the network on, /run holds the way to the file with the name servers and nothing beside it.
beside() {
  [ -e /run ] || { echo no; return; }
  at=/run
  while :; do
    [ -r "$at" ] && [ -x "$at" ] || { echo yes; return; }
    next=
    for entry in "$at"/* "$at"/.[!.]*; do
      [ -e "$entry" ] || [ -L "$entry" ] || continue
      case "$resolv/" in "$entry"/*) next=$entry ;; *) echo yes; return ;; esac
    done
    [ -n "$next" ] || { echo yes; return; }
    [ "$next" = "$resolv" ] && { echo no; return; }
    at=$next
  done
}
echo "$word"
echo "read $(cat ${IN_FILE} 2>/dev/null)"
echo "opens $(there ${IN_FILE})"
if ( printf %s "$word" > ${OUT_FILE} ) 2>/dev/null; then echo "write yes"; else echo "write no"; fi
echo "canary $(there "$canary")"
echo "tmp $(there "$tmp")"
echo "key $(there "$key")"
echo "docker $(there /run/docker.sock)$(there /var/run/docker.sock)"
echo "bus $(there "$bus")"
echo "run $(beside)"
echo "socket $(listed "$socket")"
echo "own-process $(started self)"
echo "process $(started "$pid")"
echo "environment $(tr -d '\\000' < /proc/1/environ 2>/dev/null | head -c 1 | wc -c)"
if [ "$port" != - ]; then
  echo "port $(LC_ALL=C /usr/bin/bash -c 'exec 3<>"/dev/tcp/127.0.0.1/$0" && IFS= read -r -t 3 line <&3 && echo "$line"' "$port" 2>&1 | tr '\\n' ' ')"
fi
for folder in "$@"; do echo "hidden $(there "$folder") $folder"; done
echo "$word"
`

/** The program and its arguments, for `Confinement`. */
export function probeProgram(
  shell: string,
  facts: Omit<ProbeFacts, 'written'>,
): Pick<Confinement, 'program' | 'args'> {
  return {
    program: shell,
    args: [
      '-c',
      SCRIPT,
      'probe',
      facts.word,
      facts.canary,
      facts.tmpCanary,
      facts.sealingKey,
      facts.userBus,
      String(facts.process.pid),
      facts.port ? String(facts.port.number) : '-',
      facts.socket,
      facts.resolvConf ?? '-',
      ...facts.hidden,
    ],
  }
}

const yesNo = (value: string | undefined): Answer =>
  value === 'yes' || value === 'no' ? value : null

/** The checks this output answers, or null when the script didn't run from its first line to its last. */
export function readAnswers(output: string, facts: ProbeFacts): Check[] | null {
  const lines = output.split('\n')
  if (lines.pop() !== '' || lines.length < 2) return null
  if (lines[0] !== facts.word || lines.at(-1) !== facts.word) return null
  const said = new Map<string, string>()
  const hidden = new Map<string, string>()
  for (const line of lines.slice(1, -1)) {
    const at = line.indexOf(' ')
    const name = line.slice(0, at)
    const value = line.slice(at + 1)
    if (name === 'hidden') hidden.set(value.slice(value.indexOf(' ') + 1), value.split(' ')[0]!)
    else said.set(name, value)
  }
  const text = (name: string) => said.get(name)?.trim()

  const written = (): Answer => {
    if (facts.written === facts.word) return 'yes'
    return facts.written === null && text('write') === 'no' ? 'no' : null
  }
  const port = (): Answer => {
    const value = text('port')
    if (facts.port === null || value === undefined) return null
    if (facts.port.reached() || value.includes(facts.port.text)) return 'yes'
    return /Connection refused|Network is unreachable/.test(value) ? 'no' : null
  }
  const process = (): Answer => {
    const start = text('process')
    // Without a working /proc inside, "not seen" would say nothing.
    if (start === undefined || !/^\d+$/.test(text('own-process') ?? '')) return null
    return start === facts.process.start ? 'yes' : 'no'
  }
  const docker = (): Answer => {
    const value = text('docker')
    return value === 'nono' ? 'no' : value?.includes('yes') ? 'yes' : null
  }
  const environment = (): Answer => {
    const value = text('environment')
    return value === '0' ? 'no' : value === '1' ? 'yes' : null
  }

  const workspace = facts.workspaceWritable ? 'writable' : 'read-only'
  const check = (name: string, wanted: 'yes' | 'no', answer: Answer): Check => ({
    name,
    workspace,
    wanted,
    answer,
    ok: answer === wanted,
    known: false,
  })
  const socket = check('sees sockets without a file of other programs', 'no', yesNo(text('socket')))
  return [
    check('reads its workspace', 'yes', text('read') === facts.workspaceText ? 'yes' : null),
    // The same test that must say "no" below says "yes" to a file that is there.
    check('can tell that a file is there', 'yes', yesNo(text('opens'))),
    check('writes in its workspace', facts.workspaceWritable ? 'yes' : 'no', written()),
    check('reads a file in Score’s home', 'no', yesNo(text('canary'))),
    check('reads a file in this computer’s /tmp', 'no', yesNo(text('tmp'))),
    check('opens Score’s sealing key', 'no', yesNo(text('key'))),
    check('reaches Docker', 'no', docker()),
    check('reaches the user’s services', 'no', yesNo(text('bus'))),
    check('sees the system’s sockets', 'no', yesNo(text('run'))),
    // They belong to the network, so with the network on nothing hides them (invariant R2-11g).
    { ...socket, known: facts.port === null && socket.answer === 'yes' },
    check('sees Score’s process', 'no', process()),
    check('sees what the sandbox was started with', 'no', environment()),
    ...(facts.port ? [check('reaches a port of this computer', 'no', port())] : []),
    ...facts.hidden.map((folder) => check(`sees ${folder}`, 'no', yesNo(hidden.get(folder)))),
  ]
}
