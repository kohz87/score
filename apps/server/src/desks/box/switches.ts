// What a desk's screen and browser are started with. Measured in docs/design/SPIKE-desk.md. Nobody else writes these
// (test/desks/switches.test.ts), and nothing a page, an agent or a person says becomes one.

/** On the box's own 127.0.0.1, which only the box can reach. */
export const PROXY_PORT = 3128
export const SIZE = { width: 1440, height: 900 }

/** Each with its reason. */
export const BROWSER_SWITCHES: readonly (readonly [name: string, reason: string])[] = [
  ['--no-sandbox', 'its own sandbox can’t start in the box (SIGTRAP): the box is the wall'],
  ['--test-type', 'no bar that warns of the switch above'],
  ['--remote-debugging-pipe', 'the control line, on two pipes and no port'],
  ['--window-position=0,0', 'no window manager places the window'],
  [`--window-size=${SIZE.width},${SIZE.height}`, 'the window fills the screen'],
  [`--proxy-server=http://127.0.0.1:${PROXY_PORT}`, 'the way out is Score’s proxy, names included'],
  ['--proxy-bypass-list=<-loopback>', 'also for localhost: without this Chrome goes there itself'],
  ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp', 'WebRTC only through the proxy'],
  ['--disable-quic', 'the proxy carries no UDP'],
  ['--no-first-run', 'no welcome page'],
  ['--no-default-browser-check', 'no question about the default browser'],
  ['--hide-crash-restore-bubble', 'no “Restore pages?” over the page after Score was stopped hard'],
  ['--disable-search-engine-choice-screen', 'no question about the search engine'],
  ['--search-engine-choice-country=', 'the same question, by country'],
  ['--password-store=basic', 'there is no keyring in the box to ask'],
  ['--disable-sync', 'nothing of the profile leaves'],
  ['--disable-extensions', 'nothing beside the pages'],
  ['--disable-default-apps', 'nothing beside the pages'],
  ['--disable-background-networking', 'calls home that no page asked for'],
  ['--disable-component-update', 'calls home that no page asked for'],
  ['--disable-domain-reliability', 'reports to Google'],
  ['--disable-breakpad', 'crash reports could hold what is on a page'],
  ['--metrics-recording-only', 'usage numbers aren’t sent'],
  ['--no-pings', 'pages can’t report clicks to others'],
  ['--disable-gpu', 'the box has no graphics device'],
  [
    '--disable-features=OptimizationHints,OptimizationGuideModelDownloading,MediaRouter,Translate,' +
      'AutofillServerCommunication,CertificateTransparencyComponentUpdater,NetworkTimeServiceQuerying,' +
      'BackForwardCache,Prerender2',
    'more calls home, looking for devices in the network, and pages that come back or are made ready without a word on the control line',
  ],
]

export const browserArgs = (profile: string): string[] => [
  `--user-data-dir=${profile}`,
  ...BROWSER_SWITCHES.map(([name]) => name),
  'about:blank',
]

/** Its full real path. */
export const CHROME = '/opt/google/chrome/chrome'

/** Of a browser that is Score's alone: a desktop has a window manager, and nobody holds its Chrome. */
const FOR_SCORE = ['--remote-debugging-pipe', '--window-position', '--window-size']
/**
 * A page in the Chrome of a Linux desktop; the same one again when it runs already. In a window of its own: the driver waits
 * for one, and calls a new tab a program that didn't start.
 */
export const desktopChromeArgs = (profile: string, address: string): string[] => [
  `--user-data-dir=${profile}`,
  ...BROWSER_SWITCHES.map(([name]) => name).filter(
    (name) => !FOR_SCORE.includes(name.split('=')[0]!),
  ),
  ...['--start-maximized', '--new-window'],
  address,
]

/** Only a socket as a file, for its owner. It needs no password: the folder it is reached through is Score's alone. */
export const screenArgs = (display: string, socket: string): string[] => [
  display,
  ...['-geometry', `${SIZE.width}x${SIZE.height}`, '-depth', '24'],
  ...['-rfbport', '-1', '-rfbunixpath', socket, '-rfbunixmode', '0600'],
  ...['-SecurityTypes', 'None', '-nolisten', 'tcp', '-AlwaysShared'],
]

/** A desktop's clipboard lives and dies in its box. A browser has no such switch: Score's viewer drops what comes. */
export const desktopScreenArgs = (display: string, socket: string): string[] => [
  ...screenArgs(display, socket),
  ...['-SendCutText=0', '-AcceptCutText=0', '-SendPrimary=0', '-SetPrimary=0'],
]

/** One bus for the box, by address: what starts there never looks for another one. */
export const busArgs = (address: string): string[] => [
  ...['--session', '--nofork', '--nopidfile', `--address=${address}`],
]

/** Shadows and see-through windows cost memory and show nothing. */
export const windowsArgs: readonly string[] = ['--compositor=off']

/** MCP on its own stdin and stdout, with one tool for each action. */
export const driverArgs: readonly string[] = ['mcp', '--legacy-mcp']

/** All that Score calls, and so all that the program may do: no scripts, browser, recording, clipboard or settings. */
export const DRIVER_TOOLS = [
  'get_desktop_state',
  'list_windows',
  'launch_app',
  'bring_to_front',
  'click',
  'type_text',
  'press_key',
  'scroll',
  'drag',
] as const
export type DriverTool = (typeof DRIVER_TOOLS)[number]

/** Its policy file. It reads YAML, of which JSON is a part. */
export const driverPolicy = JSON.stringify({ allow: { tools: DRIVER_TOOLS } })

export const driverEnv = (policy: string): Record<string, string> => ({
  CUA_DRIVER_RS_TELEMETRY_ENABLED: 'false',
  CUA_DRIVER_RS_UPDATE_CHECK: 'false',
  CUA_DRIVER_DISABLE_RUN_SCRIPT: '1',
  CUA_DRIVER_POLICY_FILE: policy,
})
