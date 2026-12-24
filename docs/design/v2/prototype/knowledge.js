'use strict';
// Knowledge: notes and files in folders, with tags. What an agent remembers is its own folder under Memory.
const MEM_ROOM = 4000; // tokens an agent reads of its memory at the start of a chat
const noteTok = t => Math.max(1, Math.round(t.length / 4));
SEEDS.push(s => {
  const h = (...l) => l;
  s.kfolders = ['Guides', 'Guides/Design', 'Inbox', 'Pages', 'Releases', 'Releases/2.4'];
  s.kopen = {Guides: true, Releases: true, Memory: true, 'Memory/builder': true};
  s.notes = [
    {id: 'n1', t: 'How we write release notes', folder: 'Guides', by: 'lead', d: '3 days ago', access: 'read', tags: ['release', 'writing'], body: '# How we write release notes\n\nStart with **what changed for people**, then the upgrade steps, then fixes.\n\n- Keep each line short.\n- Link the upgrade guide: [[Upgrade guide 2.3]]\n- Never promise dates.\n\nSee also [[Brand colours]].'},
    {id: 'n5', t: 'Tailscale setup', folder: 'Guides', by: 'you', d: '8 Dec', access: 'none', tags: ['setup'], body: '# Tailscale setup\n\nPair each browser with a one-time link. Manage devices in *Settings → Remote access*.'},
    {id: 'n3', t: 'Brand colours', folder: 'Guides/Design', by: 'designer', d: '1 Dec', access: 'read', tags: ['design'], body: '# Brand colours\n\n- Violet for lead\n- Green for builder\n- Amber for reviewer\n- Pink for designer'},
    {id: 'n2', t: 'Upgrade guide 2.3', folder: 'Releases', by: 'builder', d: '12 Dec', access: 'edit', tags: ['release', 'setup'], body: '# Upgrade guide 2.3\n\n1. Back up the data folder.\n2. Run `score migrate`.\n3. Restart Score.'},
    {id: 'n7', t: 'Checklist 2.4', folder: 'Releases/2.4', by: 'lead', d: 'yesterday', access: 'edit', tags: ['release'], body: '# Checklist 2.4\n\n- Notes reviewed\n- Upgrade path tested\n- Tag asked for'},
    {id: 'n6', t: 'vendor-terms.pdf', folder: 'Inbox', by: 'you', d: 'today', access: 'read', tags: ['contract'], file: true, body: 'PDF · 3 pages · added from your phone'},
    {id: 'm1', t: 'About its work', folder: 'Memory/builder', when: 'always', d: '10 min ago', by: 'builder', from: 'Release notes 2.4', tags: ['release'], body: '# About its work\n\n- Run the tests before saying it is done.\n- Release notes start with what changed for people. See [[How we write release notes]].\n- The upgrade path changed in 2.4: back up first, then `score migrate`.\n- Never push. Ask, and wait for the answer.', hist: [h('builder', '10 min ago', 'Added "The upgrade path changed in 2.4"'), h('you', '2 days ago', 'Corrected "Never push without asking"'), h('builder', '6 days ago', 'Wrote the note')]},
    {id: 'm2', t: 'About you', folder: 'Memory/builder', when: 'always', d: '2 days ago', by: 'you', tags: [], body: '# About you\n\n- Wants short answers, with the result first.\n- Works in Singapore time.\n- Prefers one pull request for each fix.', hist: [h('you', '2 days ago', 'Added "Prefers one pull request for each fix"'), h('builder', '9 days ago', 'Wrote the note')]},
    {id: 'm3', t: 'Release steps', folder: 'Memory/builder', when: 'needed', d: '3 days ago', by: 'builder', from: 'Release notes 2.4', tags: ['release'], body: '# Release steps\n\n1. Merge what reviewer accepted.\n2. Write the changelog.\n3. Run every test.\n4. Ask before the tag.\n\nThe long form is in [[Upgrade guide 2.3]].', hist: [h('builder', '3 days ago', 'Wrote the note')]},
    {id: 'm4', t: 'Release notes 2.4', folder: 'Memory/builder/Chat summaries', when: 'needed', d: 'today', by: 'builder', from: 'Release notes 2.4', tags: ['release'], body: '# Release notes 2.4\n\nRead the changelog and the 2.3 guide and drafted the notes. Reviewer sent back the upgrade path once. Open: the tag.', hist: [h('builder', 'today', 'Wrote the summary when the chat got long')]},
    {id: 'm5', t: 'About its work', folder: 'Memory/lead', when: 'always', d: 'yesterday', by: 'lead', from: 'General', tags: [], body: '# About its work\n\n- Give reviewer every change that touches data.\n- Split work so that each part can be tested alone.', hist: [h('lead', 'yesterday', 'Added "Split work so that each part can be tested alone"')]},
    {id: 'm6', t: 'About you', folder: 'Memory/lead', when: 'always', d: '5 days ago', by: 'lead', from: 'General', tags: [], body: '# About you\n\n- Ask early when a decision costs money.\n- Send the summary in the morning.', hist: [h('lead', '5 days ago', 'Wrote the note')]},
    {id: 'm7', t: 'About its work', folder: 'Memory/reviewer', when: 'always', d: '4 days ago', by: 'you', tags: [], body: '# About its work\n\n- Check the upgrade path in every release.\n- Say what to change, not only what is wrong.', hist: [h('you', '4 days ago', 'Wrote the note')]},
    {id: 'm8', t: 'About its work', folder: 'Memory/designer', when: 'always', d: '1 Dec', by: 'designer', from: 'Direct', tags: ['design'], body: '# About its work\n\n- Colours are in [[Brand colours]].\n- Leave space around things. No crowded pages.', hist: [h('designer', '1 Dec', 'Wrote the note')]}];
  s.noteSel = 'n1'; s.kmode = 'split'; s.kq = ''; s.ktagsel = null; s.kfold = 'Guides'; s.kfiles = false;
});
const curNote = () => S.notes.find(n => n.id === S.noteSel) || S.notes[0];
const tagsOf = n => n.tags || (n.tags = []);
const memAgent = f => { const m = f.match(/^Memory\/([^/]+)/); return m && S.agents[m[1]] ? m[1] : null; };
const within = (f, top) => f === top || f.startsWith(top + '/');
const leaf = f => f.slice(f.lastIndexOf('/') + 1);
const parent = f => f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '';
const fixed = f => f === 'Memory' || (memAgent(f) && f.split('/').length === 2);
function folders() {
  const all = new Set(['Memory'].concat(Object.keys(S.agents).map(a => 'Memory/' + a), S.kfolders, S.notes.map(n => n.folder)));
  all.forEach(f => { for (let p = parent(f); p; p = parent(p)) all.add(p); });
  return [...all].sort((a, b) => (within(a, 'Memory') - within(b, 'Memory')) || a.localeCompare(b));
}
const allTags = () => { const c = {}; S.notes.forEach(n => tagsOf(n).forEach(t => { c[t] = (c[t] || 0) + 1; })); return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
const noteRow = (n, depth, path) => '<button class="job knote' + (n.id === curNote().id ? ' on' : '') + '" draggable="true" data-act="knote" data-id="' + n.id + '" style="padding-left:' + (10 + depth * 16) + 'px"><span class="kic">' + (n.file ? '▧' : '▤') + '</span><span class="t">' + esc(n.t) + (path ? '<span class="kpath">' + esc(n.folder.replace(/\//g, ' / ')) + '</span>' : '') + '</span></button>';
function treeLevel(top, depth, all) {
  return all.filter(f => parent(f) === top).map(f => {
    const open = !!S.kopen[f], a = f.split('/').length === 2 ? memAgent(f) : null, count = S.notes.filter(n => within(n.folder, f)).length;
    return '<div class="kfrow' + (S.kfold === f ? ' sel' : '') + '" data-drop="' + esc(f) + '"><button class="job kfold" data-act="kfold" data-f="' + esc(f) + '" aria-expanded="' + open + '" style="padding-left:' + (10 + depth * 16) + 'px"><span class="kchev">' + (open ? '▾' : '▸') + '</span>' + (a ? av(a, 14) : '') + '<span class="t">' + esc(leaf(f)) + '</span><span class="muted" style="font-size:12px">' + count + '</span></button><button class="iconbtn kfmore" data-act="kfmenu" data-f="' + esc(f) + '" aria-label="Folder ' + esc(leaf(f)) + ': more">⋯</button></div>' + (open ? treeLevel(f, depth + 1, all) + S.notes.filter(n => n.folder === f).map(n => noteRow(n, depth + 1)).join('') : '');
  }).join('');
}
function knowTree() {
  const q = S.kq.trim().toLowerCase().replace(/^#/, ''), tag = S.ktagsel;
  const hits = q || tag ? S.notes.filter(n => (!tag || tagsOf(n).includes(tag)) && (!q || (n.t + ' ' + n.body + ' ' + n.folder + ' ' + tagsOf(n).join(' ')).toLowerCase().includes(q))) : null;
  return '<div class="ktree"><input id="kq" data-in="kq" placeholder="Search notes and tags" value="' + esc(S.kq) + '" style="width:100%" aria-label="Search notes and tags"><div class="crow knews"><button class="pill sm" data-act="knew">+ Note</button><button class="pill sm" data-act="knewfold">+ Folder</button><label class="pill sm">⇪ File<input type="file" id="kfile" hidden></label></div>'
    + (hits ? '<div class="row lbl" style="padding:2px 10px 6px"><span style="flex:1">' + hits.length + (hits.length === 1 ? ' note' : ' notes') + (tag ? ' with #' + esc(tag) : '') + '</span><button class="wikilink" data-act="kclear">Show folders</button></div>' + hits.map(n => noteRow(n, 0, true)).join('') : treeLevel('', 0, folders()))
    + '<div class="ktags"><div class="lbl">Tags</div><div class="crow">' + allTags().map(([t, c]) => '<button class="pill sm' + (tag === t ? ' on' : '') + '" data-act="ktagsel" data-t="' + esc(t) + '">#' + esc(t) + ' <span class="muted">' + c + '</span></button>').join('') + '</div></div></div>';
}
function memFill(a) {
  const used = S.notes.filter(n => memAgent(n.folder) === a && n.when === 'always').reduce((s, n) => s + noteTok(n.body), 0), pct = Math.min(100, Math.round(used / MEM_ROOM * 100));
  return '<div class="card"><div class="row" style="margin-bottom:12px">' + av(a, 24) + '<b>What ' + a + ' remembers</b></div><div class="mfill"><div style="width:' + Math.max(2, pct) + '%;background:' + (pct > 85 ? 'var(--you)' : A(a).col) + '"></div></div><div class="muted" style="font-size:12px;margin-top:6px">' + used + ' of ' + MEM_ROOM + ' tokens read in every chat</div></div>';
}
function props(n) {
  const a = memAgent(n.folder), opt = (v, l, cur) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(l) + '</option>', back = S.notes.filter(x => x !== n && x.body.includes('[[' + n.t + ']]'));
  const row = (l, c, id) => '<div class="kprop"><label class="lbl"' + (id ? ' for="' + id + '"' : '') + '>' + l + '</label>' + c + '</div>';
  const code = a && /sign-in|plan/.test(A(a).engine);
  return (a ? memFill(a) : '') + '<div class="card"><h3>Properties</h3>'
    + row('Folder', '<select id="kmove" data-act="kmove">' + folders().filter(f => f !== 'Memory').map(f => opt(f, f.replace(/\//g, ' / '), n.folder)).join('') + '</select>', 'kmove')
    + row('Tags', '<div class="crow">' + tagsOf(n).map(t => '<span class="ktag"><button data-act="ktagsel" data-t="' + esc(t) + '">#' + esc(t) + '</button><button data-act="kuntag" data-t="' + esc(t) + '" aria-label="Remove tag ' + esc(t) + '">×</button></span>').join('') + '<input id="ktag" list="ktaglist" placeholder="+ Add tag" aria-label="Add a tag"><datalist id="ktaglist">' + allTags().filter(([t]) => !tagsOf(n).includes(t)).map(([t]) => '<option value="' + esc(t) + '">').join('') + '</datalist></div>', 'ktag')
    + (a ? row(a + ' reads it', '<select id="kwhen" data-act="kwhen">' + opt('always', 'In every chat', n.when) + opt('needed', 'When it is needed', n.when) + '</select>', 'kwhen') + row('Seen by', '<span>You and ' + a + '</span>') : row('Agents may', '<select id="kacc" data-act="kacc">' + opt('edit', 'Read and edit', n.access) + opt('read', 'Only read', n.access) + opt('none', 'Not see it', n.access) + '</select>', 'kacc'))
    + row('Changed', '<span>' + n.by + ' · ' + n.d + '</span>') + (n.from ? row('From chat', '<span>' + esc(n.from) + '</span>') : '')
    + (code ? '<div class="muted" style="font-size:12px;margin-top:8px">' + a + ' runs on ' + A(a).engine.split(' ·')[0] + '. Score gives it these notes; what the program keeps for itself stays there.</div>' : '') + '</div>'
    + (back.length ? '<div class="card"><h3>Linked from</h3>' + back.map(x => '<button class="wikilink" data-act="knote" data-id="' + x.id + '">' + esc(x.t) + '</button>').join('<br>') + '</div>' : '')
    + (n.hist ? '<div class="card"><h3>History</h3>' + n.hist.map(x => '<div class="lrow"><b>' + x[0] + '</b> <span class="muted">' + x[1] + '</span><br>' + esc(x[2]) + '</div>').join('') + '</div>' : '')
    + '<button class="pill" data-act="kdel">' + (a ? 'Forget this note' : 'Delete this ' + (n.file ? 'file' : 'note')) + '</button>';
}
V.knowledge = () => {
  const n = curNote(), a = memAgent(n.folder);
  const head = '<div class="khead"><div style="flex:1;min-width:120px"><div class="lbl kcrumb"><button class="wikilink kfilesbtn" data-act="kfiles">‹ Files</button><span>' + esc(n.folder.replace(/\//g, ' / ')) + '</span></div>' + (n.file ? '<b style="font-size:18px">' + esc(n.t) + '</b>' : '<input id="ktitle" data-in="ktitle" class="titleinput" value="' + esc(n.t) + '" aria-label="Title">') + '</div><button class="pill sm kpropbtn" data-act="kprops">Properties</button>' + (n.file ? '' : seg('kmode', S.kmode, [['edit', 'Edit'], ['split', 'Split'], ['preview', 'Read']])) + '</div>';
  const fmts = [['**', '**', 'B'], ['*', '*', 'I'], ['# ', '', 'H'], ['- ', '', '•'], ['[[', ']]', '[[ ]]'], ['`', '`', '</>']];
  const body = n.file
    ? '<div class="pdfview"><div class="pdfpage"><b>Vendor terms</b><p>1. Services. The vendor provides the services described in the order form.</p><p>2. Fees. Fees are due within 30 days.</p><p>3. Term. This agreement runs for 12 months and renews unless either side gives 30 days\' notice.</p><p style="color:#888">Sample document</p></div></div>'
    : '<div class="ktools">' + fmts.map(([x, y, l]) => '<button class="iconbtn" data-act="kfmt" data-a="' + esc(x) + '" data-b="' + esc(y) + '" aria-label="Format ' + esc(l) + '">' + esc(l) + '</button>').join('') + '<span class="spacer"></span>' + (S.kAgent ? '<span class="row" style="gap:6px;font-size:12px">' + av(S.kAgent, 14) + '<b style="color:' + A(S.kAgent).txt + '">' + S.kAgent + '</b> is writing…</span>' : a ? '' : '<button class="pill sm" data-act="kask">Ask designer to improve it</button>') + '</div><div class="kbody k-' + S.kmode + '">' + (S.kmode !== 'preview' ? '<textarea id="kbody" data-in="kbody" class="kedit mono" aria-label="Note text">' + esc(n.body) + '</textarea>' : '') + (S.kmode !== 'edit' ? '<div class="kprev" id="kprev">' + md(n.body) + '</div>' : '') + '</div>'
      + (a ? '<div class="madd"><input id="mfact" placeholder="Something ' + a + ' should remember" aria-label="Something ' + a + ' should remember"><button class="pill pri" data-act="mfact">Add</button></div>' : '');
  return '<div class="kwrap' + (S.kfiles ? ' files' : '') + '">' + knowTree() + '<div class="kmain">' + head + body + '</div><div class="kside">' + (S.modal ? '' : props(n)) + '</div></div>';
};
const reprops = () => { if (S.modal && S.modal.title === 'Properties') S.modal.html = '<div class="kpropbox">' + props(curNote()) + '</div>'; };
const openTo = f => { for (let p = f; p; p = parent(p)) S.kopen[p] = true; S.kfold = f; };
const touched = (n, what) => { if (n.hist) { if (n.by !== 'you' || n.d !== 'just now') n.hist.unshift(['you', 'just now', what]); else n.hist[0][2] = what; } n.by = 'you'; n.d = 'just now'; };
function pick(id) { S.noteSel = id; S.kfiles = false; S.modal = null; openTo(curNote().folder); render(); }
function moveNote(n, f) {
  if (n.folder === f || f === 'Memory') return;
  const was = memAgent(n.folder), now = memAgent(f); n.folder = f; openTo(f);
  if (now) { n.when = n.when || 'needed'; n.hist = n.hist || [['you', 'just now', 'Moved here']]; } else if (was) { n.access = 'read'; delete n.when; }
  reprops(); toast(now && now !== was ? 'Moved. Only you and ' + now + ' see it now' : was && !now ? 'Moved. Every agent can read it now' : 'Moved to ' + leaf(f));
}
ACT.knote = d => pick(d.id);
ACT.notelink = d => { const n = S.notes.find(x => x.t === d.t); if (n) pick(n.id); else toast('No note called "' + d.t + '" yet'); };
ACT.kfold = d => { S.kopen[d.f] = !S.kopen[d.f]; S.kfold = d.f; render(); };
ACT.kfiles = () => { S.kfiles = true; render(); };
ACT.kclear = () => { S.kq = ''; S.ktagsel = null; render(); };
ACT.ktagsel = d => { S.ktagsel = S.ktagsel === d.t ? null : d.t; S.modal = null; if (S.ktagsel) S.kfiles = true; render(); };
ACT.kmode = d => { S.kmode = d.v; render(); };
ACT.kprops = () => { S.modal = {title: 'Properties', html: ''}; reprops(); render(); };
ACT.knew = () => { const f = S.kfold === 'Memory' || !S.kfold ? 'Guides' : S.kfold, a = memAgent(f), id = 'n' + (S.n++); S.notes.push(Object.assign({id, t: 'Untitled note', folder: f, by: 'you', d: 'just now', access: 'read', tags: [], body: '# Untitled note\n\n'}, a ? {when: 'needed', hist: [['you', 'just now', 'Wrote the note']]} : {})); S.kmode = 'split'; S.kq = ''; S.ktagsel = null; pick(id); };
ACT.knewfold = d => { const top = d.f || ''; modal(top ? 'New folder in ' + leaf(top) : 'New folder', '<label class="lbl" for="kfname">Name</label><input id="kfname" style="width:100%;margin:4px 0 14px" placeholder="e.g. Clients"><button class="pill pri" data-act="kmkfold" data-f="' + esc(top) + '">Create folder</button>'); const i = byId('kfname'); if (i) i.focus(); };
const folderName = () => byId('kfname').value.trim().replace(/[\/\\]/g, '-');
ACT.kmkfold = d => { const v = folderName(); if (!v) return; const f = (d.f ? d.f + '/' : '') + v; if (folders().includes(f)) return toast('That folder exists already'); S.kfolders.push(f); S.modal = null; openTo(f); toast('Folder created'); };
KEYS.kfname = e => { if (e.key === 'Enter') { const b = document.querySelector('.mbody .pill.pri'); if (b) b.click(); } };
ACT.kfmenu = d => { const f = d.f, n = S.notes.filter(x => within(x.folder, f)).length; modal(leaf(f), '<div class="list" style="gap:8px"><button class="pill" data-act="knewfold" data-f="' + esc(f) + '">New folder inside</button>' + (fixed(f) ? '<div class="muted" style="font-size:13px">Score keeps this folder for ' + (f === 'Memory' ? 'what agents remember' : leaf(f)) + '. It can\'t be renamed or deleted.</div>' : '<label class="lbl" for="kfname">Rename</label><div class="crow"><input id="kfname" value="' + esc(leaf(f)) + '" style="flex:1;min-width:0"><button class="pill pri" data-act="krenfold" data-f="' + esc(f) + '">Rename</button></div><button class="pill" data-act="kdelfold" data-f="' + esc(f) + '">' + (n ? 'Delete, and move its ' + n + (n === 1 ? ' note' : ' notes') + ' to Inbox' : 'Delete folder') + '</button>') + '</div>'); };
const refold = (from, to) => { S.kfolders = [...new Set(S.kfolders.map(f => within(f, from) ? to + f.slice(from.length) : f))]; S.notes.forEach(n => { if (within(n.folder, from)) n.folder = to + n.folder.slice(from.length); }); };
ACT.krenfold = d => { const v = folderName(), to = (parent(d.f) ? parent(d.f) + '/' : '') + v; if (!v || to === d.f) return; if (folders().includes(to)) return toast('That folder exists already'); refold(d.f, to); S.modal = null; openTo(to); toast('Renamed'); };
ACT.kdelfold = d => { S.notes.forEach(n => { if (within(n.folder, d.f)) n.folder = 'Inbox'; }); S.kfolders = S.kfolders.filter(f => !within(f, d.f)); if (!S.kfolders.includes('Inbox')) S.kfolders.push('Inbox'); S.kfold = 'Inbox'; S.modal = null; toast('Folder deleted'); };
CHANGE.kmove = el => moveNote(curNote(), el.value);
CHANGE.kacc = el => { curNote().access = el.value; reprops(); toast('Saved'); };
CHANGE.kwhen = el => { const n = curNote(); n.when = el.value; touched(n, n.when === 'always' ? 'Read in every chat from now on' : 'Looked up when needed from now on'); reprops(); toast('Saved'); };
function addTag() { const el = byId('ktag'); if (!el) return; const t = el.value.trim().toLowerCase().replace(/^#+/, '').replace(/[\s,]+/g, '-'), n = curNote(); el.value = ''; if (t && !tagsOf(n).includes(t)) n.tags.push(t); reprops(); render(); const e2 = byId('ktag'); if (e2) e2.focus(); }
KEYS.ktag = e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); } };
ACT.kuntag = d => { const n = curNote(); n.tags = tagsOf(n).filter(t => t !== d.t); reprops(); render(); };
INPUT.kq = el => { S.kq = el.value; render(); };
INPUT.kbody = el => { const n = curNote(); n.body = el.value; touched(n, 'Edited the text'); const p = byId('kprev'); if (p) p.innerHTML = md(el.value); };
INPUT.ktitle = el => { curNote().t = el.value; };
ACT.kfmt = d => { const t = byId('kbody'); if (!t) return toast('Switch to Edit or Split'); const a = t.selectionStart, b = t.selectionEnd, v = t.value; t.value = v.slice(0, a) + d.a + v.slice(a, b) + d.b + v.slice(b); t.focus(); t.setSelectionRange(a + d.a.length, b + d.a.length); INPUT.kbody(t); };
ACT.kask = () => { const n = curNote(), add = '\n\n## Checklist\n- Read the upgrade guide first\n- Test on a copy of the data\n- Tell people what changed'; let i = 0; S.kAgent = 'designer'; render(); const h = setInterval(() => { i += 4; n.body = n.body.replace(/\n\n## Checklist[\s\S]*$/, '') + add.slice(0, i); const t = byId('kbody'); if (t && document.activeElement !== t && curNote() === n) t.value = n.body; const p = byId('kprev'); if (p && curNote() === n) p.innerHTML = md(n.body); if (i >= add.length) { clearInterval(h); S.kAgent = null; render(); toast('designer added a checklist'); } }, 60); };
ACT.mfact = () => { const v = byId('mfact').value.trim(); if (!v) return; if (/(password|api.?key|secret)\s*[:=]/i.test(v)) return toast('Keys and passwords are not kept in memory'); const n = curNote(); n.body = n.body.replace(/\s*$/, '') + '\n- ' + v; touched(n, 'Added "' + v + '"'); byId('mfact').value = ''; toast(memAgent(n.folder) + ' will remember that'); };
KEYS.mfact = e => { if (e.key === 'Enter') { e.preventDefault(); ACT.mfact(); } };
ACT.kdel = () => { const n = curNote(), a = memAgent(n.folder); modal((a ? 'Forget "' : 'Delete "') + n.t + '"?', '<p style="margin:0 0 16px">' + (a ? a + ' will no longer know this. The note and its history are removed, also from the chat where it was written.' : 'Agents can no longer read it, and links to it show as missing.') + '</p><div class="crow"><button class="pill pri" data-act="kdel2" data-id="' + n.id + '">' + (a ? 'Forget it' : 'Delete') + '</button><button class="pill" data-act="closemodal">Keep it</button></div>'); };
ACT.kdel2 = d => { const f = curNote().folder; S.notes = S.notes.filter(n => n.id !== d.id); S.modal = null; const next = S.notes.find(n => n.folder === f) || S.notes[0]; if (next) S.noteSel = next.id; toast('Done'); };
ACT.agentmem = d => { const n = S.notes.find(x => memAgent(x.folder) === d.a); S.agentSel = null; openTo('Memory/' + d.a); if (n) S.noteSel = n.id; else { S.view = 'knowledge'; ACT.knew(); } go('knowledge'); };
document.addEventListener('change', e => { if (e.target.id !== 'kfile') return; const f = e.target.files && e.target.files[0]; if (!f) return; const id = 'n' + (S.n++); S.notes.push({id, t: f.name, folder: 'Inbox', by: 'you', d: 'just now', access: 'read', tags: [], file: true, body: Math.max(1, Math.round(f.size / 1024)) + ' kB · added just now'}); pick(id); });
let dragged = null;
const dropRow = e => dragged && e.target.closest && e.target.closest('[data-drop]');
document.addEventListener('dragstart', e => { const r = e.target.closest && e.target.closest('.knote'); if (r) { dragged = r.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragged); } });
document.addEventListener('dragover', e => { document.querySelectorAll('.kfrow.over').forEach(x => x.classList.remove('over')); const r = dropRow(e); if (r && r.dataset.drop !== 'Memory') { e.preventDefault(); r.classList.add('over'); } });
document.addEventListener('drop', e => { const r = dropRow(e); if (!r) return; e.preventDefault(); const n = S.notes.find(x => x.id === dragged); dragged = null; if (n) moveNote(n, r.dataset.drop); });
document.addEventListener('dragend', () => { dragged = null; document.querySelectorAll('.kfrow.over').forEach(x => x.classList.remove('over')); });
