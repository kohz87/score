// The network door (decision 280), from the terminal of the computer Score runs on: `scripts/score door …`. The launcher makes
// the certificates (openssl, Tailscale); what is set is checked and written here, and a running Score follows within seconds.
import { X509Certificate } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hasLimits } from '../apps/server/src/network-door/certificate.ts'
import { PASSWORD_FILE } from '../apps/server/src/auth/password-store.ts'
import {
  hostKind,
  originAt,
  readSettings,
  STATUS_FILE,
  whyNoDoor,
  whyNoPort,
  writeSettings,
} from '../apps/server/src/network-door/settings.ts'
import { homeAddresses } from '../apps/server/src/phone/places.ts'

const home = process.env.SCORE_HOME
const [command, ...args] = process.argv.slice(2)

function stop(message) {
  console.error(message)
  process.exit(1)
}
if (!home) stop('Run this through scripts/score door.')

function settings() {
  const found = readSettings(home)
  // What can't be read is written anew by the next command.
  return 'problem' in found ? null : found
}

/** The one home address of this computer, or a question back. */
function pick(asked) {
  if (asked) {
    if (hostKind(asked) !== 'home') stop(whyNoDoor(asked))
    return asked
  }
  const own = homeAddresses()
  if (own.length === 1) return own[0]
  return stop(
    own.length
      ? `This computer has several home addresses. Choose one:\n${own.map((one) => `  scripts/score door home ${one}`).join('\n')}`
      : 'This computer has no home address now. Connect it to your network, or name the address.',
  )
}

function add(host) {
  const { port, hosts } = settings() ?? { port: undefined, hosts: [] }
  const next = { port: port ?? 8798, hosts: [...new Set([...hosts, host])] }
  if (next.hosts.length > 8) stop('There are 8 addresses already. Take one away first.')
  writeSettings(home, next)
  console.log(`Score opens at ${originAt(host, next.port)}`)
  if (!existsSync(join(home, PASSWORD_FILE)))
    console.log(
      'Set the security password now: scripts/score password\n(It guards pairing and the list of browsers. scripts/score pair gives no link for this address before.)',
    )
}

function off(host) {
  const now = settings()
  if (!host) writeSettings(home, { port: now?.port ?? 8798, hosts: [] })
  else if (!now?.hosts.includes(host)) stop(`There is no door at ${host}.`)
  else writeSettings(home, { ...now, hosts: now.hosts.filter((one) => one !== host) })
  console.log(host ? `The door at ${host} is off.` : 'The network door is off.')
}

function setPort(text) {
  const port = Number(text)
  const why = text ? whyNoPort(port) : 'Name a port, e.g. scripts/score door port 8799'
  if (why) stop(why)
  writeSettings(home, { hosts: settings()?.hosts ?? [], port })
  console.log(`The network door uses port ${port}. Browsers there have to be paired again.`)
}

function show() {
  const now = readSettings(home)
  if ('problem' in now) return console.log(`The network door is shut: ${now.problem}`)
  if (!now.hosts.length)
    return console.log(
      'The network door is off: Score opens only on this computer.\n  In your home network:  scripts/score door home\n  Through Tailscale:     scripts/score door tailscale',
    )
  const status = join(home, STATUS_FILE)
  // Written by a running Score, and gone when it stops.
  console.log(
    existsSync(status)
      ? readFileSync(status, 'utf8').trimEnd()
      : now.hosts
          .map((host) => `Set, and open when Score runs: ${originAt(host, now.port)}`)
          .join('\n'),
  )
  authority(now.hosts.some((host) => hostKind(host) === 'home'))
}

/** What the other computers install, and how to know it is the right one. */
function authority(isUsed) {
  let file
  try {
    file = new X509Certificate(readFileSync(join(home, 'tls', 'ca.crt')))
  } catch {
    return
  }
  // Said also when only Tailscale is used here: computers that trusted it once still do.
  if (!hasLimits(file))
    return console.log(
      'Score’s certificate authority is from before it had limits: whoever gets its key could pretend to be any website to the computers that trust it. Make a new one: scripts/score tls --new-ca. Then install the new ca.crt there and remove the old one.',
    )
  if (!isUsed) return
  console.log(
    `Certificate authority for the other computers: ${join(home, 'tls', 'ca.crt')}\n  SHA-256 ${file.fingerprint256}\n  SHA-1   ${file.fingerprint}`,
  )
}

if (command === 'pick') console.log(pick(args[0]))
else if (command === 'add' && args[0] && hostKind(args[0])) add(args[0])
else if (command === 'off') off(args[0])
else if (command === 'port') setPort(args[0])
else if (command === 'show') show()
else stop('Usage: scripts/score door [home [address] | tailscale | off [address] | port <number>]')
