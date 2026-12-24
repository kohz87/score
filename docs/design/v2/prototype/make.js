'use strict';
// Note text (md), Boards (whiteboard) and Apps (pages kept as apps).
SEEDS.push(s => {
  s.boards = [{id: 'b1', name: 'Release 2.4 plan'}, {id: 'b2', name: 'Score runtime map'}];
  s.boardSel = 'b1'; s.bmode = 'select'; s.bsel = null; s.bfrom = null; s.bundo = []; s.bzoom = 1;
  s.board = {items: [
    {id: 'i1', x: 40, y: 40, w: 220, h: 300, kind: 'frame', col: '#2a2f39', text: 'This week', by: 'designer'},
    {id: 'i2', x: 60, y: 90, w: 180, h: 80, kind: 'sticky', col: '#ffd666', text: 'Draft notes', by: 'builder'},
    {id: 'i3', x: 60, y: 200, w: 180, h: 80, kind: 'sticky', col: '#ffd666', text: 'Review upgrade path', by: 'reviewer'},
    {id: 'i4', x: 340, y: 90, w: 180, h: 80, kind: 'box', col: '#7c6cf2', text: 'Push release/2.4 (asks you)', by: 'lead'},
    {id: 'i5', x: 340, y: 230, w: 180, h: 80, kind: 'sticky', col: '#9de3c6', text: 'Announce in #general', by: 'designer'}],
    links: [['i2', 'i3'], ['i3', 'i4'], ['i4', 'i5']]};
  s.apps = [
    {id: 'a1', page: 'dash', name: 'cost dashboard', from: 'Weekly cost dashboard', refresh: 'Every Monday at 08:00 (workflow)', model: true, limit: 100000, sites: [], ver: 3},
    {id: 'a2', page: 'timer', name: 'standup timer', from: 'Direct · designer', refresh: 'Never', model: false, limit: 100000, sites: [], ver: 1},
    {id: 'a3', page: 'notes', name: 'release notes 2.4', from: 'Release notes 2.4', refresh: 'Never', model: false, limit: 100000, sites: ['github.com'], ver: 2}];
  s.appOpen = null; s.appTab = 'app';
});
function md(src) {
  const inline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>').replace(/`(.+?)`/g, '<code>$1</code>').replace(/\[\[(.+?)\]\]/g, (m, t2) => '<button class="wikilink" data-act="notelink" data-t="' + t2 + '">' + t2 + '</button>').replace(/\[(.+?)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  let out = '', list = null;
  src.split('\n').forEach(l => {
    const m = l.match(/^(#{1,3})\s+(.*)/), b = l.match(/^\s*[-*]\s+(.*)/), n = l.match(/^\s*\d+\.\s+(.*)/);
    const want = b ? 'ul' : n ? 'ol' : null;
    if (list && list !== want) { out += '</' + list + '>'; list = null; }
    if (want && !list) { out += '<' + want + '>'; list = want; }
    if (m) out += '<h' + (m[1].length + 1) + '>' + inline(m[2]) + '</h' + (m[1].length + 1) + '>';
    else if (b || n) out += '<li>' + inline((b || n)[1]) + '</li>';
    else if (l.trim()) out += '<p>' + inline(l) + '</p>';
  });
  return out + (list ? '</' + list + '>' : '');
}
// Boards
function edgePoint(a, b) { const cx = a.x + a.w / 2, cy = a.y + a.h / 2, dx = b.x + b.w / 2 - cx, dy = b.y + b.h / 2 - cy; const s = Math.min(Math.abs((a.w / 2) / (dx || 1e-9)), Math.abs((a.h / 2) / (dy || 1e-9))); return [cx + dx * s, cy + dy * s]; }
function arrows() { const it = id => S.board.items.find(x => x.id === id); return S.board.links.map(([f, t]) => { const a = it(f), b = it(t); if (!a || !b) return ''; const p = edgePoint(a, b), q = edgePoint(b, a); return '<line x1="' + p[0] + '" y1="' + p[1] + '" x2="' + q[0] + '" y2="' + q[1] + '" stroke="#9aa1ad" stroke-width="2" marker-end="url(#ah)"></line>'; }).join(''); }
const ARROW_DEFS = '<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#9aa1ad"/></marker></defs>';
function bsnap() { S.bundo.push(JSON.stringify(S.board)); if (S.bundo.length > 30) S.bundo.shift(); }
V.boards = () => {
  const it = S.board.items, z = S.bzoom;
  return '<div class="col1"><div class="row wrap subhead"><h1 style="margin:0">Boards</h1><select data-act="boardsel" class="tiny" aria-label="Board">' + S.boards.map(b => '<option value="' + b.id + '"' + (b.id === S.boardSel ? ' selected' : '') + '>' + esc(b.name) + '</option>').join('') + '</select><span class="spacer"></span><span class="row muted" style="gap:6px;font-size:12px">' + av('designer', 14) + ' agents can draw here too</span></div><div class="btools"><button class="pill sm" data-act="badd" data-k="sticky">+ Sticky</button><button class="pill sm" data-act="badd" data-k="box">+ Box</button><button class="pill sm" data-act="badd" data-k="frame">+ Frame</button><button class="pill sm' + (S.bmode === 'connect' ? ' amb' : '') + '" data-act="bconnect">' + (S.bmode === 'connect' ? (S.bfrom ? 'Now click the target' : 'Click the first card') : '→ Connect') + '</button><button class="pill sm" data-act="bdel"' + (S.bsel ? '' : ' disabled') + '>Delete</button><button class="pill sm" data-act="bundo"' + (S.bundo.length ? '' : ' disabled') + '>Undo</button><span class="spacer"></span><button class="iconbtn" data-act="bzoom" data-z="-0.1" aria-label="Zoom out">−</button><span class="mono muted" style="font-size:12px">' + Math.round(z * 100) + '%</span><button class="iconbtn" data-act="bzoom" data-z="0.1" aria-label="Zoom in">+</button><button class="pill sm" data-act="bexport">Export</button></div><div class="bwrap"><div class="bcanvas" id="bcanvas" data-scroll="1"><div class="binner" style="transform:scale(' + z + ')"><svg class="barrows" width="1400" height="900">' + ARROW_DEFS + '<g id="barr">' + arrows() + '</g></svg>' +
    it.map(x => '<div class="bitem k-' + x.kind + (S.bsel === x.id ? ' sel' : '') + (S.bfrom === x.id ? ' from' : '') + '" data-bid="' + x.id + '" style="left:' + x.x + 'px;top:' + x.y + 'px;width:' + x.w + 'px;height:' + x.h + 'px;' + (x.kind === 'frame' ? '' : 'background:' + x.col + ';') + (x.kind === 'box' ? 'color:#fff;' : '') + '"><div class="btext" data-bt="' + x.id + '">' + esc(x.text) + '</div><span class="bby">' + x.by + '</span></div>').join('') + '</div></div><div class="bask"><b style="font-size:13px">Ask an agent to draw</b><textarea id="bq" rows="3" style="width:100%" placeholder="e.g. Add the steps after launch"></textarea><button class="pill sm pri" data-act="bask">Ask designer</button><div class="muted" style="font-size:12px">Double-click a card to edit its text. Drag to move.</div></div></div></div>';
};
CHANGE.boardsel = el => { S.boardSel = el.value; toast('Only "Release 2.4 plan" has sample cards'); };
ACT.badd = d => { bsnap(); const id = 'i' + (S.n++), k = d.k; S.board.items.push({id, x: 600 + Math.round(Math.random() * 60), y: 80 + Math.round(Math.random() * 60), w: k === 'frame' ? 260 : 170, h: k === 'frame' ? 200 : 80, kind: k, col: k === 'box' ? '#2f6fe0' : k === 'frame' ? '#2a2f39' : '#ffd666', text: k === 'frame' ? 'Frame' : 'New card', by: 'you'}); S.bsel = id; render(); };
ACT.bconnect = () => { S.bmode = S.bmode === 'connect' ? 'select' : 'connect'; S.bfrom = null; render(); };
ACT.bdel = () => { if (!S.bsel) return; bsnap(); S.board.items = S.board.items.filter(x => x.id !== S.bsel); S.board.links = S.board.links.filter(l => !l.includes(S.bsel)); S.bsel = null; render(); };
ACT.bundo = () => { const s = S.bundo.pop(); if (s) { S.board = JSON.parse(s); render(); } };
ACT.bzoom = d => { S.bzoom = Math.min(1.6, Math.max(0.5, Math.round((S.bzoom + +d.z) * 10) / 10)); render(); };
ACT.bexport = () => { const it = id => S.board.items.find(x => x.id === id); const mm = 'flowchart LR\n' + S.board.items.filter(x => x.kind !== 'frame').map(x => '  ' + x.id + '["' + x.text.replace(/"/g, "'") + '"]').join('\n') + '\n' + S.board.links.filter(([a, b]) => it(a) && it(b)).map(([a, b]) => '  ' + a + ' --> ' + b).join('\n'); modal('Export board', '<div class="lbl">Mermaid</div><textarea id="mmout" rows="10" class="mono" style="width:100%" readonly>' + esc(mm) + '</textarea><div class="crow" style="margin-top:8px"><button class="pill pri" data-act="copy" data-src="mmout">Copy</button><span class="muted" style="font-size:12px">PNG and SVG export would sit here too.</span></div>'); };
ACT.bask = () => { const q = (byId('bq').value || 'Add the steps after launch').trim(); bsnap(); ['Watch errors for a day', 'Write a short retro', 'Plan 2.5'].forEach((t, i) => setTimeout(() => { const id = 'i' + (S.n++), prev = S.board.items[S.board.items.length - 1]; S.board.items.push({id, x: 900, y: 60 + i * 120, w: 180, h: 80, kind: 'sticky', col: '#f9b4c6', text: t, by: 'designer'}); if (prev && prev.kind !== 'frame') S.board.links.push([prev.id, id]); render(); }, 500 + i * 600)); toast('designer: "' + q.slice(0, 40) + '"'); };
document.addEventListener('pointerdown', e => {
  const el = e.target.closest && e.target.closest('[data-bid]'); if (!el || S.view !== 'boards' || e.target.isContentEditable) return;
  const id = el.dataset.bid;
  if (S.bmode === 'connect') { if (!S.bfrom) { S.bfrom = id; render(); } else if (S.bfrom !== id) { bsnap(); S.board.links.push([S.bfrom, id]); S.bfrom = null; S.bmode = 'select'; render(); } return; }
  const x = S.board.items.find(i => i.id === id), z = S.bzoom, sx = e.clientX, sy = e.clientY, ox = x.x, oy = x.y; let moved = false;
  S.bsel = id; document.querySelectorAll('.bitem.sel').forEach(n => n.classList.remove('sel')); el.classList.add('sel');
  const tb = document.querySelector('[data-act="bdel"]'); if (tb) tb.disabled = false;
  const move = ev => { const dx = (ev.clientX - sx) / z, dy = (ev.clientY - sy) / z; if (!moved && Math.abs(dx) + Math.abs(dy) > 3) { moved = true; bsnap(); } if (!moved) return; x.x = Math.max(0, Math.round(ox + dx)); x.y = Math.max(0, Math.round(oy + dy)); el.style.left = x.x + 'px'; el.style.top = x.y + 'px'; const g = byId('barr'); if (g) g.innerHTML = arrows(); };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); save(); };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
});
document.addEventListener('dblclick', e => { const t = e.target.closest && e.target.closest('[data-bt]'); if (!t) return; t.contentEditable = 'true'; t.focus(); const r = document.createRange(); r.selectNodeContents(t); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
document.addEventListener('focusout', e => { const t = e.target.closest && e.target.closest('[data-bt]'); if (!t || t.contentEditable !== 'true') return; t.contentEditable = 'false'; const x = S.board.items.find(i => i.id === t.dataset.bt); if (x && x.text !== t.textContent) { bsnap(); x.text = t.textContent; save(); } });
// Apps
function appSettings(a) {
  return '<div class="view under"><div class="two"><div class="card"><h3>Keeping it fresh</h3><label class="lbl" for="apr">Refresh its data</label><select id="apr" data-act="apr" style="width:100%">' + ['Never', 'Every Monday at 08:00 (workflow)', 'Every day at 07:00 (workflow)', 'When I open it'].map(o => '<option' + (o === a.refresh ? ' selected' : '') + '>' + o + '</option>').join('') + '</select><div class="muted" style="font-size:12px;margin-top:6px">A refresh is a workflow run: an agent updates the data and the app shows the new version.</div><div class="row" style="margin-top:14px;gap:10px"><button class="switch' + (a.model ? ' on' : '') + '" role="switch" aria-checked="' + a.model + '" aria-label="Let the app ask a model" data-act="appmodel" data-id="' + a.id + '"><span></span></button><span>Let the app ask a model (no tools, no chat history)</span></div><label class="lbl" for="alim" style="display:block;margin-top:10px">Daily token limit</label><input id="alim" type="number" value="' + a.limit + '" style="width:140px"></div><div class="card"><h3>Sites it may reach</h3>' + (a.sites.length ? a.sites.map(s2 => '<div class="lrow row"><span style="flex:1">' + esc(s2) + '</span><button class="pill sm" data-act="appsite" data-id="' + a.id + '" data-s="' + esc(s2) + '">Remove</button></div>').join('') : '<div class="muted">None. The app cannot reach the network.</div>') + '<h3 style="margin-top:14px">Versions</h3><div class="lrow">Version ' + a.ver + ' · now</div>' + (a.ver > 1 ? '<button class="pill sm" data-act="apprevert" data-id="' + a.id + '">Go back to version ' + (a.ver - 1) + '</button>' : '') + '<h3 style="margin-top:14px">On this device</h3><div class="crow"><button class="pill sm" data-act="appinstall">Install on this device</button><button class="pill sm" data-act="appdel" data-id="' + a.id + '">Delete app</button></div></div></div></div>';
}
V.apps = () => {
  if (S.appOpen) {
    const a = S.apps.find(x => x.id === S.appOpen);
    return '<div class="col1"><div class="row wrap subhead"><button class="pill sm" data-act="appclose">← Apps</button><h1 style="margin:0;flex:1;text-transform:capitalize">' + esc(a.name) + '</h1>' + seg('apptab', S.appTab, [['app', 'App'], ['settings', 'Settings']]) + '<button class="pill sm" data-act="appchange" data-id="' + a.id + '">Change it by asking</button></div>' + (S.appTab === 'app' ? '<div class="apphost" id="apphost"></div>' : appSettings(a)) + '</div>';
  }
  return '<div class="view"><h1>Apps</h1><p class="lede">Pages your agents made, kept as small apps. Use "Save as app" on any page in a chat. An app can refresh its data with a workflow, and you change it by asking.</p><div class="grid fit">' + S.apps.map(a => '<button class="acard" data-act="appopen" data-id="' + a.id + '"><div class="appthumb" data-thumb="' + a.page + '"></div><b style="font-size:16px;text-transform:capitalize">' + esc(a.name) + '</b><div class="muted" style="font-size:12px">From ' + esc(a.from) + ' · version ' + a.ver + '</div><div class="crow"><span class="pill sm">' + (a.refresh === 'Never' ? 'Static' : 'Refreshes') + '</span>' + (a.model ? '<span class="pill sm">Asks a model</span>' : '') + '</div></button>').join('') + '</div></div>';
};
AFTER.push(() => {
  const h = byId('apphost'); if (h && S.appOpen) h.attachShadow({mode: 'open'}).innerHTML = PAGES[S.apps.find(x => x.id === S.appOpen).page].html;
  document.querySelectorAll('[data-thumb]').forEach(t => { t.attachShadow({mode: 'open'}).innerHTML = '<div style="transform:scale(.42);transform-origin:0 0;width:238%;pointer-events:none">' + PAGES[t.dataset.thumb].html + '</div>'; });
});
ACT.appopen = d => { S.appOpen = d.id; S.appTab = 'app'; render(); };
ACT.appclose = () => { S.appOpen = null; render(); };
ACT.apptab = d => { S.appTab = d.v; render(); };
ACT.appchange = d => { const a = S.apps.find(x => x.id === d.id); S.chat = 'dm-designer'; S.to = 'designer'; S.draft = 'Change the app "' + a.name + '": '; S.appOpen = null; go('chats'); };
CHANGE.apr = el => { S.apps.find(x => x.id === S.appOpen).refresh = el.value; toast('Saved'); };
ACT.appmodel = d => { const a = S.apps.find(x => x.id === d.id); a.model = !a.model; render(); };
ACT.appsite = d => { const a = S.apps.find(x => x.id === d.id); a.sites = a.sites.filter(s2 => s2 !== d.s); render(); };
ACT.apprevert = d => { const a = S.apps.find(x => x.id === d.id); a.ver--; toast('Back to version ' + a.ver); };
ACT.appinstall = () => toast('Score installs from your browser menu as an app (PWA)');
ACT.appdel = d => { S.apps = S.apps.filter(x => x.id !== d.id); S.appOpen = null; toast('App deleted'); };
