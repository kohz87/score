'use strict';
// Code, the Agent part: an agent beside the files. It gets the folder, the open file and the selected lines, changes files in front
// of you, and says what it changed. The same talk as under Chats. Sample answers only.
const CAN = {coder: 'write', builder: 'write', reviewer: 'read'}; // who can open this folder, and what they may do in it
const CMODELS = {coder: ['claude-opus-5-5', 'claude-sonnet-5-5'], builder: ['claude-sonnet-5-5', 'claude-opus-5-5'], reviewer: ['gpt-5.5-codex', 'gpt-5.5']};
SEEDS.push(s => {
  s.code.side = 'agent';
  s.ca = {who: 'coder', draft: '', w: 400, sel: null, file: true, sheet: false, stop: 0, mark: {}, effort: 'Medium'};
  s.events['dm-coder'] = [
    {t: 'you', text: 'Two events in the same millisecond can swap places. Why?', refs: ['feed.ts']},
    {t: 'agent', a: 'coder', text: 'The sort looked at the time only. Equal times kept the order the database gave. I now sort by time, then by sequence.'}];
  s.events['dm-reviewer'] = s.events['dm-reviewer'] || [];
  s.chats.push({id: 'dm-coder', kind: 'dm', agent: 'coder', title: 'coder', status: 'idle'}, {id: 'dm-reviewer', kind: 'dm', agent: 'reviewer', title: 'reviewer', status: 'idle'});
});
const caChat = () => 'dm-' + S.ca.who, base = p => p.split('/').pop();
const caBusy = () => (S.events[caChat()] || []).some(e => e.t === 'steps' && e.status === 'working');
const linesOf = s => s[0] === s[1] ? 'line ' + s[0] : 'lines ' + s[0] + '–' + s[1];

function refChips() {
  const c = S.ca, out = ['<span class="cref"><span class="mono">score/</span></span>'];
  if (c.file) out.push('<span class="cref"><span class="mono ell">' + esc(base(S.code.cur)) + '</span><button data-act="caoff" data-k="file" aria-label="Don\'t send ' + esc(base(S.code.cur)) + '">×</button></span>');
  if (c.sel) out.push('<span class="cref on"><span>' + linesOf(c.sel) + '</span><button data-act="caoff" data-k="sel" aria-label="Don\'t send the selected lines">×</button></span>');
  return out.join('');
}
function changeCard(e) {
  const files = Object.keys(e.after);
  return '<div class="diff"><div class="dh"><b style="flex:1">' + (e.undone ? 'Changes undone' : 'Changed ' + files.length + ' file' + (files.length > 1 ? 's' : '')) + '</b><button class="pill sm" data-act="caundo" data-id="' + e.id + '">' + (e.undone ? 'Redo' : 'Undo') + '</button></div>' +
    files.map(p => { const d = diffLines(e.before[p], e.after[p]), n = x => d.filter(l => l[0] === x).length; return '<button class="cafile" data-act="cashow" data-p="' + esc(p) + '"' + (e.undone ? ' disabled' : '') + '><span class="mono ell" style="flex:1">' + esc(base(p)) + '</span><span class="cplus">+' + n('+') + '</span><span class="cminus">−' + n('-') + '</span><span class="muted">See changes ›</span></button>'; }).join('') + '</div>';
}
const oldEvent = eventHtml;
eventHtml = e => {
  if (e.t === 'changes') return changeCard(e);
  if (e.t === 'you' && e.refs && e.refs.length) return '<div class="you">' + esc(e.text) + '<div class="yrefs mono">' + e.refs.map(esc).join(' · ') + '</div></div>';
  if (e.t === 'pass') return '<div><button class="pill sm" data-act="capass" data-id="' + e.id + '">Ask coder to change it</button></div>';
  return oldEvent(e);
};
function agentPart() {
  const c = S.ca, g = A(c.who), busy = caBusy(), read = CAN[c.who] === 'read', ev = S.events[caChat()] || [];
  const head = '<div class="cahead">' + av(c.who, 18) + '<select data-act="cawho" class="tiny" aria-label="Agent">' + Object.keys(CAN).map(k => '<option value="' + k + '"' + (k === c.who ? ' selected' : '') + '>' + k + ' · ' + A(k).engine.split(' · ')[0] + '</option>').join('') + '</select><span class="spacer"></span><button class="pill sm" data-act="caopen">Open in Chats</button></div>';
  const tips = c.sel ? ['Explain ' + linesOf(c.sel), 'Make this simpler'] : ['Add a test for this', 'Explain this file'];
  const stream = '<div class="castream" id="castream" data-scroll="bottom">' + (ev.length ? ev.map(eventHtml).join('') : '<div class="muted">Say what you want changed. ' + c.who + ' sees this folder and the file you have open.</div>') + '</div>';
  const bar = '<div class="cabar">' + (read ? '<div class="canote">' + c.who + ' can read this folder, not change it. <button class="linkish" data-act="nav" data-v="team">Change under Agents</button></div>' : '') +
    (busy ? '' : '<div class="catips">' + tips.map(t => '<button class="pill sm" data-act="catip" data-t="' + esc(t) + '">' + esc(t) + '</button>').join('') + '</div>') +
    '<div class="cbox"><div class="crefs" id="crefs">' + refChips() + '</div><textarea id="cadraft" rows="2" placeholder="' + (busy ? c.who + ' reads this next' : 'What should ' + c.who + ' do here?') + '" aria-label="Message to ' + c.who + '">' + esc(c.draft) + '</textarea><div class="crow" style="flex-wrap:nowrap"><select class="tiny ell" data-act="camodel" aria-label="Model">' + CMODELS[c.who].map(m => '<option' + (m === g.model ? ' selected' : '') + '>' + m + '</option>').join('') + '</select><select class="tiny" data-act="caeffort" aria-label="Effort">' + ['Low', 'Medium', 'High'].map(m => '<option' + (m === c.effort ? ' selected' : '') + '>' + m + '</option>').join('') + '</select><span class="spacer"></span>' + (busy ? '<button class="pill sm" data-act="castop">Stop</button>' : '') + '<button class="send" data-act="casend" aria-label="Send"' + (c.draft.trim() ? '' : ' disabled') + '>↑</button></div></div></div>';
  return '<div class="caagent">' + head + stream + bar + '</div>';
}

// What the agent changes, for each sample file. Each gives the new text of one or more files.
const EDITS = {
  'apps/server/src/rooms/feed.ts': f => ({'apps/server/src/rooms/feed.test.ts': f['apps/server/src/rooms/feed.test.ts'].trimEnd() + "\n\ntest('two events at the same time keep their sequence', async () => {\n  const rows = await loadFeed('room-2', 0)\n  expect(rows.map(r => r.seq)).toEqual([1, 2])\n})\n", 'apps/server/src/rooms/feed.ts': f['apps/server/src/rooms/feed.ts'].replace('// Live activity feed for a room.\n', '// Live activity feed for a room. Equal times keep their sequence.\n')}),
  'apps/server/src/rooms/feed.test.ts': f => ({'apps/server/src/rooms/feed.test.ts': f['apps/server/src/rooms/feed.test.ts'].trimEnd() + "\n\ntest('an empty room has no events', async () => {\n  expect(await loadFeed('empty', 0)).toEqual([])\n})\n"}),
  'apps/web/src/room/Feed.tsx': f => ({'apps/web/src/room/Feed.tsx': f['apps/web/src/room/Feed.tsx'].replace('<ol className="feed">', '<ol className="feed" aria-live="polite">')}),
  'docs/upgrade-2.4.md': f => ({'docs/upgrade-2.4.md': f['docs/upgrade-2.4.md'].trimEnd() + '\n4. Open Settings and check the version.\n'}),
  'CHANGELOG.md': f => ({'CHANGELOG.md': f['CHANGELOG.md'].trimEnd() + '\n- Events at the same time keep their order\n'}),
  'package.json': f => ({'package.json': f['package.json'].replace('"private": true', '"private": true,\n  "engines": {"node": ">=24"}')}),
};
function marksOf(a, b) { const out = []; let n = 0; diffLines(a, b).forEach(([s]) => { if (s !== '-') n++; if (s === '+') out.push(n); }); return out; }
function putFiles(texts, before) { Object.keys(texts).forEach(p => { S.code.files[p] = texts[p]; if (!S.code.open.includes(p)) S.code.open.push(p); S.ca.mark[p] = before ? marksOf(before[p], texts[p]) : []; }); }
function caSend(text) {
  const c = S.ca, C = S.code, who = c.who, id = caChat(), refs = ['score/'].concat(c.file ? [base(C.cur)] : [], c.sel ? [linesOf(c.sel)] : []);
  const file = C.cur, sel = c.sel; S.events[id].push({t: 'you', text, refs}); c.draft = ''; c.sel = null; C.diff = null;
  const asks = /explain|why|what|how/i.test(text), say = t => S.events[id].push({t: 'agent', a: who, text: t});
  const read = {v: 'Read', g: base(file) + (sel ? ', ' + linesOf(sel) : ''), ms: '0.2s', d: 'Read ' + file};
  if (asks) return caRun(id, who, [read], () => say(sel ? 'These lines read the events since a point in time and put them in order: by time, and where two are equal, by sequence.' : base(file) + ' is ' + C.files[file].split('\n').length + ' lines. ' + (/feed\.ts$/.test(file) ? 'It loads the events of a room and sorts them by time, then by sequence.' : 'Select lines to ask about a part of it.')));
  if (CAN[who] === 'read') return caRun(id, who, [read], () => { say('I would add one test for equal times and say so in the comment above. I can only read here.'); S.events[id].push({t: 'pass', id: 'p' + (S.n++)}); });
  const after = EDITS[file](C.files), before = {}; Object.keys(after).forEach(p => { before[p] = C.files[p]; if (after[p] === before[p]) after[p] = before[p].trimEnd() + '\n\n'; });
  const rows = [read].concat(Object.keys(after).map(p => ({v: 'Edit', g: base(p), ms: '0.1s', d: 'Changed ' + p, put: p})), [{v: 'Command', g: 'pnpm test feed', ms: '1.4s', d: '$ pnpm test feed\n✓ all tests passed'}]);
  caRun(id, who, rows, () => { S.events[id].push({t: 'changes', id: 'c' + (S.n++), before, after, undone: false}); say('Done. ' + Object.keys(after).map(base).join(' and ') + (Object.keys(after).length > 1 ? ' are' : ' is') + ' changed and the tests pass.'); }, r => { if (r.put) { C.cur = r.put; putFiles({[r.put]: after[r.put]}, before); } });
}
function caRun(id, who, rows, after, each) {
  const ev = {t: 'steps', id: 's' + (S.n++), a: who, status: 'working', secs: 0, tok: 0, rows: []}, turn = ++S.ca.stop; S.events[id].push(ev); setStatus(who, 'working'); render();
  const end = () => { ev.rows.forEach(r => { r.run = false; }); ev.status = 'done'; setStatus(who, 'idle'); };
  rows.forEach((r, i) => setTimeout(() => {
    if (S.ca.stop !== turn) { if (ev.status === 'working') { end(); S.events[id].push({t: 'agent', a: who, text: 'Stopped. What is already changed stays; Undo is in Git.'}); render(); } return; }
    if (i) ev.rows[i - 1].run = false; ev.rows.push(Object.assign({run: true}, r)); ev.tok += 1800; if (each) each(r); render();
    if (i === rows.length - 1) setTimeout(() => { if (S.ca.stop !== turn) { end(); return render(); } end(); after(); render(); }, 1000);
  }, 600 + i * 1300));
}

// The page: the Agent part first in the row, a handle to widen it, and marks on the lines that were just changed.
const oldCode = V.code;
V.code = () => {
  const C = S.code, c = S.ca, side = C.side; C.side = side === 'agent' ? 'review' : side; let h = oldCode(); C.side = side;
  const at = h.lastIndexOf('<div class="cside">'), segm = seg('cside', side, [['agent', 'Agent'], ['git', 'Git'], ['review', 'Review']]);
  const oldSeg = seg('cside', side === 'agent' ? 'review' : side, [['git', 'Git'], ['review', 'Review']]);
  const rest = h.slice(at + 19).replace(oldSeg, () => ''), close = '<button class="pill sm show-phone" data-act="casheet">Close</button>';
  h = h.slice(0, at) + '<div class="cresizer hide-phone" id="cresizer" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Width of the side" title="Drag to resize"></div><div class="cside' + (side === 'agent' ? ' agent' : '') + (c.sheet ? ' open' : '') + '" style="width:' + c.w + 'px"><div class="casegrow">' + segm + close + '</div>' + (side === 'agent' ? agentPart() + '</div></div>' : rest);
  const work = caBusy() && CAN[c.who] === 'write', g = A(c.who);
  h = h.replace(/<div class="presence">.*?<button class="pill sm" data-act="cask">.*?<\/button><\/div>/, () => '<div class="presence">' + (work ? '<span class="row" style="gap:6px">' + av(c.who, 14) + '<span><b style="color:' + g.txt + '">' + c.who + '</b> is working here</span></span>' : '<span class="muted">Select lines to ask about them</span>') + '<span class="spacer"></span><span id="caask"></span><button class="pill sm" data-act="cask">Ask ' + c.who + ' about this file</button></div>');
  h = h.replace('<div class="etabs">', () => '<div class="etabs"><button class="etab show-phone" data-act="casheet">Agent · Git</button>');
  const marks = c.mark[C.cur] || [];
  return C.diff || !marks.length ? h : h.replace('<div class="editor">', () => '<div class="editor"><div class="cmarks" id="cmarks" aria-hidden="true">' + marks.map(n => '<i style="top:' + (10 + (n - 1) * 20) + 'px"></i>').join('') + '</div>');
};
function askButton() { const el = byId('caask'); if (el) el.innerHTML = S.ca.sel ? '<button class="pill sm pri" data-act="caasksel">Ask about ' + linesOf(S.ca.sel) + '</button>' : ''; const r = byId('crefs'); if (r) r.innerHTML = refChips(); }
document.addEventListener('selectionchange', () => {
  const el = document.activeElement; if (!el || el.id !== 'code' || S.view !== 'code') return;
  const a = el.selectionStart, b = el.selectionEnd, n = i => el.value.slice(0, i).split('\n').length, was = JSON.stringify(S.ca.sel);
  S.ca.sel = a === b ? null : [n(a), n(b > a && el.value[b - 1] === '\n' ? b - 1 : b)]; if (JSON.stringify(S.ca.sel) !== was) askButton();
});
AFTER.push(() => { if (S.view === 'code') { askButton(); const t = byId('code'), m = byId('cmarks'); if (t && m) m.style.transform = 'translateY(' + -t.scrollTop + 'px)'; } });
document.addEventListener('scroll', e => { const m = byId('cmarks'); if (m && e.target.id === 'code') m.style.transform = 'translateY(' + -e.target.scrollTop + 'px)'; }, true);
const toDraft = () => { S.code.side = 'agent'; if (!matchMedia('(min-width: 901px)').matches) S.ca.sheet = true; render(); const d = byId('cadraft'); if (d) d.focus(); };
ACT.cask = () => { S.ca.file = true; toDraft(); };
ACT.caasksel = () => { S.ca.file = true; toDraft(); };
ACT.caoff = d => { S.ca[d.k] = d.k === 'sel' ? null : false; render(); };
ACT.casend = () => { const t = S.ca.draft.trim(); if (t) caSend(t); };
ACT.catip = d => caSend(d.t);
ACT.castop = () => { S.ca.stop++; };
ACT.casheet = () => { S.ca.sheet = !S.ca.sheet; render(); };
ACT.caopen = () => ACT.chat({id: caChat()});
ACT.cashow = d => { S.code.cur = d.p; S.code.diff = d.p; S.ca.sheet = false; render(); };
ACT.caundo = d => { const e = S.events[caChat()].find(x => x.id === d.id); e.undone = !e.undone; S.code.diff = null; putFiles(e.undone ? e.before : e.after, e.undone ? null : e.before); toast(e.undone ? 'Changes undone' : 'Changes put back'); };
ACT.capass = () => { S.ca.who = 'coder'; caSend('Do what reviewer suggests: one test for equal times.'); };
CHANGE.cawho = el => { S.ca.who = el.value; render(); };
CHANGE.camodel = el => { A(S.ca.who).model = el.value; render(); };
CHANGE.caeffort = el => { S.ca.effort = el.value; };
INPUT.cadraft = el => { S.ca.draft = el.value; const b = document.querySelector('.cabar .send'); if (b) b.disabled = !el.value.trim(); };
KEYS.cadraft = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ACT.casend(); } };
const oldOpen = ACT.copen; ACT.copen = d => { S.ca.file = true; S.ca.sel = null; oldOpen(d); };
const caWidth = w => { const m = document.querySelector('.main'); S.ca.w = Math.round(Math.min(Math.max(320, m.clientWidth - 220 - 420), Math.max(320, w))); document.querySelector('.cside').style.width = S.ca.w + 'px'; };
KEYS.cresizer = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); caWidth(S.ca.w + (e.key === 'ArrowLeft' ? 24 : -24)); save(); } };
document.addEventListener('pointerdown', e => {
  if (e.target.id !== 'cresizer') return; e.preventDefault(); const el = e.target, right = document.querySelector('.main').getBoundingClientRect().right; el.setPointerCapture(e.pointerId); el.classList.add('drag');
  const move = ev => caWidth(right - ev.clientX); el.addEventListener('pointermove', move); el.addEventListener('pointerup', () => { el.removeEventListener('pointermove', move); el.classList.remove('drag'); save(); }, {once: true});
});
