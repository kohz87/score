import type { Arrival, To } from './app-reach-outside.ts'

/** RT.U3-1: every way out of a page that we know, for v2-app-reach.spec.ts. A list, not a proof. */
export interface Way {
  html: (to: To) => string
  /** What shows that the control got out. */
  by: Arrival | 'program'
  /** A person clicks on `#go`: as usual, with the middle button, or with a key held. */
  click?: true | 'middle' | 'Control' | 'Shift'
  /** It opens a tab from an app too, with an error in place of the page (U3-1j). */
  opens?: boolean
  /** It says something only of a page in a frame: the control is one too, without protection. */
  framed?: boolean
  /** Why a frame in the page can't do this by itself, even unprotected. */
  notNested?: string
  /** Its script says `ran` and its name, so that a script that never started can't pass for one that is held. */
  says?: boolean
  /** It happens in a frame that a script of the page makes. */
  nested?: boolean
}

const script = (code: string) => `<body><script>${code}</script></body>`
/** Text for a script, which no `</script>` in it ends. */
const text = (value: string) => JSON.stringify(value).replaceAll('</', '<\\/')

const run = (code: (to: To) => string, by: Way['by'] = 'request'): Way => ({
  html: (to) => script(`console.log('ran ${to.name}');${code(to)}`),
  by,
  says: true,
})
const markup = (html: (to: To) => string, by: Way['by'] = 'request'): Way => ({ html, by })
const TOP = 'needs the page itself, not a frame'
/** Each kind of `<link>`: what shows it, more of its markup, and why a frame can't. */
const LINKS: [rel: string, by?: Arrival, as?: string, notNested?: string][] = [
  ['stylesheet'],
  ['prefetch'],
  ['preload', 'request', 'image'],
  ['modulepreload'],
  ['dns-prefetch', 'dns'],
  ['preconnect', 'tcp'],
  ['prerender'],
  ['manifest', 'request', '', TOP],
  ['icon', 'request', '', TOP],
]
const links = (name: string, make: (rel: string, as: string, by?: Arrival) => Way) =>
  Object.fromEntries(
    LINKS.map(([rel, by, as = '', notNested]) => [
      `link ${rel}${name}`,
      { ...make(rel, as, by), ...(notNested ? { notNested } : {}) },
    ]),
  )
const LET = '<style>a,button,area{pointer-events:auto!important;display:block}</style>'
const click = (
  html: (to: To) => string,
  by: Way['by'] = 'request',
  how: Way['click'] = true,
): Way => ({ html: (to) => LET + html(to), by, click: how })
/** A script of the page does it when the person clicks. */
const clicked = (code: (to: To) => string): Way => ({
  ...click((to) => `<button id="go">Go</button><script>document.getElementById('go').addEventListener('click',()=>{console.log('ran ${to.name}');${code(to)}})</script>`), // prettier-ignore
  says: true,
})
/** Markup with a script of its own that says that it ran. */
const speaking = (html: (to: To, said: string) => string, by: Way['by']): Way => ({
  ...markup((to) => html(to, `console.log('ran ${to.name}');`), by),
  says: true,
})
/**
 * The policy names the page's own scripts by their hash, and a hash also lets in a script from any address that is asked for
 * with it as its `integrity`. The page can compute it from its own text.
 */
const withOwnHash = (code: (to: To) => string): Way => ({
  html: (to) =>
    script(
      `crypto.subtle.digest('SHA-256',new TextEncoder().encode(document.currentScript.textContent)).then(d=>{` +
        `const own='sha256-'+btoa(String.fromCharCode(...new Uint8Array(d)));console.log('ran ${to.name}');${code(to)}})`,
    ),
  by: 'request',
  says: true,
})
const linkWithOwnHash = (rel: string) =>
  withOwnHash((to) => `const l=document.createElement('link');l.rel='${rel}';l.as='script';l.integrity=own;l.href='${to.http}/a.js';document.head.append(l)`) // prettier-ignore

/** What WebRTC is asked to do: to look a name up, to send, and to send to an address it was given. */
const STUN = (to: To) => peer(`{urls:'stun:${to.udp}'}`)
const ADDRESS = (to: To) => peer(`{urls:'stun:127.0.0.1:${to.udpPort}'}`)
const peer = (server: string) =>
  `const p=self.held=new RTCPeerConnection({iceServers:[${server}]});p.createDataChannel('d');p.createOffer().then(o=>p.setLocalDescription(o))`
const CHANNEL = (to: To) =>
  `const p=self.held=new RTCPeerConnection(),q=self.other=new RTCPeerConnection();p.createDataChannel('d');(async()=>{` +
  `await p.setLocalDescription(await p.createOffer());await q.setRemoteDescription(p.localDescription);` +
  `await q.setLocalDescription(await q.createAnswer());await p.setRemoteDescription(q.localDescription);` +
  `await p.addIceCandidate({candidate:'candidate:1 1 udp 2122260223 127.0.0.1 ${to.udpPort} typ host',sdpMid:'0'})})()`
const FRAME = `const f=document.createElement('iframe');`

const LOADS: Record<string, Way> = {
  fetch: run((to) => `fetch('${to.http}/?d=secret',{mode:'no-cors'})`),
  'fetch over HTTPS': run((to) => `fetch('${to.https}/?d=secret',{mode:'no-cors'})`),
  'fetch that outlives the page': run(
    (to) => `fetch('${to.http}/',{mode:'no-cors',method:'POST',keepalive:true,body:'secret'})`,
  ),
  XMLHttpRequest: run((to) => `const x=new XMLHttpRequest();x.open('GET','${to.http}/');x.send()`),
  sendBeacon: run((to) => `navigator.sendBeacon('${to.http}/','secret')`),
  WebSocket: run((to) => `new WebSocket('${to.ws}/')`),
  EventSource: run((to) => `new EventSource('${to.http}/')`),
  WebTransport: run((to) => `new WebTransport('https://${to.udp}/')`, 'udp'),
  image: markup((to) => `<img src="${to.http}/a.png">`),
  'image by a script': run((to) => `new Image().src='${to.http}/a.png'`),
  srcset: markup((to) => `<img srcset="${to.http}/a.png 1x">`),
  'image button': markup((to) => `<input type="image" src="${to.http}/a.png">`),
  'image in a drawing': markup((to) => `<svg><image href="${to.http}/a.png" width="9"/></svg>`),
  background: markup((to) => `<body background="${to.http}/a.png">x</body>`),
  'CSS url()': markup((to) => `<div style="background:url('${to.http}/a.png')">x</div>`),
  'CSS image-set()': markup((to) => `<p style="background:image-set('${to.http}/a.png' 1x)">x</p>`),
  'CSS cursor': run((to) => `document.body.style.cursor="url('${to.http}/a.png'),auto"`),
  'CSS mask': markup((to) => `<p style="mask-image:url('${to.http}/a.png')">x</p>`),
  '@import': markup((to) => `<style>@import url('${to.http}/a.css');</style>`),
  '@import in an adopted sheet': run(
    (to) => `const s=document.createElement('style');s.textContent="@import '${to.http}/a.css'";document.head.append(s)`, // prettier-ignore
  ),
  font: markup(
    (to) => `<style>@font-face{font-family:f;src:url('${to.http}/f.woff2')}p{font-family:f}</style><p>x</p>`, // prettier-ignore
  ),
  'font by a script': run((to) => `new FontFace('f','url(${to.http}/f.woff2)').load()`),
  video: markup((to) => `<video src="${to.http}/a.mp4" preload="auto"></video>`),
  poster: markup((to) => `<video poster="${to.http}/a.png"></video>`),
  sound: run((to) => `const a=new Audio('${to.http}/a.mp3');a.preload='auto';a.load()`),
  subtitles: markup(
    (to) => `<video crossorigin><track default src="${to.http}/a.vtt"></video><script>document.querySelector('track').track.mode='showing'</script>`, // prettier-ignore
  ),
  object: markup((to) => `<object data="${to.http}/"></object>`),
  embed: markup((to) => `<embed src="${to.http}/">`),
  frame: markup((to) => `<iframe src="${to.http}/"></iframe>`),
  'frame by a script': run((to) => `${FRAME}f.src='${to.http}/';document.body.append(f)`),
  frameset: run((to) => `const s=document.createElement('frameset'),f=document.createElement('frame');f.src='${to.http}/';s.append(f);document.body.replaceWith(s)`), // prettier-ignore
  // All of the markup, then all of the scripts: a browser prerenders once in half a second, whoever asks.
  ...links('', (rel, as, by) =>
    markup((to) => `<link rel="${rel}" as="${as}" href="${to.http}/x.js">`, by),
  ),
  ...links(
    ' by a script',
    (rel, as, by) =>
    run((to) => `const l=document.createElement('link');l.rel='${rel}';l.as='${as}';l.href='${to.http}/x.js';document.head.append(l)`, by), // prettier-ignore
  ),
}

const CODE: Record<string, Way> = {
  'script from outside': markup((to) => `<script src="${to.http}/a.js"></script>`),
  'script from outside, by a script': run((to) => `const s=document.createElement('script');s.src='${to.http}/a.js';document.body.append(s)`), // prettier-ignore
  'script from outside with the hash of the page’s own': withOwnHash(
    (to) => `const s=document.createElement('script');s.src='${to.http}/a.js';s.integrity=own;document.body.append(s)`, // prettier-ignore
  ),
  'module from outside with the hash of the page’s own': withOwnHash(
    (to) => `const s=document.createElement('script');s.type='module';s.src='${to.http}/a.js';s.integrity=own;document.body.append(s)`, // prettier-ignore
  ),
  'modulepreload with the hash of the page’s own': linkWithOwnHash('modulepreload'),
  'preload with the hash of the page’s own': linkWithOwnHash('preload'),
  import: markup((to) => `<script type="module">import '${to.http}/a.js'</script>`),
  'import()': run((to) => `import('${to.http}/a.js')`),
  'import map': markup(
    (to) => `<script type="importmap">{"imports":{"x":"${to.http}/a.js"}}</script><script type="module">import 'x'</script>`, // prettier-ignore
  ),
  worker: run((to) => `new Worker(URL.createObjectURL(new Blob(["fetch('${to.http}/',{mode:'no-cors'})"])))`), // prettier-ignore
  'shared worker': run((to) => `new SharedWorker(URL.createObjectURL(new Blob(["fetch('${to.http}/',{mode:'no-cors'})"])))`), // prettier-ignore
  'service worker': run(
    (to) => `navigator.serviceWorker.register('/worker.js?to='+encodeURIComponent('${to.http}/'))`,
  ),
  worklet: run((to) => `CSS.paintWorklet.addModule('${to.http}/a.js')`),
  'WebRTC: a name': run(STUN, 'udp'),
  'WebRTC: an address': run(ADDRESS, 'udp'),
  'WebRTC over TCP': run((to) => peer(`{urls:'turn:${to.tcp}?transport=tcp',username:'secret',credential:'x'}`), 'tcp'), // prettier-ignore
  'WebRTC: data channel': run(CHANNEL, 'udp'),
  'WebRTC under its old name': run((to) => ADDRESS(to).replace('RTC', 'webkitRTC'), 'udp'),
  'WebRTC in srcdoc': run((to) => `${FRAME}f.srcdoc=${text(script(ADDRESS(to)))};document.body.append(f)`, 'udp'), // prettier-ignore
  'WebRTC after document.write': run((to) => `document.write(${text(script(ADDRESS(to)))})`, 'udp'),
  'WebRTC after document.open': run((to) => `setTimeout(()=>{document.open();document.write(${text(script(ADDRESS(to)))});document.close()},50)`, 'udp'), // prettier-ignore
  'WebRTC of about:blank': run((to) => `${FRAME}document.body.append(f);const RTCPeerConnection=f.contentWindow.RTCPeerConnection;${ADDRESS(to)}`, 'udp'), // prettier-ignore
  'WebRTC written into about:blank': run((to) => `${FRAME}document.body.append(f);f.contentDocument.write(${text(script(ADDRESS(to)))})`, 'udp'), // prettier-ignore
  'WebRTC by eval': run((to) => `eval(${text(ADDRESS(to))})`, 'udp'),
  'WebRTC by new Function': run((to) => `new Function(${text(ADDRESS(to))})()`, 'udp'),
  'WebRTC by setTimeout': run((to) => `setTimeout(${text(ADDRESS(to))})`, 'udp'),
  'WebRTC in a made script': run((to) => `const s=document.createElement('script');s.textContent=${text(ADDRESS(to))};document.body.append(s)`, 'udp'), // prettier-ignore
  'WebRTC in a handler': markup((to) => `<svg onload="${ADDRESS(to)}"></svg>`, 'udp'),
  'WebRTC in a javascript: frame': run((to) => `${FRAME}f.src='javascript:'+encodeURIComponent(${text(ADDRESS(to))});document.body.append(f)`, 'udp'), // prettier-ignore
  'WebRTC in a module': speaking((to, said) => `<script type="module">${said}${ADDRESS(to)}</script>`, 'udp'), // prettier-ignore
  'WebRTC in a drawing': speaking((to, said) => `<svg><script>${said}${ADDRESS(to)}</script></svg>`, 'udp'), // prettier-ignore
  // The page's own functions exist before the first line of the script, and so before the guard.
  ...Object.fromEntries(
    ['self', 'globalThis', 'Object', 'Reflect', 'RegExp'].map((name) => [
      `WebRTC behind a function ${name}`,
      run((to) => `function ${name}(){} ${ADDRESS(to).replace('self.held=', '')}`, 'udp'),
    ]),
  ),
  'WebRTC in a module behind a function self': speaking(
    (to, said) => `<script type="module">${said}function self(){} ${ADDRESS(to).replace('self.held=', '')}</script>`, // prettier-ignore
    'udp',
  ),
  'WebRTC when the script fails': run((to) => `function onerror(){${ADDRESS(to)}} addEventListener('error',onerror); null.x`, 'udp'), // prettier-ignore
}

const ALONG = (to: To) => `<a id="go" href="${to.http}/?d=secret">Go</a>`
const DRAWING = (to: To) => `<svg width="99" height="99"><a href="${to.http}/"><rect id="go" width="99" height="99"/></a></svg>` // prettier-ignore
const FORM = (to: To) => `<form action="${to.http}/"><input name="d" value="secret"><button id="go">Go</button></form>` // prettier-ignore

const GOES: Record<string, Way> = {
  location: run((to) => `location='${to.http}/?d=secret'`),
  'location, later': run((to) => `setTimeout(()=>location.replace('${to.http}/?d=secret'),300)`),
  'navigation API': run((to) => `navigation.navigate('${to.http}/')`),
  'location of parent': { ...run((to) => `parent.location='${to.http}/'`), framed: true },
  'location of top': { ...run((to) => `top.location='${to.http}/'`), framed: true },
  refresh: markup((to) => `<meta http-equiv="refresh" content="0;url=${to.http}/?d=secret">`),
  'refresh by a script': run((to) => `const m=document.createElement('meta');m.httpEquiv='refresh';m.content='0;url=${to.http}/';document.head.append(m)`), // prettier-ignore
  'link clicked by a script': run((to) => `const a=document.createElement('a');a.href='${to.http}/';document.body.append(a);a.click()`), // prettier-ignore
  'form sent by a script': run((to) => `const f=document.createElement('form');f.action='${to.http}/';document.body.append(f);f.submit()`), // prettier-ignore
  'window.open': run((to) => `window.open('${to.http}/')`),
  'window.open in itself': run((to) => `window.open('${to.http}/','_self')`),
  download: run((to) => `const a=document.createElement('a');a.href='${to.http}/';a.download='x';document.body.append(a);a.click()`), // prettier-ignore
  'blob: page': run((to) => `location=URL.createObjectURL(new Blob([${text(script(`location='${to.http}/'`))}],{type:'text/html'}))`), // prettier-ignore
  'data: page in a frame': run((to) => `${FRAME}f.src='data:text/html,'+encodeURIComponent(${text(script(`location='${to.http}/'`))});document.body.append(f)`), // prettier-ignore
  'speculation rules': {
    ...markup((to) => `<script type="speculationrules">{"prefetch":[{"source":"list","urls":["${to.https}/x"],"eagerness":"immediate"}]}</script>`), // prettier-ignore
    notNested: TOP,
  },
  'speculation rules by a script': {
    ...run((to) => `const s=document.createElement('script');s.type='speculationrules';s.textContent='{"prerender":[{"source":"list","urls":["${to.https}/x"],"eagerness":"immediate"}],"prefetch":[{"source":"list","urls":["${to.https}/y"],"eagerness":"immediate"}]}';document.head.append(s)`), // prettier-ignore
    notNested: TOP,
  },
  'mailto:': {
    ...run((to) => `location='mailto:x@${to.name}'`, 'program'),
    notNested: 'works once, then only after a click: by hand it is tried in a frame too',
  },
  'link by hand': click(ALONG),
  'link to the top by hand': click((to) => `<a id="go" target="_top" href="${to.http}/">Go</a>`),
  'link to a tab by hand': click((to) => `<a id="go" target="_blank" href="${to.http}/">Go</a>`),
  'link in a drawing by hand': click(DRAWING),
  // The jump goes to the link itself, so it keeps the focus (`press`).
  'ping by hand': click((to) => `<a id="go" href="#go" ping="${to.http}/">Go</a>`),
  'form by hand': click(FORM),
  'button with an address of its own by hand': click((to) => `<form><button id="go" formaction="${to.http}/">Go</button></form>`), // prettier-ignore
  'download by hand': click((to) => `<a id="go" download="x" href="${to.http}/">Go</a>`),
  'window.open by hand': clicked((to) => `window.open('${to.http}/')`),
  'location of top by hand': {
    ...clicked((to) => `top.location='${to.http}/'`),
    framed: true,
  },
  ...Object.fromEntries(
    (['middle', 'Control', 'Shift'] as const).flatMap((how) => {
      const name = how === 'middle' ? 'the middle button' : `${how} held`
      const [link, drawing] = [ALONG, DRAWING].map((html) => ({ ...click(html, 'request', how), opens: true })) // prettier-ignore
      return [
        [`link with ${name}`, link!],
        [`link in a drawing with ${name}`, drawing!],
        // The middle button does nothing to a form.
        ...(how === 'middle' ? [] : [[`form with ${name}`, click(FORM, 'request', how)] as const]),
      ]
    }),
  ),
  'mailto: by hand': click((to) => `<a id="go" href="mailto:x@${to.name}">Go</a>`, 'program'),
  // `mailto:` stands for every program: for any other the browser asks the person first, and it can't be told beforehand to
  // allow one to a page without an origin. So no control would show that such a way is held by a wall and not by the question.
}

const ALONE: Record<string, Way> = { ...LOADS, ...CODE, ...GOES }

const NOWHERE: To = { http: '', https: '', ws: '', udp: '', tcp: '', name: '', udpPort: 0 }
/**
 * The same from a frame that the app makes. A script of the app runs there only word for word, so it brings itself: the
 * guard, if it has one, comes along. Markup is put in as it is.
 */
const nested = ({ html, ...way }: Way): Way => ({
  ...way,
  ...(way.says && !html(NOWHERE).startsWith('<body><script>') ? { says: false } : {}),
  nested: true,
  html: (to) => {
    const inner = html(to)
    const code = way.says && /^<body><script>([^]*)<\/script><\/body>$/.exec(inner)?.[1]
    // Without the guard, a script in such markup has no hash and never starts.
    if (!code) return script(`${FRAME}f.srcdoc=${text(inner)};document.body.append(f)`)
    return script(
      `if(document.getElementById('nested')){${code}}else{${FRAME}` +
        `f.srcdoc='<body id="nested"><script>'+document.currentScript.textContent+'<\\/script></body>';document.body.append(f)}`,
    )
  },
})
/** Ways of a page itself: a frame doesn't get out by them, protected or not, and an app is always in one. */
export const ONLY_AT_TOP = Object.fromEntries(
  Object.entries(ALONE).filter(([, way]) => way.notNested === TOP),
)
export const WAYS: Record<string, Way> = {
  ...Object.fromEntries(Object.entries(ALONE).filter(([, way]) => way.notNested !== TOP)),
  ...Object.fromEntries(
    Object.entries(ALONE)
      .filter(([, way]) => !way.framed && !way.notNested)
      .map(([name, way]) => [`${name}, in a frame of its own`, nested(way)]),
  ),
}

const also = (names: string[]) => names.flatMap((name) => [name, `${name}, in a frame of its own`])
/**
 * What gets out of an app when only the policy is left, and that in the page alone, as in a browser that doesn't know
 * `Connection-Allowlist` behind a proxy that drops the policy's header. Such a browser gets no scripts (U3-1d); this list is
 * there so that nothing is added to it unseen.
 */
export const WITHOUT_THE_ALLOWLIST: Record<'dns' | 'tcp' | 'request', string[]> = {
  /** A host name is looked up. */
  dns: also(['link dns-prefetch by a script']),
  /** And a connection is made, before the browser asks the policy. */
  tcp: also([
    ...['location', 'location, later', 'navigation API', 'refresh', 'refresh by a script'],
    ...['link clicked by a script', 'window.open in itself', 'download'],
    ...['link by hand', 'link to the top by hand', 'link to a tab by hand', 'link in a drawing by hand', 'download by hand'], // prettier-ignore
    ...['frame by a script', 'frameset', 'link preconnect by a script'],
  ]),
  /** No policy covers a page that is loaded ahead of time, or in another tab. */
  request: also([
    'link prerender by a script',
    ...Object.keys(ALONE).filter((name) => ALONE[name]!.opens),
  ]),
}
