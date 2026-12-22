import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  containerName,
  createArgs,
  imageArgs,
  isContainerId,
  startArgs,
  versionArgs,
} from './docker-args.ts'
import { askDocker, isRemote, type DockerClient } from './docker-client.ts'
import type { DockerDeps } from './docker-run.ts'
import { createRemover } from './removal.ts'

// Does Docker give the sandbox that was asked for? A container is made exactly as for a command, and tries.

export type DockerProbe = { ready: true } | { ready: false; reason: string }

export interface DockerProbeDeps
  extends DockerClient, Pick<DockerDeps, 'installationId' | 'image' | 'user' | 'leftoversListed'> {
  /** Score's home: a file is put there that the container must not see. */
  home: string
}

export const PROBE_REASONS = {
  notRunning: 'Docker isn’t running.',
  remote: 'Docker runs on another computer.',
  noImage: 'The sandbox image isn’t on this computer yet.',
  changed: 'The sandbox image has changed.',
  wall: 'The sandbox didn’t hold what it should.',
} as const

const ANSWER_MS = 10_000
const PROGRAM_MS = 30_000
const AGAIN_MS = 60_000

/** Fixed text: the word and the hidden file's path are arguments. Every line says how a wall was found. */
const PROGRAM = `word=$1 hidden=$2
yes() { if "$@" 2>/dev/null; then echo yes; else echo no; fi; }
write() { (printf %s "$word" > "$1") 2>/dev/null; }
status() { while read -r name value; do [ "$name" = "$1:" ] && echo "$value"; done < /proc/self/status; }
root() { while read -r _ at _ options _; do [ "$at" = / ] && echo "\${options%%,*}"; done < /proc/mounts; }
nets() { while read -r name _; do case $name in *:*) printf '%s ' "\${name%%:*}";; esac; done < /proc/net/dev; }
echo "$word"
echo "workspace $(yes write /workspace/out)"
echo "tmp $(yes write /tmp/out)"
echo "usr $(yes write /usr/score-probe)"
echo "root $(root)"
echo "user $(id -u):$(id -g)"
echo "bounding $(status CapBnd)"
echo "privileges $(status NoNewPrivs)"
echo "socket $(yes test -e /var/run/docker.sock)$(yes test -e /run/docker.sock)"
echo "hidden $(yes test -e "$hidden")"
echo "nets $(nets)"
echo "$word"
`

const expected = (word: string, user: DockerProbeDeps['user']) =>
  [
    word,
    'workspace yes',
    'tmp yes',
    'usr no',
    'root ro',
    `user ${user.uid}:${user.gid}`,
    'bounding 0000000000000000',
    'privileges 1',
    'socket nono',
    'hidden no',
    'nets lo ',
    word,
    '',
  ].join('\n')

/** Whether the image is here under the digest it was chosen by. Never a pull. */
async function imageProblem(
  deps: DockerProbeDeps,
  image: { name: string; digest: string },
): Promise<string | null> {
  const digests = await askDocker(deps, imageArgs(image), ANSWER_MS)
  if (digests === null) return PROBE_REASONS.notRunning
  if (digests.code === 0)
    return digests.out.includes(`@${image.digest}"`) ? null : PROBE_REASONS.changed
  const missing = (err: string) => /no such (?:image|object)/i.test(err)
  if (!missing(digests.err)) return PROBE_REASONS.wall
  const named = await askDocker(deps, imageArgs(image, true), ANSWER_MS)
  if (named?.code === 0) return PROBE_REASONS.changed
  return named !== null && missing(named.err) ? PROBE_REASONS.noImage : PROBE_REASONS.notRunning
}

/** True when each wall was seen to stand. Whatever is unclear is false. */
async function wallsHold(
  deps: DockerProbeDeps,
  image: { name: string; digest: string },
): Promise<boolean> {
  const word = randomBytes(16).toString('hex')
  const hidden = join(deps.home, `docker-canary-${word}`)
  // It has no row: rows belong to a run. Its label is enough for the next start to find it.
  const remover = createRemover(deps, () => undefined)
  const sandboxId = randomUUID()
  let folder: string | undefined
  try {
    writeFileSync(hidden, word, { mode: 0o600, flag: 'wx' })
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'score-docker-')))
    chmodSync(folder, 0o700)
    const args = createArgs(
      {
        installationId: deps.installationId,
        sandboxId,
        image,
        folder,
        hooksReadOnly: false,
        network: false,
        ...deps.user,
      },
      ['/bin/sh', '-c', PROGRAM, 'sh', word, hidden],
    )
    const made = await askDocker(deps, args, PROGRAM_MS)
    const containerId = made?.out.trim() ?? ''
    if (made?.code !== 0 || !isContainerId(containerId)) {
      remover.removeNamed(containerName(deps.installationId, sandboxId))
      return false
    }
    const said = await askDocker(deps, startArgs(containerId), PROGRAM_MS)
    const removed = await remover.remove({ id: null, runId: null, containerId })
    return (
      removed &&
      said?.code === 0 &&
      said.out === expected(word, deps.user) &&
      readFileSync(join(folder, 'out'), 'utf8') === word
    )
  } catch {
    return false
  } finally {
    rmSync(hidden, { force: true })
    if (folder) rmSync(folder, { recursive: true, force: true })
  }
}

/** One probe. Never throws. */
export async function probeDocker(deps: DockerProbeDeps): Promise<DockerProbe> {
  const no = (reason: string): DockerProbe => ({ ready: false, reason })
  if (isRemote(deps.dockerHost)) return no(PROBE_REASONS.remote)
  const version = await askDocker(deps, versionArgs(), ANSWER_MS)
  // Not listed: the clean-up would take the test container for one that was left.
  if (version?.code !== 0 || !deps.leftoversListed()) return no(PROBE_REASONS.notRunning)
  if (version.out.trim() !== 'linux') return no(PROBE_REASONS.wall)
  const image = deps.image()
  if (image === null) return no(PROBE_REASONS.noImage)
  const problem = await imageProblem(deps, image)
  if (problem !== null) return no(problem)
  return (await wallsHold(deps, image)) ? { ready: true } : no(PROBE_REASONS.wall)
}

/** Asks Docker at most once a minute; between two probes the last answer stands. */
export function dockerProbe(deps: DockerProbeDeps): () => Promise<DockerProbe> {
  let last: { at: number; answer: Promise<DockerProbe> } | undefined
  return () => {
    const now = deps.clock.now()
    if (last === undefined || now - last.at >= AGAIN_MS || now < last.at)
      last = { at: now, answer: probeDocker(deps) }
    return last.answer
  }
}
