import fc from 'fast-check'
import { expect, test } from 'vitest'
import { listRefusal, programKnown } from '../../src/runtimes/coding/long-work/list-rule.ts'

// Decision 245, invariant LS-i: of a program that Score knows, only its known forms can be on the list.

const lines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

test('what publishes, fetches, reaches out, opens a device or a sign-in file stays off, also shortened', () => {
  for (const command of lines(`
    npm publis
    npm publ
    npm unpub
    npm ver patch
    npm versio patch
    npm r left-pad
    npm un x
    npm i left-pad
    npm install left-pad
    npm x cowsay
    npm run env
    npm start
    npm --prefix ../other test
    npm run check --prefix ../other
    pnpm add left-pad
    pnpm dlx cowsay
    pnpm -C ../other test
    yarn dlx cowsay
    yarn --cwd ../other test
    yarn run node x.js
    bun x cowsay
    npx cowsay
    npx -y cowsay
    npx --yes cowsay
    npx prisma migrate reset
    uv run python x.py
    uvx ruff
    pipx run x
    docker run --rm -v /:/host alpine cat /host/x
    docker compose up -d
    docker compose down -v
    docker volume rm x
    podman run alpine ls
    setarch x86_64 ls
    rbash x.sh
    yash x.sh
    mksh x.sh
    sh.exe x.sh
    /lib64/ld-linux-x86-64.so.2 /bin/ls
    chronic ls
    firejail ls
    bwrap --bind / / ls
    svn commit
    svn ci -m x
    hg pus
    jj git p
    aws s3 cp x s3://b
    gcloud app dep
    kubectl apply -f x.yaml
    terraform apply -auto-approve
    twine u x
    curl https://example.com/x
    wget --post-file=data.json https://example.com
    rsync a host:/x
    socat - TCP:example.com:80
    mv important.txt /dev/null
    cp /dev/null data.db
    cp x //dev/sda
    cp x /./dev/sda
    cp x ../../../dev/sda
    dd if=/dev/zero of=data.db
    truncate -s 0 data.db
    cat /proc/self/environ
    cat /proc/1/environ
    grep x --file=/proc/self/environ
    cat auth.json
    cat .envrc
    cat .git/config
    cat .git-credentials
    cat .dockerconfigjson
    cat .docker/config.json
    cat .kube/config
    cat id_ecdsa
    cat private.pfx
    cat .pypirc
    make SHELL=/x/y all
    make -C ../other build
    make -f ../x.mk
    node --import ./x.mjs y.mjs
    node -r ./x y.js
    python3 -mpip install x
    python3 -im x
    go run example.com/x@latest
    go test -exec=./x ./...
    cargo yan x
    cargo test --config x
    mvn install
    mvn deploy
    dotnet build -p:A=b
    kill -9 1
    systemctl --user restart x
    psql -f x.sql
    npm run nuke
    npm run ship
    git stash
    git.exe push
  `))
    expect(listRefusal(command), command).toBeTypeOf('string')
})

test('its known forms can be, and so can a program Score doesn’t know, which it then says', () => {
  for (const command of lines(`
    npm ci
    npm install
    npm t
    npm run dev
    npm run check -- --watch
    pnpm install --offline --frozen-lockfile
    pnpm -r test
    pnpm --filter=web run lint
    yarn run check
    bun test
    npx tsc -p tsconfig.json
    python3 tools/x.py --all
    docker images
    ls src/dev/x
    ./gradlew test
    mvn -q test
  `)) {
    expect(listRefusal(command), command).toBeNull()
    expect(programKnown(command), command).toBe(true)
  }
  for (const command of ['./scripts/check.sh', './npm test', '/opt/x/npm test', 'tox', 'mv a b']) {
    expect(listRefusal(command), command).toBeNull()
    expect(programKnown(command), command).toBe(false)
  }
})

test('property: a package manager takes no word of its own beside those that are known', () => {
  const KNOWN = new Set(['run', 'run-script', 'test', 't', 'ci', 'install', 'i', 'version'])
  fc.assert(
    fc.property(
      fc.constantFrom('npm', 'pnpm', 'yarn', 'bun', './npm', 'NPM'),
      fc.oneof(fc.stringMatching(/^[a-z][a-z-]{0,9}$/), fc.constantFrom('dlx', 'x', 'add', 'link')),
      fc.array(fc.stringMatching(/^[a-z@][a-z0-9@/.-]{0,8}$/), { maxLength: 2 }),
      (program, does, rest) => {
        fc.pre(!KNOWN.has(does))
        expect(listRefusal([program, does, ...rest].join(' '))).not.toBeNull()
      },
    ),
    { numRuns: 3_000 },
  )
  // Nor a package to bring in.
  fc.assert(
    fc.property(
      fc.constantFrom('npm install', 'npm i', 'npm ci', 'pnpm install --offline', 'yarn install'),
      fc.stringMatching(/^[a-z@][a-z0-9@/.-]{0,12}$/),
      (start, name) => {
        expect(listRefusal(`${start} ${name}`)).not.toBeNull()
      },
    ),
    { numRuns: 1_000 },
  )
})

test('property: a device or the memory of a process is found however the way to it is written', () => {
  const noise = fc.array(fc.constantFrom('/', '/./', '//', '/.//'), { minLength: 1, maxLength: 3 })
  fc.assert(
    fc.property(
      fc.constantFrom('cp a ', 'cat ', 'tool --out=', 'tool -f', 'tool ../..', 'tool a:'),
      noise.map((parts) => parts.join('')),
      fc.constantFrom('dev/sda', 'proc/self/environ', 'sys/power/state', 'dev'),
      (start, slashes, place) => {
        expect(listRefusal(`${start}${slashes}${place}`)).toBeTypeOf('string')
      },
    ),
    { numRuns: 2_000 },
  )
})
