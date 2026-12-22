'use strict';
// Code: file tree, editor, diff, git panel and a terminal. Sample repository only.
const ORIG = {
  'apps/server/src/rooms/feed.ts': "import { db } from '../db'\n\n// Live activity feed for a room.\nexport async function loadFeed(roomId: string, since: number) {\n  const rows = await db.events.where({ roomId }).above(since)\n  return rows.sort((a, b) => a.at - b.at)\n}\n\nexport function sameMillisecond(a: { at: number }, b: { at: number }) {\n  return a.at === b.at\n}\n",
  'apps/server/src/rooms/feed.test.ts': "import { loadFeed } from './feed'\n\ntest('keeps events in the same millisecond', async () => {\n  const rows = await loadFeed('room-1', 0)\n  expect(rows).toHaveLength(3)\n})\n",
  'apps/web/src/room/Feed.tsx': "export function Feed({ rows }) {\n  return (\n    <ol className=\"feed\">\n      {rows.map(r => <li key={r.id}>{r.text}</li>)}\n    </ol>\n  )\n}\n",
  'docs/upgrade-2.4.md': "# Upgrading to 2.4\n\n## Upgrading from 2.3\n1. Back up the data folder.\n2. Run score migrate.\n3. Restart.\n",
  'CHANGELOG.md': "# Changelog\n\n## 2.4\n- Faster room loading\n- Live screen on phones\n- Cost per model in Usage\n",
  'package.json': "{\n  \"name\": \"score\",\n  \"version\": \"2.4.0\",\n  \"private\": true\n}\n"};
SEEDS.push(s => {
  s.code = {files: Object.assign({}, ORIG), open: ['apps/server/src/rooms/feed.ts', 'docs/upgrade-2.4.md'], cur: 'apps/server/src/rooms/feed.ts', side: 'git', diff: null, branch: 'release/2.4', msg: '', staged: {}, ahead: 1,
    log: [{h: '4f2a91c', m: 'Release notes 2.4', by: 'builder', t: '20 min ago'}, {h: '9c1e2d3', m: 'Keep events in the same millisecond', by: 'builder', t: 'yesterday'}, {h: '1b7e0aa', m: 'Room feed', by: 'builder', t: '2 days ago'}],
    term: ['score on release/2.4', '$ pnpm test feed', ' ✓ apps/server/src/rooms/feed.test.ts (1 test) 12ms', ''], comments: [{line: 5, by: 'reviewer', text: 'Sort is stable here, good. Add a test with two equal timestamps?'}]};
  s.code.files['apps/server/src/rooms/feed.ts'] = ORIG['apps/server/src/rooms/feed.ts'].replace('return rows.sort((a, b) => a.at - b.at)', 'return rows.sort((a, b) => a.at - b.at || a.seq - b.seq)');
});
const changed = () => Object.keys(S.code.files).filter(p => S.code.files[p] !== ORIG[p]);
function tree() {
  const dirs = {}; Object.keys(S.code.files).sort().forEach(p => { const i = p.lastIndexOf('/'), d = i < 0 ? '' : p.slice(0, i); (dirs[d] = dirs[d] || []).push(p); });
  return Object.keys(dirs).sort().map(d => (d ? '<div class="tdir mono">▾ ' + esc(d) + '/</div>' : '') + dirs[d].map(p => '<button class="tfile mono' + (p === S.code.cur ? ' on' : '') + '" data-act="copen" data-p="' + esc(p) + '" style="padding-left:' + (d ? 22 : 8) + 'px">' + esc(p.split('/').pop()) + (changed().includes(p) ? ' <span style="color:var(--rev)">M</span>' : '') + '</button>').join('')).join('');
}
function diffLines(a, b) {
  const x = a.split('\n'), y = b.split('\n'), out = []; let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (x[i] === y[j]) { out.push([' ', x[i]]); i++; j++; }
    else if (j < y.length && x.indexOf(y[j], i) === -1) { if (i < x.length && y.indexOf(x[i], j) === -1) { out.push(['-', x[i]]); i++; } out.push(['+', y[j]]); j++; }
    else { out.push(['-', x[i]]); i++; }
  }
  return out;
}
function gitPanel() {
  const ch = changed(), C = S.code;
  return '<div class="card"><div class="row"><span class="mono">⎇</span><select data-act="branch" class="tiny" aria-label="Branch">' + ['release/2.4', 'main', 'fix/feed-order'].map(b => '<option' + (b === C.branch ? ' selected' : '') + '>' + b + '</option>').join('') + '</select><span class="spacer"></span></div><div class="row" style="margin-top:8px"><span class="muted" style="font-size:12px;flex:1">' + C.ahead + ' commit' + (C.ahead === 1 ? '' : 's') + ' to push</span><button class="pill sm" data-act="cpull">Pull</button><button class="pill sm" data-act="cpush">Push</button></div></div>' +
    '<div class="card"><h3>Changes <span class="muted mono">' + ch.length + '</span></h3>' + (ch.length ? ch.map(p => '<div class="row lrow"><input type="checkbox" aria-label="Stage ' + esc(p) + '" data-act="cstage" data-p="' + esc(p) + '"' + (C.staged[p] ? ' checked' : '') + '><button class="mono ell" style="flex:1;text-align:left;font-size:12px" data-act="cdiff" data-p="' + esc(p) + '">' + esc(p) + '</button><span style="color:var(--rev)">M</span><button class="iconbtn" title="Discard" aria-label="Discard changes to ' + esc(p) + '" data-act="cdiscard" data-p="' + esc(p) + '">↺</button></div>').join('') : '<div class="muted">No changes.</div>') +
    '<textarea id="cmsg" data-in="cmsg" rows="2" style="width:100%;margin-top:8px" placeholder="Commit message">' + esc(C.msg) + '</textarea><div class="crow" style="margin-top:6px"><button class="pill pri sm" data-act="ccommit">Commit staged</button><button class="pill sm" data-act="cwrite">Ask builder to write the message</button></div></div>' +
    '<div class="card"><h3>History</h3>' + C.log.map(l => '<div class="lrow"><span class="mono" style="color:var(--leadT)">' + l.h + '</span> ' + esc(l.m) + '<div class="muted" style="font-size:12px">' + l.by + ' · ' + l.t + '</div></div>').join('') + '</div>';
}
V.code = () => {
  const C = S.code, p = C.cur, text = C.files[p], lines = text.split('\n').length;
  const tabs = '<div class="etabs">' + C.open.map(o => '<button class="etab mono' + (o === p ? ' on' : '') + '" data-act="copen" data-p="' + esc(o) + '">' + esc(o.split('/').pop()) + (changed().includes(o) ? ' ●' : '') + '</button>').join('') + '</div>';
  const editor = C.diff ? '<div class="row" style="padding:8px 12px;border-bottom:1px solid var(--ln2)"><b class="mono" style="flex:1">' + esc(C.diff) + ' · changes</b><button class="pill sm" data-act="cdiff" data-p="">Back to editor</button></div><div class="dl mono codeview">' + diffLines(ORIG[C.diff] || '', C.files[C.diff]).map(([s, t]) => '<div class="' + (s === '-' ? 'del' : s === '+' ? 'add' : '') + '">' + s + ' ' + esc(t) + '</div>').join('') + '</div>'
    : '<div class="presence"><span class="row" style="gap:6px">' + av('builder', 14) + '<b style="color:var(--build)">builder</b> is in this file</span><span class="muted">line 6</span><span class="spacer"></span><button class="pill sm" data-act="cask">Ask builder about this file</button></div><div class="editor"><pre class="gutter mono" aria-hidden="true">' + Array.from({length: lines}, (_, i) => (i + 1) + (C.comments.some(c => c.line === i + 1 && p.endsWith('feed.ts')) ? ' 💬' : '')).join('\n') + '</pre><textarea id="code" class="mono codearea" spellcheck="false" data-in="code" aria-label="Editor">' + esc(text) + '</textarea></div>' + (p.endsWith('feed.ts') ? C.comments.map(c => '<div class="ccomment">' + av(c.by, 16) + '<div><b style="color:' + A(c.by).txt + '">' + c.by + '</b> on line ' + c.line + ': ' + esc(c.text) + '</div></div>').join('') : '');
  const term = '<div class="term"><div class="row" style="padding:4px 10px;border-bottom:1px solid var(--ln2)"><b style="font-size:12px;flex:1">Terminal</b><span class="muted" style="font-size:11px">Commands run in the agent sandbox; risky ones ask first</span></div><pre class="mono termout" id="termout" data-scroll="bottom">' + esc(C.term.join('\n')) + '</pre><div class="row" style="padding:4px 10px 8px"><span class="mono" style="color:var(--build)">$</span><input id="tin" class="mono" style="flex:1;border:0;background:transparent" placeholder="git status, pnpm test, ls, help" aria-label="Terminal command"></div></div>';
  return '<div class="codewrap"><div class="ctree"><div class="row"><h2 style="flex:1">score</h2><span class="muted mono" style="font-size:11px">⎇ ' + esc(C.branch) + '</span></div>' + tree() + '</div><div class="cmain">' + tabs + editor + term + '</div><div class="cside">' + seg('cside', C.side, [['git', 'Git'], ['review', 'Review']]) + (C.side === 'git' ? gitPanel() : '<div class="card"><h3>Review requests</h3><div class="lrow">' + av('reviewer', 14) + ' reviewer reviewed <b>release/2.4</b> · approved after 1 send-back</div><div class="lrow">' + av('builder', 14) + ' builder asks for review on <b>fix/feed-order</b> <button class="pill sm" data-act="creview">Ask reviewer</button></div></div>') + '</div></div>';
};
ACT.copen = d => { const C = S.code; if (!C.open.includes(d.p)) C.open.push(d.p); C.cur = d.p; C.diff = null; render(); };
ACT.cdiff = d => { S.code.diff = d.p || null; render(); };
ACT.cside = d => { S.code.side = d.v; render(); };
ACT.cstage = (d, e, el) => { S.code.staged[d.p] = el.checked; };
ACT.cdiscard = d => { S.code.files[d.p] = ORIG[d.p]; delete S.code.staged[d.p]; if (S.code.diff === d.p) S.code.diff = null; toast('Changes discarded'); };
CHANGE.branch = el => { S.code.branch = el.value; S.code.term.push('$ git switch ' + el.value, 'Switched to branch \'' + el.value + '\''); render(); };
INPUT.code = el => { const was = changed().length; S.code.files[S.code.cur] = el.value; const g = document.querySelector('.gutter'); if (g) g.textContent = Array.from({length: el.value.split('\n').length}, (_, i) => i + 1).join('\n'); if (changed().length !== was) render(); };
INPUT.cmsg = el => { S.code.msg = el.value; };
document.addEventListener('scroll', e => { if (e.target.id === 'code') { const g = document.querySelector('.gutter'); if (g) g.scrollTop = e.target.scrollTop; } }, true);
ACT.ccommit = () => {
  const C = S.code, st = changed().filter(p => C.staged[p]);
  if (!st.length) return toast('Tick the files to commit first');
  if (!C.msg.trim()) return toast('Write a commit message');
  const h = Math.random().toString(16).slice(2, 9); C.log.unshift({h, m: C.msg.trim(), by: 'you', t: 'just now'}); st.forEach(p => { ORIG[p] = C.files[p]; delete C.staged[p]; }); C.msg = ''; C.ahead++; C.term.push('$ git commit -m "…"', '[' + C.branch + ' ' + h + '] ' + st.length + ' file(s) changed'); toast('Committed ' + st.length + ' file(s)');
};
ACT.cwrite = () => { S.code.msg = 'Sort feed events by time, then by sequence'; toast('builder wrote a message'); };
ACT.cpull = () => { S.code.term.push('$ git pull', 'Already up to date.'); toast('Already up to date'); };
ACT.cpush = () => {
  const ap = {id: 'ap' + (S.n++), chat: 'dm-builder', a: 'builder', kind: 'Command', cmd: 'git push origin ' + S.code.branch, why: 'Pushing asks first. You started it from Code.', status: 'open'};
  S.approvals.push(ap); S.events['dm-builder'].push({t: 'approval', id: ap.id});
  CONT[ap.id] = r => { if (r !== 'Refused') { S.code.term.push('$ git push origin ' + S.code.branch, 'To github.com:team/score.git', '   ' + S.code.log[0].h + '  ' + S.code.branch + ' -> ' + S.code.branch); S.code.ahead = 0; } };
  modal('Push needs your approval', approvalHtml(ap) + '<div class="muted" style="font-size:12px;margin-top:8px">It is also in Needs you.</div>');
};
const oldAns = ACT.ans; ACT.ans = (d, e) => { oldAns(d, e); if (S.modal && /approval/.test(S.modal.title)) { S.modal = null; render(); } };
ACT.cask = () => { S.chat = 'dm-builder'; S.draft = 'About ' + S.code.cur + ': '; go('chats'); };
ACT.creview = () => { toast('reviewer is reviewing fix/feed-order'); };
const TERMCMD = {
  'git status': () => ['On branch ' + S.code.branch].concat(changed().length ? ['Changes not staged:'].concat(changed().map(p => '  modified: ' + p)) : ['nothing to commit, working tree clean']),
  'git log': () => S.code.log.map(l => l.h + ' ' + l.m),
  'pnpm test': () => [' ✓ apps/server/src/rooms/feed.test.ts (1 test)', ' ✓ 412 tests passed (6.2s)'],
  ls: () => [...new Set(Object.keys(S.code.files).map(p => p.split('/')[0]))],
  help: () => ['This mockup knows: git status, git log, pnpm test, ls, clear'],
};
KEYS.tin = e => { if (e.key !== 'Enter') return; const v = e.target.value.trim(); e.target.value = ''; if (v === 'clear') S.code.term = []; else S.code.term.push('$ ' + v, ...(TERMCMD[v] ? TERMCMD[v]() : [v.split(' ')[0] + ': not in this mockup (try help)'])); render(); };
