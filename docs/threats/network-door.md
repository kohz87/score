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
| The ways in of other programs: Hermes's plugin, trigger calls, the terminal | Not there, for paired browsers too, however the path is spelled; a plugin key opens nothing | routes "hooks and the terminal", bridge, door "a plugin’s key" |
| Letting a phone in, which keeps a key that lasts and can come from the internet (decision 283) | Settings › Devices opens at home addresses for paired browsers, and never at a ts.net name, which may be shared with others. Opening the door for phones, its address and each new phone take the security password | routes "phones are looked after at a home address" |
| Another page in a paired browser acts for it | `Origin` must be this very address and may not be missing; the cookie is `SameSite=Strict` | routes "a foreign or missing origin", "a paired browser changes nothing" |
| A name that is pointed at this address (DNS rebinding) | Only the exact host and port are answered | routes "no route at all answers to another host" |
| Guessing a pairing link | 256 bits, one use, 15 minutes, for one address. Wrong tries are limited as in remote mode; the right link works however many there were, so nobody can keep others from pairing by guessing | door "a link is for one address", "guesses at the door are counted"; `remote-sessions.test.ts` "the right link always works" |
| A request line that names a host (`GET http://x/api/system`), which the router reads in another way than a guard | Refused on every listener, plain HTTP too; and the matched route decides who must be paired, not the line | routes "however the request line names it", `request-target.invariants.test.ts` |
| Listening in the network, or answering in Score's place | HTTPS only, TLS 1.2 or newer. Plain HTTP gets a page that says where to go, and never a cookie or data | door "plain HTTP" |
| A cookie from another address or port of this computer | Its name begins with `__Host-`, so no plain page can set it. The address is part of what Score keeps, so it counts nowhere else | door "a cookie counts only at the address", settings "a door's key" |
| An upgrade to another protocol | Nobody listens for one: it is answered as a usual request | door "an upgrade gets a plain answer" |
| Filling the door | A connection is a stranger's until a paired browser asks on it. Strangers have 24 from one address (in IPv6 from one /64 network) and 128 in all, of 256; when those are full, their oldest one ends, so a new browser still gets in. They have 15 seconds from the connection to a whole head and between requests, 5 for a body, 120 for taking an answer. Paired browsers count for none of it, also behind the same address | `network-door-strangers.test.ts` |

## Mistakes of the owner

| Mistake | What stands against it | Test |
|---|---|---|
| Opening it to everybody | Only private home addresses and ts.net names are taken: no wildcard, no public address, in the command, in the file and at the listener | settings "no wildcard, public", launcher "door refuses" |
| An address of somebody else, or one that went away | Listened on only while this computer has it. For a ts.net name that means Tailscale's own network, not a provider's 100.64 numbers | settings "only an address this computer has", door "an address that comes later" |
| A certificate that is missing, old or for something else | That address stays shut and says why; the others and Score go on | door "a missing, foreign or taken thing" |
| Letting somebody in before there is a security password | The first one is never set through a door, and `scripts/score pair <address>` gives no link before it | `network-door-owner.test.ts` "the first security password" |
| Removing a browser that made a pairing link before | Its unused links end with it. Passkeys stay, and the page says so | `remote-sessions.test.ts` "a link that a browser made" |
| Removing a browser that is still connected | All its connections at the door end at once, also in the middle of an upload; so do they after a sign-out, whose answer still arrives, and when its time is over. Whatever was sent before the end is asked for its pairing again when it is whole, at every route, in remote mode too | `network-door-strangers.test.ts` "removing a browser", "who signs out", "a session that runs out"; `pairing-while-body.invariants.test.ts` |
| The port that the router forwards for phones | The door and the door for phones refuse each other's port, as it is set now | `network-door-owner.test.ts` "never have the same port" |
| Sharing the whole computer through Tailscale | Nothing in Score can stop that. SETUP §6a has the rule to set first | none |

## What is left

- **A paired person is the owner.** They can read every chat, give agents work and change settings. The security password guards pairing, the removal of browsers and, at a home address, the linking of phones; a phone is removed, the door for phones shut and the look for new apps switched without it.
- **A certificate warning that is clicked away.** Then somebody in the middle at home reads what goes over: the security password, and while a phone is linked the code too, with which a phone of theirs could get a key that lasts. Install `ca.crt`, and never link a phone behind a warning.
- **Passkeys outlast a removed browser.** Whoever added one at a ts.net name signs in again with it until it is removed under Passkeys. That list doesn't say which browser added which.
- **The router.** With the port forwarded, strangers reach the sign-in page, and a flaw in Node or OpenSSL would be theirs to use. Score can't see that it was done.
- **The certificate authority.** A computer that installed `ca.crt` believes what `ca.key` signs for private and Tailscale addresses, `localhost`, `.local`, `.lan`, `.internal`, `.home.arpa`, and the names and
  addresses it was made for: so somebody with the key could pose as the router or another computer at home, and not as a website. It is for servers alone, for no mail address, and for no holder but "Score server", so it signs no
  program, mail or person in another's name. OpenSSL doesn't ask an authority whether it is for programs: one signed as "Score server" would count there. All this holds as far as the other computer's programs keep to
  these limits: OpenSSL (tested, `scripts/score-tls.test.ts`) and, for websites, Chrome 158 on Linux (tried by hand) do; Windows, macOS, phones and Firefox were not tried. An authority from before decision 280 has no limits, and one that lacks any of these counts the same: the door to home addresses stays shut with it, and `scripts/score door`
  and `tls` say to replace it. Computers that trusted the old one do so until it is removed there. That key lies on Score's computer, mode 0600, where agents without a sandbox run as the same user.
- **The first download** of `ca.crt` is plain HTTP. Somebody in the middle could give another one; comparing the fingerprint shows it.
- **Filling the door from many addresses.** Strangers that open new connections faster than others can use theirs still slow down who isn't paired yet. Paired browsers, and Score's own computer, go on. Remote mode has no such limits, and there the connections of a removed browser stay until they end by themselves: they can't read or change anything.
- **Wrong sign-ins count together** too, 60 in a minute for all. After that a wrong one is answered "too many"; a right link or passkey still works. Asking for a passkey is limited to 20 in a minute for one address.
- **Cookies don't know ports.** A browser sends this door's cookie to every other HTTPS program at the same name or address, whatever its port. Such a program on Score's computer could use it at the door, so run only ones you trust there.
- **Another network with the same numbers.** At a friend's home `192.168.1.20` may be another computer. Without a certificate from your authority the browser warns and sends nothing; whoever clicks the warning away sends the cookie there.
- **Agents that run as the owner's user** could write the settings file or read browsers' cookies, as before (ARCHITECTURE D7.1).
