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
  /** Only when `<folder>/.git/hooks` is a real folder: Docker would follow a link (`workspace-hooks.ts`). */
  hooksReadOnly: boolean
  network: boolean
  uid: number
  gid: number
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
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

/** `program` begins with a full path: the image's own start script would look for a bare name in the workspace first. */
export function createArgs(t: DockerTarget, program: readonly string[]): string[] {
  checked(isInstallationId(t.installationId), 'the installation id')
  checked(UUID.test(t.sandboxId), 'the sandbox id')
  const problem = folderProblem(t.folder)
  checked(problem === null, problem ?? '')
  for (const id of [t.uid, t.gid]) checked(Number.isSafeInteger(id) && id >= 0, 'the user')
  checked(t.uid !== 0, 'Score runs as root')
  checked(program[0]?.startsWith('/') === true, 'the program isn’t a full path')
  checked(!program.some((part) => part.includes('\0')), 'the program has a NUL character')
  const image = imageRef(t.image)
  return [
    'create',
    '-i',
    ...['--pull', 'never'],
    ...['--name', `score-${installation8(t.installationId)}-t-${t.sandboxId}`],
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
    ...['--mount', `type=bind,src=${t.folder},dst=/workspace`],
    ...(t.hooksReadOnly
      ? ['--mount', `type=bind,src=${t.folder}/.git/hooks,dst=/workspace/.git/hooks,readonly`]
      : []),
    ...['--workdir', '/workspace'],
    image,
    ...program,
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
