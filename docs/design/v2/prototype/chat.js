'use strict';
// Chats: rooms (the team) and direct chats (one agent), the step stream, approvals, and the right panel.
const PAGES = {
  dash: {name: 'cost-dashboard.html', kb: 14, by: 'builder', html: '<style>*{box-sizing:border-box}.w{font:13px/1.45 Inter,system-ui,sans-serif;color:#1d1f24;background:#f6f7f9;border-radius:12px;padding:20px;min-height:100%}.h{font-size:20px;font-weight:700;margin:0}.s{color:#6b7079;font-size:12px}.k{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:14px 0}.t{background:#fff;border:1px solid #e3e5ea;border-radius:10px;padding:10px 12px}.t b{display:block;font-size:22px}.c{background:#fff;border:1px solid #e3e5ea;border-radius:10px;padding:12px 12px 30px}.bars{display:flex;align-items:flex-end;gap:8px;height:150px;margin-top:8px}.bars div{flex:1;background:#a9c2f2;border-radius:4px 4px 0 0;position:relative}.bars div.top{background:#2f6fe0}.bars span{position:absolute;bottom:-18px;left:0;right:0;text-align:center;font-size:11px;color:#6b7079}</style><div class="w"><p class="h">Job costs, 15–21 Dec</p><div class="s">From Score usage · 21 jobs · sample figures</div><div class="k"><div class="t">Spend this week<b>$32.90</b><span class="s">+18% on last week</span></div><div class="t">Most expensive day<b style="color:#2f6fe0">Wed</b><span class="s">$8.40 · release job</span></div><div class="t">Cost per job<b>$1.57</b><span class="s">median $1.10</span></div><div class="t">Cache hits<b style="color:#1d7a52">41%</b><span class="s">of input tokens</span></div></div><div class="c"><b>Spend by day</b><div class="bars"><div style="height:62%"><span>Mon</span></div><div style="height:48%"><span>Tue</span></div><div class="top" style="height:100%"><span>Wed</span></div><div style="height:55%"><span>Thu</span></div><div style="height:71%"><span>Fri</span></div><div style="height:18%"><span>Sat</span></div><div style="height:26%"><span>Sun</span></div></div></div></div>'},
  notes: {name: 'release-notes-2.4.html', kb: 6, by: 'builder', html: '<style>.w{font:14px/1.6 Georgia,serif;color:#1d1f24;background:#fbfaf7;border-radius:12px;padding:24px 26px;min-height:100%}h1{font:700 24px Inter,system-ui,sans-serif;margin:0 0 4px}h2{font:600 15px Inter,system-ui,sans-serif;margin:18px 0 4px}.s{font:12px Inter,system-ui,sans-serif;color:#6b7079}</style><div class="w"><h1>Score 2.4</h1><div class="s">Release notes · draft by builder · approved by reviewer</div><h2>What is new</h2><p>Faster room loading. The live screen now works on phones. Usage shows cost per model.</p><h2>Upgrading from 2.3</h2><p>1. Back up the data folder.<br>2. Run <code>score migrate</code>.<br>3. Restart Score.</p></div>'},
  timer: {name: 'standup-timer.html', kb: 4, by: 'designer', html: '<style>.w{font:14px Inter,system-ui,sans-serif;background:#fff4e8;color:#3b2412;border-radius:12px;padding:28px;text-align:center;min-height:100%}.n{font:700 64px/1 Inter,system-ui,sans-serif;margin:14px 0}.p{display:inline-block;background:#3b2412;color:#fff4e8;border-radius:99px;padding:6px 16px;margin:4px}</style><div class="w"><b>Stand-up timer</b><div class="n">01:30</div><div>Next: builder · reviewer · designer</div><div style="margin-top:12px"><span class="p">Start</span><span class="p">Skip</span></div></div>'},
};
SEEDS.push(s => {
  s.chat = 'rel';
  s.panel = {w: 460, mode: 'open', tab: 'results', page: null, pageMode: 'preview', phone: false};
  s.to = 'team'; s.tools = {Web: true, Files: true, Screen: false}; s.draft = ''; s.open = {}; s.n = 10;
  s.cost = {job: 1.84, today: 6.2}; s.ctx = 38;
  s.chats = [
    {id: 'rel', kind: 'room', title: 'Release notes 2.4', status: 'needs', members: ['lead', 'builder', 'reviewer']},
    {id: 'feed', kind: 'room', title: 'Activity feed', status: 'done', members: ['lead', 'builder', 'reviewer']},
    {id: 'q', kind: 'room', title: 'Queue research', status: 'idle', members: ['lead', 'designer']},
    {id: 'dm-builder', kind: 'dm', agent: 'builder', title: 'builder', status: 'idle'},
    {id: 'dm-designer', kind: 'dm', agent: 'designer', title: 'designer', status: 'idle'},
    {id: 'dm-lead', kind: 'dm', agent: 'lead', title: 'lead', status: 'idle'}];
  s.events = {
    rel: [
      {t: 'you', text: 'Ship the release notes for 2.4, with the migration steps for 2.3 users.'},
      {t: 'agent', a: 'lead', text: 'Builder drafts the notes; reviewer checks the upgrade path before anything is published.'},
      {t: 'steps', id: 's1', a: 'builder', status: 'done', secs: 134, tok: 18000, rows: [
        {v: 'Read', g: 'docs/CHANGELOG.md and the 2.3 upgrade guide', ms: '0.4s', d: 'Read 2 files, 214 lines.'},
        {v: 'Command', g: 'Run the migration tests · pnpm test migrations', ms: '41s', d: '$ pnpm test migrations\n✓ 38 tests passed'},
        {v: 'Edit', g: 'docs/upgrade-2.4.md', ms: '0.2s', d: 'Rewrote the "Upgrading from 2.3" section.'}]},
      {t: 'diff', id: 'd1', files: 'docs/upgrade-2.4.md · CHANGELOG.md', undone: false, lines: [[' ', '12', '## Upgrading from 2.3'], ['-', '13', 'Run the usual upgrade.'], ['+', '13', '1. Back up the data folder. 2. Run score migrate. 3. Restart.']]},
      {t: 'agent', a: 'reviewer', text: 'Upgrade path is complete now. Approved.', tag: 'approved after 1 send-back'},
      {t: 'file', p: 'notes'},
      {t: 'approval', id: 'ap1'}],
    feed: [{t: 'you', text: 'Add a live activity feed to the room.'}, {t: 'agent', a: 'builder', text: 'Done: the feed updates while work is live. Events in the same millisecond are no longer skipped.'}, {t: 'agent', a: 'reviewer', text: 'Approved.', tag: 'approved first time'}],
    q: [{t: 'you', text: 'Queue up research on agent desktops for next week.'}, {t: 'agent', a: 'lead', text: 'Queued as a schedule: Monday at 09:00. See Workflows → Scheduled.'}, {t: 'approval', id: 'ap2'}],
    'dm-builder': [{t: 'you', text: 'What is left on the release branch?'}, {t: 'agent', a: 'builder', text: 'Only the push. It waits for your approval in the Release notes room.'}],
    'dm-designer': [{t: 'agent', a: 'designer', text: 'Hi. Ask me for a board, a screen sketch or a picture.'}],
    'dm-lead': [],
  };
  s.approvals = [
    {id: 'ap1', chat: 'rel', a: 'builder', kind: 'Command', cmd: 'git push origin release/2.4', why: 'First push to this repository in this job.', status: 'open'},
    {id: 'ap2', chat: 'q', a: 'lead', kind: 'Question', cmd: 'Use the paid search tool for this job? About $0.40.', why: 'Paid tools ask first.', status: 'open'}];
});
const curChat = () => S.chats.find(c => c.id === S.chat) || S.chats[0];
function stepsHtml(e) {
  const ag = A(e.a), work = e.status === 'working';
  return '<div class="group" style="border-color:' + ag.col + '"><div class="ghead"><b style="color:' + ag.txt + '">' + ag.name + '</b><span class="muted">' + (work ? '<span class="spin"></span> working' : 'done') + ' · ' + secs(e.secs) + ' · ' + ktok(e.tok) + ' tokens</span>' + (work ? '<button class="pill sm" data-act="watch" data-a="' + e.a + '">Watch screen</button>' : '') + '</div>' +
    e.rows.map((r, i) => { const k = e.id + ':' + i, op = S.open[k]; return '<button class="step" data-act="step" data-k="' + k + '"><span style="color:' + (r.run ? 'var(--mut)' : 'var(--build)') + '">' + (r.run ? '<span class="spin"></span>' : '✓') + '</span><span class="mono vb">' + esc(r.v) + '</span><span class="tg">' + esc(r.g) + '</span><span class="mono tm">' + esc(r.ms) + '</span><span class="muted">' + (op ? '⌄' : '›') + '</span></button>' + (op ? '<div class="detail mono">' + esc(r.d) + '</div>' : ''); }).join('') + '</div>';
}
function approvalHtml(x) {
  if (!x) return '';
  const ag = A(x.a);
  if (x.status !== 'open') return '<div class="appr done"><div style="font-size:13px"><b style="color:' + ag.txt + '">' + ag.name + '</b> · ' + x.kind + ' <span class="okchip">' + esc(x.status) + '</span></div><div class="cmd mono">' + esc(x.cmd) + '</div></div>';
  return '<div class="appr"><div style="font-size:13px;color:var(--you);font-weight:600">' + ag.name + ' needs you · ' + x.kind + '</div><div class="cmd mono">' + esc(x.cmd) + '</div><div style="font-size:12px;color:#b8a77e">' + esc(x.why) + '</div><div class="crow"><button class="pill amb" data-act="ans" data-id="' + x.id + '" data-r="Approved">Approve</button><button class="pill" data-act="ans" data-id="' + x.id + '" data-r="Always allowed for this job">Always for this job</button><button class="pill" data-act="ans" data-id="' + x.id + '" data-r="Refused">Don\'t</button></div></div>';
}
function eventHtml(e) {
  if (e.t === 'you') return '<div class="you">' + esc(e.text) + '</div>';
  if (e.t === 'agent') { const ag = A(e.a); return '<div class="amsg">' + av(e.a) + '<div><b style="color:' + ag.txt + '">' + ag.name + '</b>' + esc(e.text) + (e.tag ? ' <span class="okchip">' + esc(e.tag) + '</span>' : '') + (e.link ? ' <button class="pill sm" data-act="nav" data-v="' + e.link[0] + '">' + esc(e.link[1]) + '</button>' : '') + '</div></div>'; }
  if (e.t === 'steps') return stepsHtml(e);
  if (e.t === 'diff') return '<div class="diff" style="max-width:820px"><div class="dh"><b>' + (e.undone ? 'Changes undone' : 'Changed 2 files') + '</b><span class="muted" style="flex:1;min-width:0">' + esc(e.files) + '</span><button class="pill sm" data-act="nav" data-v="code">Open in Code</button><button class="pill sm" data-act="undo" data-id="' + e.id + '">' + (e.undone ? 'Redo' : 'Undo these changes') + '</button></div>' + (e.undone ? '' : '<div class="dl mono">' + e.lines.map(([s, n, t]) => '<div class="' + (s === '-' ? 'del' : s === '+' ? 'add' : 'muted') + '">' + n + ' ' + (s === ' ' ? ' ' : s) + ' ' + esc(t) + '</div>').join('') + '</div>') + '</div>';
  if (e.t === 'file') { const p = PAGES[e.p]; const showing = S.panel.page === e.p && S.panel.tab === 'page' && S.panel.mode !== 'hidden' && (S.panel.phone || matchMedia('(min-width: 901px)').matches); return '<button class="filecard" data-act="openpage" data-p="' + e.p + '"><span class="ficon">HTML</span><span style="flex:1;min-width:0"><b>' + p.name + '</b><br><span class="muted" style="font-size:12px">Opens on the right · ' + p.kb + ' kB</span></span><span class="pill sm">' + (showing ? 'Showing' : 'Open') + '</span></button>'; }
  if (e.t === 'approval') return approvalHtml(S.approvals.find(x => x.id === e.id));
  if (e.t === 'sched') return '<div class="appr done"><div style="font-size:13px"><b>Scheduled</b> · ' + esc(e.when) + ' <span class="okchip">on</span></div><div class="cmd mono">' + esc(e.what) + '</div><div class="crow"><button class="pill sm" data-act="nav" data-v="workflows">See in Workflows → Scheduled</button></div></div>';
  return '';
}
function panelTabs() {
  const ev = S.events[S.chat] || [];
  const n = {activity: ev.reduce((c, e) => c + (e.t === 'steps' ? e.rows.length : 0), 0), sources: 4};
  const tabs = [['results', 'Results'], ['activity', 'Activity'], ['sources', 'Sources']].concat(S.panel.page ? [['page', 'Page']] : []);
  const full = S.panel.mode === 'full';
  return '<div class="ptabs">' + tabs.map(([id, lb]) => '<button class="ptab' + (S.panel.tab === id ? ' on' : '') + '" data-act="ptab" data-t="' + id + '">' + lb + (n[id] ? ' <span class="mono" style="font-size:11px;opacity:.7">' + n[id] + '</span>' : '') + '</button>').join('') + '<span class="spacer"></span>' +
    '<button class="iconbtn hide-phone" title="' + (full ? 'Back to the chat' : 'Make the panel full screen') + '" aria-label="' + (full ? 'Back to the chat' : 'Make the panel full screen') + '" data-act="pmode" data-m="' + (full ? 'open' : 'full') + '">' + (full ? '⤡' : '⤢') + '</button>' +
    (full ? '' : '<button class="iconbtn hide-phone" title="Hide the panel" aria-label="Hide the panel" data-act="pmode" data-m="hidden">⇥</button>') + '<button class="pill sm show-phone" data-act="phonepanel">Close</button></div>';
}
function panelBody() {
  const P = S.panel;
  if (P.tab === 'page' && P.page) {
    const p = PAGES[P.page];
    return '<div class="pagebar"><span class="mono" style="font-weight:500">' + p.name + '</span><span class="okchip">Sandboxed · no network</span><span class="spacer"></span>' + seg('pagemode', P.pageMode, [['preview', 'Preview'], ['source', 'Source']]) + '<button class="pill sm" data-act="savepage">Save to Knowledge</button><button class="pill sm" data-act="saveapp" data-p="' + P.page + '">Save as app</button></div><div class="pagehost" id="pagescroll" data-scroll="1">' + (P.pageMode === 'preview' ? '<div id="pagehost" style="height:100%"></div>' : '<pre class="src mono">' + esc(p.html.replace(/></g, '>\n<')) + '</pre>') + '</div><div class="pfoot mono"><span>made by ' + p.by + '</span><span class="spacer"></span><span>scripts on · network off</span><span>' + p.kb + ' kB</span></div>';
  }
  let body = '';
  const ev = S.events[S.chat] || [];
  if (P.tab === 'results') {
    const pg = ev.filter(e => e.t === 'file').map(e => e.p);
    body = (pg.length ? pg.map(k => '<div class="paper"><div class="row"><b style="font-size:15px">' + PAGES[k].name + '</b><span class="spacer"></span><button class="pill sm lightpill" data-act="openpage" data-p="' + k + '">Open</button></div><div style="font-size:12px;color:#6b7079">page · by ' + PAGES[k].by + '</div></div>').join('') : '<div class="card muted">Pages, files and boards this chat makes show here.</div>') +
      '<div class="card"><h3>Agents in this chat</h3><div class="tblwrap"><table class="tbl"><tr><th>Agent</th><th>Status</th><th>Tasks</th><th>Tokens</th></tr>' + Object.keys(AG).map(k => { const g = A(k); return '<tr><td style="color:' + g.txt + '">' + g.name + '</td><td class="muted">' + g.status + '</td><td>' + g.tasks + '</td><td>' + ktok(g.tok) + '</td></tr>'; }).join('') + '</table></div></div>' +
      '<div class="card row"><div class="thumbdesk"></div><div style="min-width:0;flex:1"><b>builder\'s screen</b><div class="muted" style="font-size:12px">Terminal open. Watch it live or take over.</div></div><button class="pill sm" data-act="watch" data-a="builder">Watch</button></div>';
  } else if (P.tab === 'activity') {
    const rows = []; ev.forEach(e => { if (e.t === 'steps') e.rows.forEach(r => rows.push([e.a, r])); });
    body = '<div class="card"><h3>Every step in this chat</h3>' + (rows.length ? rows.map(([a, r]) => '<div class="row lrow">' + av(a, 10) + '<span class="mono">' + esc(r.v) + '</span><span class="muted ell" style="flex:1">' + esc(r.g) + '</span><span class="mono muted">' + esc(r.ms) + '</span></div>').join('') : '<div class="muted">No steps yet.</div>') + '</div>';
  } else {
    body = '<div class="card"><h3>Sources</h3>' + ['docs/CHANGELOG.md', 'docs/upgrade-2.3.md', 'Knowledge · How we write release notes', 'Knowledge · Upgrade guide 2.3'].map(s => '<div class="lrow">' + esc(s) + '</div>').join('') + '</div>';
  }
  return '<div class="pbody" id="pbody" data-scroll="1">' + body + '</div>';
}
function panelHtml() {
  const P = S.panel;
  if (P.mode === 'hidden' && !P.phone) return '';
  const style = P.mode === 'full' ? '' : ' style="width:' + P.w + 'px"';
  return (P.mode === 'full' ? '' : '<div class="resizer hide-phone" title="Drag to resize. Double-click to reset." role="separator" aria-orientation="vertical"></div>') + '<aside class="panel' + (P.mode === 'full' ? ' full' : '') + (P.phone ? ' open' : '') + '"' + style + '>' + panelTabs() + panelBody() + '</aside>';
}
function chatList() {
  const item = c => '<button class="job' + (c.id === S.chat ? ' on' : '') + '" data-act="chat" data-id="' + c.id + '">' + (c.kind === 'dm' ? av(c.agent, 18) : '<span class="dot" style="background:' + (c.status === 'needs' ? 'var(--you)' : c.status === 'working' ? 'var(--build)' : c.status === 'done' ? '#4b5260' : '#7c6cf2') + '"></span>') + '<span class="t">' + esc(c.title) + '</span>' + (c.status === 'needs' ? '<span class="ambchip" style="font-size:10px">you</span>' : '') + '</button>';
  return '<div class="jobs"><div class="row"><h2 style="flex:1">Rooms</h2><button class="iconbtn" title="New room" aria-label="New room" data-act="newroom">+</button></div>' + S.chats.filter(c => c.kind === 'room').map(item).join('') +
    '<div class="row" style="margin-top:12px"><h2 style="flex:1">Direct</h2></div>' + S.chats.filter(c => c.kind === 'dm').map(item).join('') + '<div class="muted" style="font-size:12px;margin:12px 6px">A room is the whole team on one job. A direct chat is you and one agent.</div></div>';
}
V.chats = () => {
  const c = curChat(), busy = Object.values(S.agents).some(a => a.status === 'working'), P = S.panel;
  if (P.mode === 'full' && matchMedia('(min-width: 901px)').matches) return panelHtml();
  const members = c.kind === 'dm' ? [c.agent] : c.members;
  const head = '<div class="rhead"><div style="min-width:0;flex:1"><div class="muted" style="font-size:12px">' + (c.kind === 'dm' ? 'Direct chat' : 'Room · ' + members.length + ' agents') + '</div><h1>' + esc(c.title) + '</h1></div><select class="jobsel" data-act="chatsel" aria-label="Chat">' + S.chats.map(j => '<option value="' + j.id + '"' + (j.id === S.chat ? ' selected' : '') + '>' + (j.kind === 'dm' ? '@ ' : '# ') + esc(j.title) + '</option>').join('') + '</select><div class="chips">' + members.map(k => { const g = A(k), st = g.status; return '<button class="agentchip" data-act="agent" data-a="' + k + '" style="' + (st === 'working' ? 'border-color:' + g.col : '') + '">' + av(k, 18) + g.name + ' <span style="color:' + (st === 'working' ? g.col : 'var(--mut)') + '">' + st + '</span></button>'; }).join('') + '</div>' + (P.mode === 'hidden' ? '<button class="pill sm hide-phone" data-act="pmode" data-m="open">Show panel</button>' : '') + '<button class="pill sm show-phone" data-act="phonepanel">Results</button></div>';
  const stream = '<div class="stream" id="stream" data-scroll="bottom">' + ((S.events[c.id] || []).map(eventHtml).join('') || '<div class="muted">No messages yet. Say what you need.</div>') + '</div>';
  const toOpts = c.kind === 'dm' ? '<option>' + c.agent + '</option>' : '<option value="team"' + (S.to === 'team' ? ' selected' : '') + '>team (lead decides)</option>' + c.members.map(a => '<option' + (S.to === a ? ' selected' : '') + '>' + a + '</option>').join('');
  const who = c.kind === 'dm' ? c.agent : (S.to === 'team' ? 'lead' : S.to);
  const comp = '<div class="composer"><div class="cbox"><div class="crow"><select data-act="to" aria-label="Send to" class="tiny">' + toOpts + '</select><span class="muted ell" style="font-size:12px;flex:1">' + (busy ? 'The team is working. You can still write.' : 'Try: "make a dashboard of this week\'s costs as a page", "draw a board of the release plan" or "every Monday, summarise new issues"') + '</span></div><textarea id="draft" placeholder="Message ' + (c.kind === 'dm' ? c.agent : 'the room') + ', or type / for tools" rows="2">' + esc(S.draft) + '</textarea><div class="crow">' + Object.keys(S.tools).map(t => '<button class="pill sm' + (S.tools[t] ? ' on' : '') + '" data-act="tool" data-t="' + t + '">' + (S.tools[t] ? '✓ ' : '') + t + '</button>').join('') + '<button class="pill sm" data-act="schedmsg" title="Run this message on a schedule">⏱ Schedule</button><span class="spacer"></span><button class="send" data-act="send" aria-label="Send"' + (S.draft.trim() ? '' : ' disabled') + '>↑</button></div></div><div class="status mono"><span><span style="color:' + A(who).col + '">●</span> ' + who + ' · ' + esc(A(who).model) + '</span><span>context ' + S.ctx + '% of 200K</span><span>this job ' + money(S.cost.job) + '</span><span>today ' + money(S.cost.today) + '</span></div></div>';
  return chatList() + '<section class="room">' + head + stream + comp + '</section>' + panelHtml();
};
AFTER.push(() => { const host = byId('pagehost'); if (host && S.panel.page && !host.shadowRoot) host.attachShadow({mode: 'open'}).innerHTML = PAGES[S.panel.page].html; });
document.addEventListener('pointerdown', e => {
  if (!e.target.classList || !e.target.classList.contains('resizer')) return;
  const panel = document.querySelector('.panel'), main = document.querySelector('.main'); if (!panel || !main) return;
  e.preventDefault(); e.target.setPointerCapture(e.pointerId); e.target.classList.add('drag');
  const right = main.getBoundingClientRect().right, max = Math.max(320, main.clientWidth - 420);
  const move = ev => { S.panel.w = Math.round(Math.min(max, Math.max(300, right - ev.clientX))); panel.style.width = S.panel.w + 'px'; };
  const up = () => { e.target.removeEventListener('pointermove', move); e.target.classList.remove('drag'); save(); };
  e.target.addEventListener('pointermove', move); e.target.addEventListener('pointerup', up, {once: true});
});
document.addEventListener('dblclick', e => { if (e.target.classList && e.target.classList.contains('resizer')) { S.panel.w = 460; render(); } });
function setStatus(a, st) { S.agents[a].status = st; }
function chatStatus(id, st) { const j = S.chats.find(x => x.id === id); if (j) j.status = st; }
function run(chatId, agent, rows, after) {
  const ev = {t: 'steps', id: 's' + (S.n++), a: agent, status: 'working', secs: 0, tok: 0, rows: []};
  S.events[chatId].push(ev); setStatus(agent, 'working'); chatStatus(chatId, 'working'); render();
  rows.forEach((r, i) => setTimeout(() => {
    if (i) ev.rows[i - 1].run = false;
    ev.rows.push(Object.assign({run: true}, r)); ev.tok += 2000 + i * 1300; S.cost.job += 0.06; S.cost.today += 0.06; S.ctx = Math.min(95, S.ctx + 2); render();
    if (i === rows.length - 1) setTimeout(() => { ev.rows[i].run = false; ev.status = 'done'; setStatus(agent, 'idle'); A(agent).tasks++; A(agent).tok += ev.tok; after(); render(); }, 900);
  }, 700 + i * 1100));
}
setInterval(() => { let ch = false; Object.values(S.events || {}).forEach(l => l.forEach(e => { if (e.t === 'steps' && e.status === 'working') { e.secs++; ch = true; } })); if (ch && S.view === 'chats' && !S.modal) render(); }, 1000);
function respond(chatId, text) {
  const c = S.chats.find(x => x.id === chatId), low = text.toLowerCase();
  const target = c.kind === 'dm' ? c.agent : (S.to === 'team' ? 'lead' : S.to);
  const page = /page|dashboard|html|report/.test(low), board = /board|whiteboard|diagram|plan/.test(low) && !page, sched = /every (day|monday|week|morning|hour)|each (day|week)|daily|weekly/.test(low);
  setTimeout(() => {
    if (sched) {
      const when = /monday/.test(low) ? 'Every Monday at 09:00' : /hour/.test(low) ? 'Every hour' : /week/.test(low) ? 'Every Friday at 17:00' : 'Every day at 08:00';
      S.schedules.unshift({id: 'sc' + (S.n++), name: text.replace(/^(every|each)\s+\w+,?\s*/i, '').slice(0, 48) || 'New schedule', what: text, kind: 'Prompt', when, next: when.replace('Every ', 'Next '), to: c.title, last: '—', on: true});
      S.events[chatId].push({t: 'agent', a: target, text: 'Set up. It runs ' + when.toLowerCase() + ' and each run lands here.'}, {t: 'sched', when, what: text}); render(); return;
    }
    const worker = c.kind === 'dm' ? target : (board ? 'designer' : 'builder');
    if (c.kind !== 'dm') { S.events[chatId].push({t: 'agent', a: 'lead', text: page ? 'Builder will make it as a page; it opens on the right.' : board ? 'Designer will draw it as a board.' : 'Builder takes this; reviewer checks it after.'}); render(); }
    const rows = page ? [{v: 'Read', g: 'Usage for 15–21 Dec', ms: '0.6s', d: 'Read 21 jobs, 4 agents, 4 models.'}, {v: 'Write', g: 'cost-dashboard.html', ms: '0.1s', d: 'Wrote 14 kB of HTML and CSS.'}, {v: 'Check', g: 'Open the page and look for layout problems', ms: '1.2s', d: 'No problems at 1440 and 400 px.'}]
      : board ? [{v: 'Read', g: 'the release plan in Knowledge', ms: '0.4s', d: 'Read 1 note.'}, {v: 'Board', g: 'Add 6 cards and 5 arrows to "Release 2.4 plan"', ms: '0.9s', d: 'Added cards: Draft notes, Review, Migrate guide, Push, Announce, Watch errors.'}]
      : [{v: 'Read', g: 'the chat and the Knowledge notes it needs', ms: '0.5s', d: 'Read 3 notes.'}, {v: 'Command', g: low.includes('test') ? 'Run the tests · pnpm test' : 'Search the code · rg "' + text.split(' ')[0] + '"', ms: '3.4s', d: '$ pnpm test\n✓ 412 tests passed'}, {v: 'Edit', g: 'the file it needs', ms: '0.2s', d: 'Changed 1 file.'}];
    run(chatId, worker, rows, () => {
      if (page) { S.events[chatId].push({t: 'file', p: 'dash'}, {t: 'agent', a: worker, text: 'The dashboard is ready. Wednesday was the most expensive day.'}); S.panel.page = 'dash'; S.panel.tab = 'page'; S.panel.pageMode = 'preview'; if (S.panel.mode === 'hidden') S.panel.mode = 'open'; }
      else if (board) { S.board.items.push({id: 'b' + (S.n++), x: 620, y: 300, w: 170, h: 80, kind: 'sticky', col: '#ffd666', text: 'Watch errors for a day', by: 'designer'}); S.events[chatId].push({t: 'agent', a: 'designer', text: 'The board is ready.', link: ['boards', 'Open board']}); }
      else if (c.kind === 'dm') S.events[chatId].push({t: 'agent', a: worker, text: 'Done. The change is in the draft.'});
      else S.events[chatId].push({t: 'agent', a: 'reviewer', text: 'Checked. Looks right.', tag: 'approved first time'});
      chatStatus(chatId, 'done');
    });
  }, 600);
}
function send() { const text = S.draft.trim(); if (!text) return; S.events[S.chat].push({t: 'you', text}); S.draft = ''; render(); respond(S.chat, text); }
ACT.chat = d => { if (S.panel.mode === 'full') S.panel.mode = 'open'; S.chat = d.id; S.view = 'chats'; history.replaceState(null, '', '#chats'); S.panel.page = null; S.panel.tab = 'results'; const c = curChat(); S.to = c.kind === 'dm' ? c.agent : 'team'; render(); };
CHANGE.chatsel = el => ACT.chat({id: el.value});
CHANGE.to = el => { S.to = el.value; render(); };
ACT.step = d => { S.open[d.k] = !S.open[d.k]; render(); };
ACT.undo = d => { const ev = S.events[S.chat].find(x => x.id === d.id); ev.undone = !ev.undone; toast(ev.undone ? 'Changes undone' : 'Changes put back'); };
ACT.ans = d => {
  const x = S.approvals.find(y => y.id === d.id); x.status = d.r; toast(d.r);
  if (CONT[x.id]) { const f = CONT[x.id]; delete CONT[x.id]; f(d.r); return render(); }
  if (x.id === 'ap1' && d.r !== 'Refused') run('rel', 'builder', [{v: 'Command', g: 'git push origin release/2.4', ms: '1.8s', d: 'To github.com:team/score.git\n   9c1e2d3..4f2a91c  release/2.4 -> release/2.4'}], () => { S.events.rel.push({t: 'agent', a: 'lead', text: 'Pushed. The job is done.'}); chatStatus('rel', 'done'); });
  else { chatStatus(x.chat, 'idle'); render(); }
};
ACT.openpage = d => { S.panel.page = d.p; S.panel.tab = 'page'; S.panel.pageMode = 'preview'; S.panel.phone = !matchMedia('(min-width: 901px)').matches; if (S.panel.mode === 'hidden') S.panel.mode = 'open'; render(); };
ACT.ptab = d => { S.panel.tab = d.t; render(); };
ACT.pagemode = d => { S.panel.pageMode = d.v; render(); };
ACT.pmode = d => { S.panel.mode = d.m; render(); };
ACT.phonepanel = () => { S.panel.phone = !S.panel.phone; if (S.panel.mode === 'full') S.panel.mode = 'open'; render(); };
ACT.savepage = () => { const p = PAGES[S.panel.page]; if (!S.notes.some(n => n.t === p.name)) S.notes.unshift({id: 'n' + (S.n++), t: p.name, folder: 'Pages', by: p.by, d: 'just now', body: '# ' + p.name + '\n\nSaved from the chat. Opens as a page.'}); toast('Saved to Knowledge'); };
ACT.saveapp = d => { if (!S.apps.some(a => a.page === d.p)) S.apps.unshift({id: 'ap' + (S.n++), page: d.p, name: PAGES[d.p].name.replace('.html', '').replace(/-/g, ' '), from: curChat().title, refresh: 'Never', model: false, limit: 100000, sites: []}); toast('Saved as an app. Find it in Apps.'); };
ACT.tool = d => { S.tools[d.t] = !S.tools[d.t]; render(); };
ACT.send = () => send();
ACT.watch = d => { S.view = 'screens'; S.screen = d.a === 'builder' ? 'builder' : d.a; history.replaceState(null, '', '#screens'); render(); };
ACT.newroom = () => modal('New room', '<label class="lbl" for="nrname">Name</label><input id="nrname" placeholder="e.g. Website refresh" style="width:100%"><div class="lbl" style="margin-top:12px">Who is in it</div><div class="crow">' + Object.keys(AG).map(k => '<label class="pill sm"><input type="checkbox" class="nrm" value="' + k + '" checked> ' + k + '</label>').join('') + '</div><div class="crow" style="margin-top:14px"><button class="pill pri" data-act="makeroom">Create room</button></div>');
ACT.makeroom = () => { const n = byId('nrname').value.trim() || 'New room', m = [...document.querySelectorAll('.nrm:checked')].map(x => x.value); const id = 'r' + (S.n++); S.chats.splice(S.chats.filter(c => c.kind === 'room').length, 0, {id, kind: 'room', title: n, status: 'idle', members: m.length ? m : ['lead']}); S.events[id] = []; S.modal = null; ACT.chat({id}); };
ACT.schedmsg = () => { const t = S.draft.trim() || 'Summarise new GitHub issues and post them here'; modal('Run this on a schedule', '<div class="cmd mono" style="margin-bottom:12px">' + esc(t) + '</div><label class="lbl" for="smwhen">When</label><select id="smwhen" style="width:100%"><option>Every day at 08:00</option><option>Every Monday at 09:00</option><option>Every hour</option><option>On the 1st of each month</option><option>When a file lands in Knowledge → Inbox</option></select><div class="muted" style="font-size:12px;margin-top:8px">Each run lands in ' + esc(curChat().title) + '. Approvals wait in Needs you.</div><div class="crow" style="margin-top:14px"><button class="pill pri" data-act="makesched" data-t="' + esc(t) + '">Schedule it</button></div>'); };
ACT.makesched = d => { const when = byId('smwhen').value; S.schedules.unshift({id: 'sc' + (S.n++), name: d.t.slice(0, 48), what: d.t, kind: 'Prompt', when, next: 'Next: ' + when.replace('Every ', ''), to: curChat().title, last: '—', on: true}); S.events[S.chat].push({t: 'sched', when, what: d.t}); S.draft = ''; S.modal = null; toast('Scheduled'); };
INPUT.draft = el => { S.draft = el.value; const b = document.querySelector('.send'); if (b) b.disabled = !S.draft.trim(); };
KEYS.draft = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
