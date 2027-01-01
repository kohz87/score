# Threats: the network door

Decision 280. Score in local mode, opened also at named addresses of its computer: in the home network, or by its Tailscale name for family with networks of their own. This note lists who could
try what, what stands against it, and which test shows it. Tests are in `apps/server/test/`; "routes" is `network-door-routes.invariants.test.ts`, "door" is `network-door.test.ts`, "settings" is
`network-door-settings.invariants.test.ts`, "launcher" is `scripts/score-door.test.ts`, "bridge" is `hermes/bridge/network-door.test.ts`.

**What has to hold:** who isn't paired at exactly this address reads and changes nothing. Nothing that comes through the door is ever taken for a request from Score's own computer.
Who is paired acts as the owner: that is the decision, and no flaw.

## Somebody in the same network

| Attack | What stands against it | Test |
|---|---|---|
| Reading or changing anything without a pairing | Every route asks for it, by the rules of remote mode. Open are the app's page and files, `GET /api/health`, whether this browser is paired, and the ways to sign in | routes "a stranger gets the same answer" |
| Passing for this computer: `Host: localhost`, `X-Forwarded-For: 127.0.0.1`, a connection from a local program | The listener marks each request with its door before Score's code sees it. No address and no header is asked | routes "no route at all answers to another host", "a stranger gets the same answer" (with forged headers) |
| The ways in of other programs: Hermes's plugin, trigger calls, the terminal, phones | Not there, for paired browsers too, however the path is spelled; a plugin key opens nothing | routes "hooks, the terminal and phones", bridge, door "a plugin’s key" |
| Another page in a paired browser acts for it | `Origin` must be this very address and may not be missing; the cookie is `SameSite=Strict` | routes "a foreign or missing origin", "a paired browser changes nothing" |
| A name that is pointed at this address (DNS rebinding) | Only the exact host and port are answered | routes "no route at all answers to another host" |
| Guessing a pairing link | 256 bits, one use, 15 minutes, for one address; tries are limited as in remote mode | door "a link is for one address", "guesses at the door are counted" |
| Listening in the network, or answering in Score's place | HTTPS only, TLS 1.2 or newer. Plain HTTP gets a page that says where to go, and never a cookie or data | door "plain HTTP" |
| A cookie from another address or port of this computer | Its name begins with `__Host-`, so no plain page can set it. The address is part of what Score keeps, so it counts nowhere else | door "a cookie counts only at the address", settings "a door's key" |
| An upgrade to another protocol | Nobody listens for one: it is answered as a usual request | door "an upgrade gets a plain answer" |
| Filling the door | 256 connections for each address; silent ones end after 10 seconds, unfinished ones after 15 | `dual-listener.test.ts` (the time limits); the 256 are not tested |

## Mistakes of the owner

| Mistake | What stands against it | Test |
|---|---|---|
| Opening it to everybody | Only private home addresses and ts.net names are taken: no wildcard, no public address, in the command, in the file and at the listener | settings "no wildcard, public", launcher "door refuses" |
| An address of somebody else, or one that went away | Listened on only while this computer has it. For a ts.net name that means Tailscale's own network, not a provider's 100.64 numbers | settings "only an address this computer has", door "an address that comes later" |
| A certificate that is missing, old or for something else | That address stays shut and says why; the others and Score go on | door "a missing, foreign or taken thing" |
| Sharing the whole computer through Tailscale | Nothing in Score can stop that. SETUP §6a has the rule to set first | none |

## What is left

- **A paired person is the owner.** They can read every chat, give agents work and change settings. The security password guards pairing and the removal of browsers, if it was set first.
- **The router.** With the port forwarded, strangers reach the sign-in page, and a flaw in Node or OpenSSL would be theirs to use. Score can't see that it was done.
- **The certificate authority.** A computer that installed `ca.crt` believes whatever `ca.key` signs. That key lies on Score's computer, mode 0600, where agents without a sandbox run as the same user.
- **The first download** of `ca.crt` is plain HTTP. Somebody in the middle could give another one; comparing the fingerprint shows it.
- **Too many guesses lock the door for all** for up to 15 minutes: tries are counted together as well. Browsers that are paired already go on, and so does Score's own computer.
- **Agents that run as the owner's user** could write the settings file or read browsers' cookies, as before (ARCHITECTURE D7.1).
