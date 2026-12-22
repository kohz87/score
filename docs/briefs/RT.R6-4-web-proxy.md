# RT.R6-4 - The web proxy: the only way out of a desk

Read `RT.R6-0-overview.md` first, then `RT.R3-6-web.md`. **Goal:** a small proxy in Score that lets a desk's browser reach public web addresses and nothing else.
**Size 1.5 h. Review: full** (network). Starts after 1 and R3-6. Beside 2, 3, 5. Paths are under `apps/server/src/`.

## Part A: new files

**1. `net/checked-connect.ts`**: the part of R3-6's `pinnedRequest` that finds and opens a checked connection: one lookup, **every** answer must be public, connect by number, compare `remoteAddress` again.
```ts
export function checkedConnect(target: { host: string; port: number }, rule: { allow: 'public'; connectMs: number }, signal: AbortSignal, deps: PinnedDeps): Promise<Socket>
```
If `pinned-client.ts` has it as a function of its own already, use that and write nothing. If not, the lead moves it out first (a pure move; the file isn't yours): report exactly which lines.

**2. `desks/proxy/desk-proxy.ts`**: `createDeskProxy(deps): { listen(desk: DeskId, socketPath: string): Promise<void>; close(desk: DeskId): Promise<void>; onHost(…): void }`: an HTTP proxy on the desk's file socket.
- `CONNECT host:port`: port 443 only, or 80, 8080 and 8443 when the site was opened with that port (6 says which: `allowPort(desk, siteKey)`). Then bytes both ways. Score doesn't look into TLS and has no certificate of its own.
- Plain `http`: `GET`, `HEAD`, `POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS` with an absolute address; `Proxy-*` headers and `Connection`'s list removed; one request per connection.
- Everything else: 400. WebSocket goes through `CONNECT`; over plain `http` it is refused.
- **Refused hosts:** as in R3-6 for `public`: written-out numbers in odd forms, `localhost`, `*.local`, `*.internal`, private, loopback, link-local, shared and metadata addresses, in every wrapped form. The answer is 403 with a short page of Score's own: "Score doesn't open addresses inside this computer or its network." The page has no script and shows the host as text.
- **The names Score uses itself** (`config.remote`'s host names, the machine's own public name) are refused by name and by address, whatever they resolve to: an agent's browser must not reach the person's Score from outside in.
- Limits per desk: 100 connections at a time, 10 s to connect, 5 minutes of silence, 32 KB of headers, 1 GB a day in both directions together (a leak or a video shouldn't fill the line; the number is a constant).
- Nothing about the person or Score is added to a request.

**3. `desks/proxy/seen-hosts.ts`**: which hosts a desk reached, how often, how many bytes; kept in memory for the page "What this screen reached" and for `log.line` once per host and hour. No address path, no query: they can hold secrets.

## What the proxy is not
It doesn't decide which **site** the agent may open: that is the gate's (6). A page loads parts from many hosts, and asking for each would be noise. So a page the person allowed can send what is on it to any public host. The card of task 6 says "This site and the sites it loads from". Recorded as an invariant with status COUNTEREXAMPLE (OPEN), below.

## Part B: edits
None. Task 8 starts and closes it with the desks.

## Tests (`apps/server/test/desks/proxy/*.test.ts`), with injected `lookup`, `connect` and streams; no real connection
- **Property (13 #18 for the proxy):** random hosts, ports and wrapped addresses in `CONNECT` and in plain requests: a connection is opened only to a public address, and it is the address that was checked. Reuse the slow model of R3-6's test.
- A name that changes between two connections; a name with one public and one private answer; an answer that comes after the desk was closed.
- **Property:** random and hostile request bytes: two `Host` lines, `Content-Length` with `Transfer-Encoding`, a line break in a header, a method in small letters, 100 KB of headers, a request cut anywhere: a refusal or a clean request, never a second request hidden in the first.
- `CONNECT` to port 22, 25, 8740, 8741, 8790 on public names: refused.
- Score's own names and addresses: refused, also as `score.example.` with a dot at the end, in capitals and in punycode.
- 101 connections; a slow reader on either side; closing the desk closes every connection within a second.
- What `seen-hosts` keeps: no path, no query, no header, with keys planted in each.
- Report: time added per connection, throughput through two in-memory streams.

## Invariants
`R6-4a`: a desk reaches only public addresses (PROPERTY-TESTED; proven for the box by the live check). `R6-4b`: a desk never reaches Score itself (PROPERTY-TESTED). `R6-4c`: one request in, at most one request out (PROPERTY-TESTED). `R6-4d`: an allowed page can't send data to a host nobody allowed: **COUNTEREXAMPLE (OPEN)**, shown by a test; accepted because pages don't work otherwise.

## Bugs that could come back
A check on one address and a connection to another (adversarial review 5 is its cousin for keys); a parser that split on line breaks instead of lengths (`fixed-bugs-2` #32); input that grew without end (`fixed-bugs-5`, the RFB reader).

## Out of scope
Filtering advertisements, looking into TLS, a cache, addresses of the person's own network (a later wish: it needs its own switch).

**Done when** the two properties hold and closing a desk leaves no connection.

**Rules:** the block at the end of `RT.R6-0-overview.md`, word for word.
