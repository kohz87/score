import { kindsOfSql } from './statements.ts'
import { kindsOfWords, wordsOf, type Kind } from './words.ts'

// Programs that act on something elsewhere: databases, clouds, containers, money. They read when their verb says so and no deed is
// named; otherwise what they name counts, and nobody can tell the rest.

type Args = readonly string[]
const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/))
const flagged = (args: Args, flags: RegExp): boolean => args.some((arg) => flags.test(arg))

const DATABASES = /^(?:psql|mysql|mariadb|sqlite3|sqlcmd|duckdb|clickhouse-client|cockroach|bq|mysqladmin|mongosh|mongo|redis-cli|valkey-cli)$/ // prettier-ignore
const DEPLOYS = set('vercel netlify wrangler fly flyctl firebase heroku surge railway')
const CLIENTS = set(
  `docker podman nerdctl kubectl oc helm aws gcloud gsutil az doctl terraform tofu pulumi ansible systemctl journalctl brew apt
   apt-get dnf snap flatpak rclone s3cmd mc`,
)
const VERBS = set(
  'ls list ps images logs log tail get describe show status inspect info version whoami view search top diff history',
)
const MOVES_MONEY =
  /^(?:stripe|paypal|braintree|wise|bitcoin-cli|litecoin-cli|dogecoin-cli|cast|solana|spl-token|geth|lncli|lightning-cli|electrum|monero-wallet-cli)$/
const LOOKS =
  /^(?:get|list|retrieve|decode|estimate|validate|balance|logs|status|help|version|block|receipt|tx)/
const PASSWORDS = set(
  'passwd chpasswd htpasswd smbpasswd gpasswd kpasswd ldappasswd vipw vigr pdbedit mkpasswd chage',
)
/** A password that is set there: `usermod -p x`, `aws iam update-login-profile --password x`. */
const NEW_SECRET = /^--?(?:new-?|user[-_]?|master-user-)?pass(?:word|wd)?(?:=|$)/i
const CHANGES = /(?:^|[-_ ])(?:add|create|update|change|set|reset|modify|user(?:add|mod)?|insert|generate|edit)(?:$|[-_ ])/ // prettier-ignore

/** `docker rm x`: the shorter words of the command line. */
const DELETES =
  /^(?:rm|rmi|rb|prune|del|rmdir|flushall|flushdb|unlink|down|kill|terminate|teardown)$/

/** The words that say what is done: the first three that are no options, and the names of `heroku pg:reset` one by one. */
const saidBy = (args: Args): string[] =>
  args
    .filter((arg) => !arg.startsWith('-'))
    .slice(0, 3)
    .flatMap((word) => (/^[\w:.-]+$/.test(word) ? wordsOf(word) : []))

/** Null: Score doesn't know this program. */
export function kindsOfService(name: string, args: Args): Kind[] | null {
  if (PASSWORDS.has(name)) return ['money']
  if ((name === 'usermod' || name === 'useradd') && flagged(args, /^(?:-[a-zA-Z]*p|--password)/))
    return ['money']
  if (name === 'pass' && !/^(?:|ls|list|find|grep|help|version)$/.test(args[0] ?? '')) return ['money'] // prettier-ignore
  if (MOVES_MONEY.test(name)) {
    const words = args.filter((arg) => !arg.startsWith('-')).slice(0, 2)
    return words.length === 0 || LOOKS.test(words.at(-1)!) || LOOKS.test(words[0]!) ? ['unknown'] : ['money'] // prettier-ignore
  }
  if (DATABASES.test(name)) return kindsOfDatabase(name, args)
  if (DEPLOYS.has(name) || CLIENTS.has(name)) {
    const said = saidBy(args)
    const deeds = said.some((word) => DELETES.test(word)) || flagged(args, /^--delete$/)
    const named = kindsOfWords(said).filter((kind) => !['read', 'draft', 'meeting'].includes(kind))
    // `ps:scale` scales: what stands before the colon is only what it is about.
    const [first = ''] = args.filter((arg) => !arg.startsWith('-'))
    const verbs = /^[\w-]+(?::[\w-]+)+$/.test(first) ? wordsOf(first.replace(/^.*:/, '')) : said
    if (!deeds && named.length === 0 && !secretIn(args) && verbs.some((word) => VERBS.has(word)))
      return ['read']
    return [
      ...(DEPLOYS.has(name) ? (['publish'] as const) : (['unknown'] as const)),
      ...(deeds ? (['delete'] as const) : []),
      ...(secretIn(args) ? (['money'] as const) : []),
      ...named,
    ]
  }
  return null
}

const secretIn = (args: Args): boolean =>
  flagged(args, NEW_SECRET) && CHANGES.test(args.filter((arg) => !arg.startsWith('-')).join(' '))

function kindsOfDatabase(name: string, args: Args): Kind[] {
  const words = args.filter((arg) => !arg.startsWith('-'))
  if (/^(?:redis|valkey)-cli$/.test(name)) {
    if (words.some((word) => /^(?:flushall|flushdb|del|unlink)$/i.test(word))) return ['delete']
    return /^(?:get|keys|scan|info|ttl|exists|type)$/i.test(words[0] ?? '') ? ['read'] : ['unknown']
  }
  // Every text among its arguments that could be a statement; without one it asks for them itself, or reads a file.
  const texts = args
    .filter((arg) => /\s/.test(arg))
    .map((arg) => arg.replace(/^-(?:c|e|-\w+=)/, ''))
  if (texts.length > 0) return texts.flatMap((text) => (/^\s*\./.test(text) ? (['unknown'] as const) : kindsOfRead(text))) // prettier-ignore
  return /\b(?:drop|delete)\b/i.test(words.join(' ')) ? ['delete', 'unknown'] : ['unknown']
}
const kindsOfRead = (text: string): Kind[] => {
  const kinds = kindsOfSql(text)
  return kinds.length > 0 ? kinds : ['read']
}

/** A program Score doesn't know may still say it: `himalaya message send`. */
export function kindsOfStranger(args: Args): Kind[] {
  const said = saidBy(args)
  return [
    'unknown',
    ...kindsOfWords(said).filter((kind) => kind !== 'read'),
    ...(said.some((word) => DELETES.test(word)) ? (['delete'] as const) : []),
    ...(secretIn(args) ? (['money'] as const) : []),
  ]
}
