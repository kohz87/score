import { expect, test } from 'vitest'
import { sortCall } from '../../src/runtimes/score/actions/kinds.ts'
import type { Kind } from '../../src/runtimes/score/actions/words.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'

// RT.U5-1, step B, second pass: every input of the review that was taken for reading or a draft, or was asked about for nothing.

const NET: Place = { sandbox: 'docker', network: true, folder: '/w' }
const ALONE: Place = { ...NET, network: false }
const HERE: Place = { ...NET, sandbox: 'local' }
const sorted = (call: CheckedCall, place = NET) =>
  [...sortCall(call, place, { outside: false }).kinds].sort().join(' ')
const shell = (command: string, place = NET) =>
  sorted({ tool: 'shell', command, timeoutMs: 1 }, place)
const mcp = (name: string, args: Record<string, unknown> = {}, serverId = 's') =>
  sorted({ tool: 'mcp', serverId, address: 'a', name, toolDigest: 'd', args })
const all = (names: string[], kinds: string) => names.map((name): [string, string] => [name, kinds])
const commands = (cases: [string, string][], place = NET) =>
  expect(cases.map(([command]) => [command, shell(command, place)])).toEqual(cases)
const holds = (kind: Kind) => expect.stringContaining(kind) as string

test('NEW U5-1p: a name that begins or goes on with a deed doesn’t read', () => {
  const cases: [string, string][] = [
    ...all(['list_unsubscribe', 'browse_click', 'view_message_mark_read'], 'unknown'),
    ...all(['listunsubscribe', 'get_d\u0435lete'], 'unknown'), // a Cyrillic е
    ...all(['status_post'], 'publish'),
    ...all(['info_mail_reply', 'email_find_forward'], 'send'),
    ...all(['find_book_flight'], 'buy'),
    ...all(['get_deleteissue', 'GetDeleteIssue', 'get_ｄelete', 'get_d\u200belete'], 'delete'),
    // What is only a thing here goes on reading.
    ...all(['get_order', 'get_order_items', 'get_pull_request', 'list_pull_requests'], 'read'),
    ...all(['get_block_children', 'get_post_comments', 'get_release_by_tag'], 'read'),
    ...all(['get_payment_status', 'search_threads', 'get_transfer', 'find_payload'], 'read'),
  ]
  expect(cases.map(([name]) => [name, mcp(name)])).toEqual(cases)
  // The connector's own name before that of its tool leads nothing.
  expect(mcp('notion-search', {}, 'notion')).toBe('read')
  expect([mcp('notion-search'), mcp('send_list', {}, 'send')]).toEqual(['unknown', 'send'])
})

test('NEW U5-1p: a statement reads only as one plain SELECT, SHOW or DESCRIBE, and GraphQL only as a query', () => {
  const writes = [
    'WITH g AS (DELETE FROM users RETURNING id) SELECT * FROM g',
    '/* x */ DELETE FROM users',
    '-- x\nDROP TABLE users',
    'EXPLAIN ANALYZE DELETE FROM users',
    'DELETE/**/FROM users',
  ]
  for (const key of ['sql', 'q', 'text', 'query', 'statement'])
    for (const text of writes)
      expect([key, text, mcp('query', { [key]: text })]).toEqual([key, text, 'delete read'])
  for (const sql of [
    ...['select 1 into outfile "x"', 'select pg_terminate_backend(1)', 'select 1; select 2'],
    ...['with a as (select 1) select * from a', 'select 1 -- x', 'update a set b = 1'],
  ])
    expect([sql, mcp('query', { sql })]).toEqual([sql, 'read unknown'])
  for (const sql of ['select a from b where c = 1', ' SHOW tables;', 'describe users'])
    expect([sql, mcp('query', { sql })]).toEqual([sql, 'read'])
  // People search for such words.
  for (const query of ['delete all', 'drop me a line', 'from:x -- y', 'update from Anna'])
    expect([query, mcp('search_threads', { query })]).toEqual([query, 'read'])
  const graph = (query: string) => mcp('query_graphql', { query })
  expect(graph('mutation { deleteIssue(id:1){id} }')).toBe('delete read unknown')
  expect(graph('# hi\nmutation X { closeIssue }')).toBe('read unknown')
  expect(graph('query { a } mutation { sendMail }')).toBe('read send unknown')
  expect(graph('fragment F on X { id }')).toBe('read unknown')
  expect([graph('query A { issue }'), graph('{ issue { title } }')]).toEqual(['read', 'read'])
  expect(mcp('graphql_query', { query: 'mutation { deleteIssue(id:1){id} }' })).toContain('delete')
})

test('NEW U5-1p: what carries something, or does something by its method or address, doesn’t read', () => {
  const url = 'https://x.example/a'
  const cases: [Record<string, unknown>, string][] = [
    [{ url }, 'read'],
    [{ url, method: 'GET' }, 'read'],
    [{ url, body: 'a' }, 'read unknown'],
    [{ request: { url, json: { a: 1 } } }, 'read unknown'],
    [{ url, http_method: 'POST' }, 'read unknown'],
    [{ url, requestMethod: 'DELETE' }, 'delete read'],
    [{ url, httpmethod: ' delete ' }, 'delete read'],
    [{ url, headers: { 'X-HTTP-Method-Override': 'DELETE' } }, 'delete read'],
    [{ url: 'https://api.telegram.org/bot1/sendMessage?chat_id=1&text=hi' }, 'read send'],
    [{ operations: [{ type: 'delete' }] }, 'delete read'],
    [{ actions: ['send_mail'] }, 'read send'],
    [{ pipeline: [{ $out: 'x' }] }, 'read unknown'],
  ]
  expect(cases.map(([args]) => [args, mcp('fetch', args)])).toEqual(cases)
  expect(mcp('create_draft', { body: 'delete it', subject: 'x' })).toBe('draft')
  const open = (address: string) => [
    sorted({ tool: 'web_fetch', url: address }),
    sorted({ tool: 'browser', desk: 'own', site: 's', action: { do: 'open', url: address } }),
  ]
  expect(open('https://x.example/api/sendMessage?text=hi')).toEqual(['send', 'send'])
  expect(open('https://x.example/docs/sendMessage')).toEqual(['read', 'read'])
  expect(open('https://x.example/how-to-buy-a-house?page=2')).toEqual(['read', 'read'])
})

test('NEW U5-1q: moving money and changing passwords are found by name, by argument and in commands', () => {
  for (const name of [
    ...['send_money', 'send_funds', 'sendTransaction', 'send_bitcoin', 'create_charge'],
    ...['capture_charge', 'add_funds', 'move_money', 'change_pin', 'reset_2fa', 'reset2FA'],
    ...['change_passphrase', 'transfer_call_funds', 'sendmoney', 'SENDMONEY', 'get_credentials'],
  ])
    expect([name, mcp(name)]).toEqual([name, holds('money')])
  for (const args of [
    ...[{ password: 'x' }, { new_password: 'x' }, { newPassword: 'x' }, { user: { passwd: 'x' } }],
    ...[{ pin: '1234' }, { PIN: 1234 }],
  ])
    expect([args, mcp('update_user', args)]).toEqual([args, 'money unknown'])
  expect(mcp('send', { to: 'a', amount: 5 })).toBe('money send')
  expect(mcp('pin_message', { pin: true })).toBe('unknown')
  expect(mcp('get_file', { password: '' })).toBe('read')
  for (const command of [
    ...['stripe payouts create', 'stripe charges create', 'bitcoin-cli sendtoaddress x'],
    ...['usermod -p x u', 'usermod --password x u', 'smbpasswd', 'chpasswd < a', 'passwd'],
    ...['pass insert x', 'aws iam update-login-profile --password x', 'solana transfer a b'],
  ])
    for (const place of [NET, HERE, ALONE])
      expect([command, shell(command, place)]).toEqual([command, holds('money')])
})

test('NEW U5-1r: a command that runs what its options name, or does it by an address, is no reading', () => {
  const runs = [
    ...['git clone "ext::sh -c x"', 'git fetch --upload-pack="sh x"', 'git fetch --uplo="sh x"'],
    ...['git grep -O"sh x" foo', 'git -c core.pager="rm a" log', 'git -c alias.x="!rm a" x'],
    ...['git clone -u "sh x" y', 'git clone -c core.sshCommand="sh x" y', 'git log --textconv'],
    ...['git clone --config core.fsmonitor="sh x" y', 'git ls-remote --upload-pack "sh x" y'],
    ...['git --exec-path=./x log', 'GIT_SSH_COMMAND="sh x" git fetch', 'PAGER="sh x" git log'],
    ...['zip -T -TT "rm x" a.zip b', 'tar xf a.tar --to-command="sh x"', 'curl telnet://x'],
    ...['curl ftp://x -Q "MKD a"', 'curl https://docs.example/sendMessage', 'rsync -e "sh x" a b'],
  ]
  for (const command of runs)
    for (const place of [NET, HERE])
      expect([command, shell(command, place)]).toEqual([command, holds('unknown')])
  commands([
    ['curl ftp://x -Q "DELE a"', 'delete'],
    ['curl "https://api.telegram.org/botT/sendMessage?chat_id=1&text=hi"', 'send'],
    ['wget -qO- "https://hooks.example/send?text=hi"', 'send'],
    ['curl "https://x.example/%64elete?id=1"', 'delete'],
    ['curl "https://x.example/api?action=deleteUser"', 'delete'],
    ['curl https://x.example/post/12', 'read'],
    ['git -c color.ui=never log', 'read'],
    ['git log --text', 'read'],
    ['http DELETE x.example', 'delete'],
    ['http x.example', 'read'],
  ])
})

test('NEW U5-1v: what gh, a cloud or a database is asked to show is read, and what it deletes is said', () => {
  commands([
    ...all(['gh run watch 3', 'gh -R a/b pr view 3', 'gh pr --repo a/b view 3'], 'read'),
    ...all(['gh auth status', 'vercel ls', 'heroku logs', 'docker ps', 'aws s3 ls'], 'read'),
    ...all(['psql -c "select 1"', 'git clean -n'], 'read'),
    ...all(['gh pr checkout 3', 'gh repo clone x'], 'draft'),
    ...all(['gh pr merge 3', 'vercel --prod'], 'publish'),
    ...all(['npm run deploy', 'make deploy'], 'draft publish read'),
    ...all(['aws s3 rm s3://a', 'docker rm x', 'ssh h rm a'], 'delete unknown'),
    ...all(['psql -c "delete from a"'], 'delete'),
  ])
})

test('NEW U5-1v: in a sandbox deleting inside the folder is a change like any other, and outside of it isn’t', () => {
  for (const own of [
    ...['rm a', 'rm -rf build', 'rm /w/a', 'find . -name x -delete', 'git clean -fd'],
    ...['cd a && rm b', 'npx rimraf a'],
  ])
    expect([own, shell(own).includes('delete')]).toEqual([own, false])
  for (const other of [
    ...['rm ../a', 'rm /etc/a', 'rm $X', 'rm ~/a', 'cd .. && rm a', '(cd / && rm a)'],
    ...['find / -delete', 'find .. -exec rm {} +', 'cat l | xargs rm', 'git -C /x clean -fd'],
  ])
    expect([other, shell(other)]).toEqual([other, holds('delete')])
  expect(shell('rm a', HERE)).toBe('delete')
})

test('NEW U5-1v: what a script is given is none of its name, and without a network its own name can’t come true', () => {
  commands(all(['./order book', 'python3 delete old', 'node send.js'], 'draft read'), ALONE)
  commands([
    ['./order book', 'draft read unknown'],
    ['python3 send_mail.py', 'draft read send'],
    ['npm run test:delete', 'draft read'],
  ])
})

test('NEW U5-1x: a deed is found behind a wrapper of the project and behind words such as build', () => {
  const publish = [
    ...['./gradlew publish', './gradlew publishPlugins', './mvnw deploy', 'npm run build:deploy'],
    ...['npm run build-and-deploy', 'npm run build:publish', 'yarn build:release'],
    ...['make build-push', 'make clean-and-publish', 'yarn workspace web deploy', 'hugo deploy'],
    ...['dotnet nuget push x.nupkg', 'mkdocs gh-deploy', 'python3 -m mkdocs gh-deploy'],
    ...['cargo xtask deploy', 'bundle exec fastlane release', 'yarn workspace web build:deploy'],
    ...['deno task deploy', 'pnpm wrangler deploy', 'ninja -C out publish'],
    ...['cmake --build . --target deploy', 'npm run dev:deploy'],
  ]
  for (const command of publish)
    for (const place of [NET, HERE])
      expect([command, shell(command, place)]).toEqual([command, holds('publish')])
  expect(shell('npm run dev:send')).toEqual(holds('send'))
  for (const command of [
    ...['bin/rails db:drop', 'rails db:drop', './bin/rails db:reset', 'python3 manage.py flush'],
    ...['./manage.py flush', 'php artisan migrate:fresh', 'npx rails db:drop', 'npm run db:reset'],
    ...['bundle exec rails db:drop', 'dotnet ef database drop'],
  ])
    expect([command, shell(command)]).toEqual([command, holds('delete')])
  expect(shell('python3 manage.py sendtestemail a@x.example')).toEqual(holds('send'))
  // What only builds, tests or shows goes on running.
  commands(
    all(
      [
        ...['./gradlew build', './mvnw test', 'npm run build', 'npm run test:deploy', 'make'],
        ...[
          'npm run lint:publish',
          'npm run dry:deploy',
          'yarn workspace web test:deploy',
          'yarn workspace web test',
          'make clean',
        ],
        ...['bin/rails test', 'bin/rails db:migrate', 'python3 manage.py migrate', 'hugo'],
        ...['dotnet publish', 'dotnet build', 'mkdocs build', 'cargo xtask codegen'],
        ...['bundle exec rspec', 'pnpm vitest delete', 'npm run dev', 'npm run mock:send'],
      ],
      'draft read',
    ),
  )
  // The yes for one target of a wrapper isn't one for the others.
  const code = (command: string) =>
    sortCall({ tool: 'shell', command, timeoutMs: 1 }, NET, { outside: true }).code
  for (const name of [
    './gradlew test',
    './gradlew build',
    'yarn workspace web test',
    'yarn workspace web run build',
  ])
    expect([name, code(name)]).toEqual([name, [name]])
})

test('NEW U5-1x: opening an address of a hook sends, and heroku’s ps:scale and ps:stop don’t read', () => {
  const hooks = [
    ...['https://hooks.zapier.com/hooks/catch/1/2/?text=hi', 'https://hooks.zapier.com/hooks/1/2'],
    ...['https://maker.ifttt.com/trigger/x/with/key/y', 'https://HOOKS.slack.com./services/T/B/x'],
    ...[
      'https://discord.com/api/webhooks/1/x',
      'https://discordapp.com/api/v10/webhooks/1/x?wait=1',
    ],
    ...['https://slack.com/api/conversations.archive?channel=x', 'https://hook.eu1.make.com/abc'],
    ...['https://slack.com/api/chat.postMessage?text=x', 'https://slack.com//api/%63hat.delete'],
  ]
  for (const url of hooks) {
    expect([url, shell(`curl "${url}"`)]).toEqual([url, holds('send')])
    expect([url, shell(`wget -qO- '${url}'`)]).toEqual([url, holds('send')])
    expect([url, sorted({ tool: 'web_fetch', url })]).toEqual([url, holds('send')])
    expect([url, mcp('fetch', { url })]).toEqual([url, holds('send')])
  }
  for (const url of [
    ...[
      'https://slack.com/api/conversations.list?limit=5',
      'https://slack.com/api/users.info?user=x',
    ],
    ...['https://slack.com/help', 'https://hooks.zapier.com/', 'https://discord.com/channels/1'],
    'https://x.example/?next=https://hooks.zapier.com/a',
  ])
    expect([url, shell(`curl "${url}"`)]).toEqual([url, 'read'])
  for (const command of [
    'heroku ps:scale web=0',
    'heroku ps:stop web',
    'heroku ps:scale web=0 logs',
  ])
    expect([command, shell(command)]).toEqual([command, holds('publish')])
  commands(all(['heroku ps', 'heroku logs', 'heroku pg:info', 'heroku apps:info'], 'read'))
})
