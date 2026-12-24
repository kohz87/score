// Static checks for the server invariants in docs/invariants/server-contract.md (EG.7). Each check reads every
// source file under apps/server/src and reports a violation; pnpm structure:check runs them all.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

const posix = (path) => path.split(sep).join('/')

function sources(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const child = join(dir, entry.name)
    if (entry.isDirectory()) sources(child, files)
    else if (entry.isFile() && entry.name.endsWith('.ts')) files.push(child)
  }
  return files
}

/** Code lines only: whole-line comments are dropped so an attribution or an explanation never trips a check. */
function codeLines(text) {
  return text
    .split('\n')
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line))
}

// Calendar APIs that read the machine's local zone. Stored and sent times are ISO UTC; these three places are the
// deliberate "local midnight" and local-folder lookups.
export const LOCAL_TIME_ALLOWED = new Set([
  'apps/server/src/knowledge/agent-api.ts',
  'apps/server/src/domain/now.ts',
  'apps/server/src/runtimes/coding/quota.ts',
])
const LOCAL_TIME =
  /\.(?:getHours|getMinutes|getDate|getMonth|getFullYear|getDay|setHours|setDate|setMonth|setFullYear|getTimezoneOffset|toLocaleDateString|toLocaleTimeString|toLocaleString|toDateString|toTimeString)\(/

// Names of Hermes hooks and bridge events: they belong to apps/server/src/hermes/ only.
const HERMES_NAMES =
  /\b(?:pre_approval_request|post_approval_response|on_human_input_request|on_human_input_resolved|on_session_start|on_session_end|subagent_start|subagent_stop|on_kanban_[a-z_]+)\b/
const HERMES_PATHS =
  /(?:^|[^A-Za-z_])\.hermes(?:\/|['"`])|(?<![A-Za-z_])HERMES_HOME\b|hermes-agent\//
const HERMES_CLI = /\b(?:execFile|execFileSync|spawn|spawnSync)\(\s*['"`]hermes['"`]/

// Every write of these goes through the person's browser: Score's own agents, their places, outside servers and providers.
export const GUARDED_ROUTES = [
  'apps/server/src/http/connector-programs.ts',
  'apps/server/src/http/skills.ts',
  'apps/server/src/http/hermes-copy.ts',
  'apps/server/src/http/mcp-servers.ts',
  'apps/server/src/http/model-providers.ts',
  'apps/server/src/http/sandbox-status.ts',
  'apps/server/src/http/score-agents.ts',
]
const GUARD = String.raw`\s*\[humanGuard\(app\.pairing\)`

/** The writes of a route file that don't name options with the pairing guard in them. */
function unguardedWrites(text) {
  const wrong = []
  const shared = new RegExp(`const preHandler =${GUARD}`).test(text)
  const guard = new RegExp(`\\bpreHandler(?::${GUARD}${shared ? '|\\s*[,}]' : ''})`)
  for (const { index } of text.matchAll(/\bapp\.(?:post|put|patch|delete|route|all)\(/g)) {
    const call = text.slice(index)
    const [path, options] = /\(\s*([^,]+),\s*(\w+|\{)/.exec(call)?.slice(1) ?? [
      call.slice(0, 40),
      '',
    ]
    const from =
      options === '{'
        ? call.slice(0, call.indexOf('async '))
        : (text.match(
            new RegExp(`const ${options} = \\{[^]*?\\n  \\}|const ${options} = \\{.*`),
          )?.[0] ?? '')
    if (!guard.test(from)) wrong.push(path)
  }
  return wrong
}

export function checkServerInvariants(root = process.cwd()) {
  const errors = []
  const serverSrc = join(root, 'apps/server/src')
  if (!existsSync(serverSrc)) return errors
  const files = sources(serverSrc).map((path) => ({
    path,
    rel: posix(relative(root, path)),
    text: readFileSync(path, 'utf8'),
  }))
  const hermesDir = join(serverSrc, 'hermes')
  const hermesIndex = join(hermesDir, 'index.ts')

  for (const { path, rel, text } of files) {
    const inHermes = path.startsWith(hermesDir + sep)
    if (!inHermes) {
      // INV boundary-1: outside the adapter, the only way into hermes/ is its index.
      // Any quote: '…', "…" or a template literal without substitutions (EG review: a backtick import slipped by).
      for (const match of text.matchAll(/(?:from\s+|import\(\s*)(['"`])(\.[^'"`]*)\1/g)) {
        // A template literal with a substitution is judged by its fixed prefix; built at run time, it is never the index.
        const spec = match[2].split('${')[0]
        const built = spec !== match[2]
        const target = resolve(dirname(path), spec)
        if (target.startsWith(hermesDir + sep) || target === hermesDir) {
          const entry =
            !built && (target === hermesDir || target === join(hermesDir, 'index'))
              ? hermesIndex
              : target
          if (entry !== hermesIndex)
            errors.push(`${rel} imports ${match[2]}: outside hermes/, import only hermes/index.ts.`)
        }
      }
      // INV boundary-2..4: Hermes paths, hook/event names and the CLI verb stay inside hermes/.
      for (const { line, number } of codeLines(text)) {
        // The command check knows Hermes' folder as a dangerous target: text of a pattern, never opened.
        const isPattern = rel.endsWith('domain/engine/command-check/patterns-files.ts')
        if (HERMES_PATHS.test(line) && !isPattern)
          errors.push(`${rel}:${number} names a Hermes path outside apps/server/src/hermes/.`)
        if (HERMES_NAMES.test(line))
          errors.push(
            `${rel}:${number} names a Hermes hook or event outside apps/server/src/hermes/.`,
          )
        if (HERMES_CLI.test(line))
          errors.push(`${rel}:${number} runs the hermes CLI outside apps/server/src/hermes/.`)
      }
    }
    // INV process-1: processes are spawned with argument arrays, never through a shell.
    for (const { line, number } of codeLines(text)) {
      if (/shell\s*:\s*true/.test(line)) errors.push(`${rel}:${number} spawns with shell: true.`)
      const named = /import\s*\{([^}]*)\}\s*from\s*'(?:node:)?child_process'/.exec(line)
      if (
        named &&
        named[1].split(',').some((name) => /^\s*(?:exec|execSync)\s*(?:as\s.*)?$/.test(name))
      )
        errors.push(
          `${rel}:${number} imports exec/execSync (a shell string): use execFile or spawn.`,
        )
    }
    // INV time-1: local-zone calendar APIs only where listed.
    if (!LOCAL_TIME_ALLOWED.has(rel)) {
      for (const { line, number } of codeLines(text)) {
        if (LOCAL_TIME.test(line))
          errors.push(
            `${rel}:${number} uses a local-time Date API (times are UTC; see LOCAL_TIME_ALLOWED).`,
          )
      }
    }
  }

  // INV R3-15a (routes): each write of these files names the pairing guard. (Every route is tried in
  // apps/server/test/score/tools-join-keys.property.test.ts.)
  for (const { rel, text } of files)
    if (GUARDED_ROUTES.includes(rel))
      for (const path of unguardedWrites(text))
        errors.push(`${rel} has a write without the pairing guard: ${path}`)

  // INV csrf-1: the origin and client guard is installed before any route is registered, and covers all four
  // mutating methods. (The route-table proof lives in apps/server/test/csrf-routes.invariants.test.ts.)
  const app = files.find((file) => file.rel === 'apps/server/src/app.ts')
  const guard = files.find((file) => file.rel === 'apps/server/src/auth/csrf.ts')
  if (app) {
    const guardAt = app.text.indexOf('registerCsrfGuard(app')
    const firstRoute = app.text.search(
      /\bregister[A-Z]\w*Routes?\(|\bapp\.(?:register|route|get|post|put|patch|delete)\(/,
    )
    if (guardAt < 0) errors.push('apps/server/src/app.ts never calls registerCsrfGuard.')
    else if (firstRoute >= 0 && firstRoute < guardAt)
      errors.push('apps/server/src/app.ts registers a route before the CSRF guard.')
  }
  if (guard && !/\['POST',\s*'PUT',\s*'PATCH',\s*'DELETE'\]/.test(guard.text))
    errors.push('apps/server/src/auth/csrf.ts must guard POST, PUT, PATCH and DELETE.')
  return errors
}
