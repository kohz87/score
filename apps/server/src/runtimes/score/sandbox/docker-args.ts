import { posix } from 'node:path'
import { installation8, isInstallationId } from '../../../installation-identity.ts'

// Every command line Score gives to `docker` for a sandbox (RT-runtime.md 7.3). The options are fixed: no function takes
// one more, nor a mount or a variable, and nothing of the environment is read.

export interface DockerTarget {
  installationId: string
  /** A lower-case uuid. */
  sandboxId: string
  /** `digest`: `sha256:` and 64 hexadecimal characters. */
  image: { name: string; digest: string }
  /** The workspace, as a real path. */
  folder: string
  /**
   * An empty read-only folder over `<folder>/.git/hooks`. Only when that is a real folder, or Docker would make it. Nothing
   * of this computer is shown there: a second mount of the workspace could be swapped for a link before the start.
   */
  hooksReadOnly: boolean
  network: boolean
  uid: number
  gid: number
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const NAME = /^score-[0-9a-f]{8}-t-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const CONTAINER_ID = /^[0-9a-f]{64}$/
const DIGEST = /^sha256:[0-9a-f]{64}$/
const IMAGE_NAME = /^[a-z0-9]+(?:[._/:-]+[A-Za-z0-9]+)*$/
const LABEL = 'score.installation'

export const isContainerId = (value: string): boolean => CONTAINER_ID.test(value)

/** Why this folder can't be written into `--mount`, or null. */
export function folderProblem(folder: string): string | null {
  if (!folder.startsWith('/')) return 'The workspace isn’t a full path.'
  if (/[,"'`\\\p{Cc}\u2028\u2029]/u.test(folder))
    return 'The workspace’s path has a comma, a quote, a backslash or a control character.'
  // A name that isn't UTF-8 is read as another name, and Docker would be given that one.
  if (!folder.isWellFormed() || folder.includes('\uFFFD'))
    return 'The workspace’s path has a character that can’t be read.'
  if (posix.resolve(folder) !== folder) return 'The workspace isn’t written as a real path.'
  if (folder === '/') return 'The whole computer can’t be a workspace.'
  return null
}

function checked(ok: boolean, what: string): asserts ok {
  if (!ok) throw new TypeError(`A sandbox can’t be made: ${what}`)
}

/** `<name>@sha256:…`, so that no other image can be meant. */
export function imageRef(image: DockerTarget['image']): string {
  checked(IMAGE_NAME.test(image.name), 'the image has no usable name')
  checked(DIGEST.test(image.digest), 'the image has no digest')
  return `${image.name}@${image.digest}`
}

/** The name a container has before anybody knows its id. */
export function containerName(installationId: string, sandboxId: string): string {
  checked(isInstallationId(installationId), 'the installation id')
  checked(UUID.test(sandboxId), 'the sandbox id')
  return `score-${installation8(installationId)}-t-${sandboxId}`
}

/**
 * `program` begins with a full path and is the container's entry point: the image's own start script would look for a bare
 * name in the workspace, and would run a missing program as a file for Node.
 */
export function createArgs(t: DockerTarget, program: readonly string[]): string[] {
  const name = containerName(t.installationId, t.sandboxId)
  const problem = folderProblem(t.folder)
  checked(problem === null, problem ?? '')
  for (const id of [t.uid, t.gid]) checked(Number.isSafeInteger(id) && id >= 0, 'the user')
  checked(t.uid !== 0, 'Score runs as root')
  const [entry, ...rest] = program
  checked(entry?.startsWith('/') === true, 'the program isn’t a full path')
  checked(!program.some((part) => part.includes('\0')), 'the program has a NUL character')
  const image = imageRef(t.image)
  return [
    'create',
    '-i',
    ...['--pull', 'never'],
    ...['--name', name],
    ...['--label', `${LABEL}=${t.installationId}`],
    ...['--network', t.network ? 'bridge' : 'none'],
    '--read-only',
    ...['--tmpfs', '/tmp:size=512m'],
    ...['--env', 'HOME=/tmp'],
    ...['--cap-drop', 'ALL'],
    ...['--security-opt', 'no-new-privileges'],
    ...['--user', `${t.uid}:${t.gid}`],
    ...['--pids-limit', '512'],
    ...['--memory', '2g'],
    ...['--cpus', '2'],
    // Docker would write all output to this computer's disk, without a limit.
    ...['--log-driver', 'none'],
    ...['--mount', `type=bind,src=${t.folder},dst=/workspace`],
    ...(t.hooksReadOnly ? ['--tmpfs', '/workspace/.git/hooks:ro'] : []),
    ...['--workdir', '/workspace'],
    ...['--entrypoint', entry],
    image,
    ...rest,
  ]
}

function container(id: string): string {
  checked(isContainerId(id), 'not a container id')
  return id
}

export const startArgs = (containerId: string): string[] => [
  'start',
  '--attach',
  '--interactive',
  container(containerId),
]

export const killArgs = (containerId: string): string[] => ['rm', '--force', container(containerId)]

/** The same for one whose id Docker never told. `name`: from `containerName`. */
export function killNamedArgs(name: string): string[] {
  checked(NAME.test(name), 'not a container name')
  return ['rm', '--force', name]
}

/** When it was started, its state and its exit code: what Docker itself says of the program. */
export const stateArgs = (containerId: string): string[] => [
  'container',
  'inspect',
  '--format',
  '{{.State.StartedAt}} {{.State.Status}} {{.State.ExitCode}}',
  container(containerId),
]

/** Every container of this installation, running or not. */
export function listArgs(installationId: string): string[] {
  checked(isInstallationId(installationId), 'the installation id')
  return ['ps', '-aq', '--no-trunc', '--filter', `label=${LABEL}=${installationId}`]
}

export const versionArgs = (): string[] => ['version', '--format', '{{.Server.Os}}']

/** The digests an image was pulled under. `image`: exactly this one, or whatever has its name now. */
export const imageArgs = (image: DockerTarget['image'], byName = false): string[] => [
  'image',
  'inspect',
  '--format',
  '{{json .RepoDigests}}',
  byName ? imageRef(image).split('@')[0]! : imageRef(image),
]
