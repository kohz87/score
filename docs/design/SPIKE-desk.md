# Trial of a desk: Chrome on a screen of its own, in a box without a network

RT.R6-1 part A. 23 December 2026, on the owner's computer and with the owner's OK. A throwaway script in a temporary folder, a made-up profile, made-up pages, no page of the internet. Chrome 158.0.8127.88, TigerVNC's Xvnc, bwrap, Node 24.21. The box is `confinedCommand` of `apps/server/src/runtimes/confine/args.ts` as it is, plus `/opt/google/chrome` read-only, in a `systemd-run --user --scope` with `MemoryMax=3G`.

**Result: it works. R6 goes on.** One thing doesn't: Chrome's own sandbox.

| Question | Measured |
|---|---|
| Xvnc in the box, on a socket file only | Yes. `-rfbport -1 -rfbunixpath … -rfbunixmode 0600 -SecurityTypes None -nolisten tcp`; the file has mode 0600 |
| `/tmp/.X11-unix` in the box's own `/tmp` | Yes. No X socket without a file is seen outside, before or after: the box has its own network namespace |
| Chrome with its own sandbox | **No.** It ends at once with SIGTRAP: "The SUID sandbox helper binary was found, but is not configured correctly" (root has no meaning in the box) |
| Chrome with `--no-sandbox` | Yes |
| Without a window manager, at 1440 × 900 | Yes, the window fills the screen. A click and five letters through RFB were in the page after 6 ms |
| `--remote-debugging-pipe` on descriptors 3 and 4 from a Node parent in the box | Yes; the parent hands it on over a socket file |
| The box's own `127.0.0.1` | Exists. The programs of this computer are refused there; its address in the network, the router and the internet are unreachable |
| Everything through `--proxy-server=http://127.0.0.1:3128`, addresses of this computer too (`--proxy-bypass-list=<-loopback>`) | Yes: `http://127.0.0.1:8750/`, the LAN address and names all arrived at the proxy, names unresolved |
| WebRTC | No candidate address at all, with and without the switch for it |
| Memory | One page 173 to 202 MB of its own, six small tabs 224 to 255 MB. Real pages need more; the limit of 3 GB stays |
| Time | Screen after 0.1 s, page shown after 0.35 to 0.5 s, a whole picture in 21 to 24 ms, stopped in 35 to 60 ms |
| Left behind | Nothing: no process, no unit |

## What follows for the build
1. **`--no-sandbox` for agents' desks** (question 5 of the overview, default "yes"): the wall is the box. The bar "You are using an unsupported command-line flag" goes away with `--test-type`.
   **For the shared browser, with the person's own sign-ins, this stays open until the owner has seen this page.** A page that breaks out of the renderer there would hold the sign-ins of that one browser; still not this computer.
2. **Chrome calls home.** Without switches in 40 s: clients2.google.com, update.googleapis.com, redirector.gvt1.com, optimizationguide-pa.googleapis.com, www.gstatic.com, www.google.com. With the switches below only www.google.com and www.gstatic.com are left (12 and 1 attempts). The proxy refuses what no opened page asked for; switches are only there to keep it quiet.
3. **The proxy is the only judge of addresses.** Chrome hands it `127.0.0.1` and LAN addresses as well, so it must refuse them itself, after it has resolved the name, as `net/address.ts` does.
4. **Errors on descriptors 3 and 4 must be handled** in the helper: when Chrome dies, they reset, and an unhandled error ended the helper and hid the reason.
5. `/run` doesn't exist in the box. The path of Node's folder shows the names of the folders above it (not what is in them).

Switches: `--no-first-run --no-default-browser-check --password-store=basic --proxy-server=… --proxy-bypass-list=<-loopback> --disable-background-networking --disable-component-update --disable-sync --disable-domain-reliability --disable-default-apps --disable-breakpad --no-pings --metrics-recording-only --disable-quic --disable-features=OptimizationHints,OptimizationGuideModelDownloading,MediaRouter,Translate,AutofillServerCommunication,CertificateTransparencyComponentUpdater,NetworkTimeServiceQuerying --force-webrtc-ip-handling-policy=disable_non_proxied_udp --search-engine-choice-country= --disable-search-engine-choice-screen --test-type`
