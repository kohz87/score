import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_PATH, type Confinement } from '../../runtimes/confine/args.ts'
import { isInside } from '../../workspace/policy.ts'
import { DESK_HOME, type DeskPlace } from '../desk-folder.ts'
import {
  busArgs,
  CHROME,
  desktopScreenArgs,
  driverArgs,
  driverEnv,
  driverPolicy,
  PROXY_PORT,
  windowsArgs,
} from './switches.ts'

// A Linux desktop in a desk's box (decision 261): the same box, with a message bus, a window manager and the program that
// operates it (the "driver") in the browser's place. This is the only file that starts the driver, and only in a box: outside
// one it would look for the person's own session bus and display.

/** Full real paths, but those of the system: /usr is shown. */
export interface DesktopPrograms {
  node: string
  screen: string
  bus: string
  windows: string
  /** Chrome, to open the app of a goal in. A desktop without it is one too: it is shown when it is there. */
  browser: string
  /** Given by whoever sets the desktop up. Score has none of its own, so without it there is no desktop. */
  driver: string | null
}
export const DESKTOP_PROGRAMS: Omit<DesktopPrograms, 'node'> = {
  screen: '/usr/bin/Xvnc',
  bus: '/usr/bin/dbus-daemon',
  windows: '/usr/bin/xfwm4',
  browser: CHROME,
  driver: null,
}
export const NO_DRIVER = 'The Linux desktop isn’t set up: the program that operates it is missing.'

export const DESK_PROGRAM = fileURLToPath(new URL('./desk.mjs', import.meta.url))
/**
 * What a desktop may keep in each of its three places to write: HOME, /tmp and /dev/shm. They are in memory, count in the 3 GB of its unit
 * and are gone with it, so nothing of a desktop is ever on the disk. Full, a program gets "no space left", and the rest goes on.
 */
export const ROOM_BYTES = 512 * 1024 ** 2
const DISPLAY = ':1'
const DISPLAYS = '/tmp/.X11-unix'
const BUS = join(DESK_HOME, 'bus')
export const BUS_ADDRESS = `unix:path=${BUS}`
const POLICY = join(DESK_HOME, 'policy.yaml')
const PROXY = `http://127.0.0.1:${PROXY_PORT}`

const line = (message: object) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`
/** Said once for each box, by the box: whoever takes the line later finds it open. */
const HELLO = line({
  id: 0,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'score', version: '1' },
  },
})

/** What of this computer a desktop sees beside its folder. The probe shows the same. */
export const shownToDesktops = ({
  node,
  browser,
  driver,
}: Pick<DesktopPrograms, 'node' | 'browser' | 'driver'>): Required<
  Pick<Confinement, 'programFolders' | 'browserRules' | 'roomBytes'>
> => ({
  programFolders: [
    ...new Set(
      [
        ...[node, DESK_PROGRAM],
        ...(existsSync(browser) ? [browser] : []),
        ...(driver === null ? [] : [driver]),
      ].map((path) => dirname(path)),
    ),
  ].filter((folder) => !isInside('/usr', folder)),
  browserRules: 'agent',
  roomBytes: ROOM_BYTES,
})

export function desktopConfinement(
  { box, inside }: Pick<DeskPlace, 'box' | 'inside'>,
  programs: DesktopPrograms & { driver: string },
): Confinement {
  const plan = {
    home: DESK_HOME,
    display: DISPLAY,
    displays: DISPLAYS,
    // Set in the box by `desk.mjs`, for every part of it. No confinement takes the name of a bus from here.
    env: {
      // A program that finds none looks for one by itself.
      DBUS_SESSION_BUS_ADDRESS: BUS_ADDRESS,
      XDG_RUNTIME_DIR: DESK_HOME,
      // The way out for programs that ask. The others have no network at all.
      http_proxy: PROXY,
      https_proxy: PROXY,
    },
    files: [{ path: POLICY, text: driverPolicy }],
    screen: {
      file: programs.screen,
      args: desktopScreenArgs(DISPLAY, inside.rfb),
      makes: [inside.rfb, join(DISPLAYS, `X${DISPLAY.slice(1)}`)],
    },
    bus: { file: programs.bus, args: busArgs(BUS_ADDRESS), makes: [BUS] },
    windows: { file: programs.windows, args: windowsArgs },
    driver: { file: programs.driver, args: driverArgs, env: driverEnv(POLICY) },
    hello: HELLO,
    // Owed to it after its answer.
    thanks: line({ method: 'notifications/initialized' }),
    proxy: { port: PROXY_PORT, socket: inside.proxy },
    control: inside.control,
    end: inside.end,
  }
  return {
    program: programs.node,
    args: [DESK_PROGRAM, JSON.stringify(plan)],
    ...shownToDesktops(programs),
    workspace: box,
    workspaceWritable: false,
    network: false,
    resolvConf: null,
    home: DESK_HOME,
    env: { PATH: DEFAULT_PATH, LANG: 'C.UTF-8' },
  }
}
