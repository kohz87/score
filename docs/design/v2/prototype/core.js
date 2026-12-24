'use strict';
// Score prototype core: state, helpers, registries, rail, render loop, event wiring.
// Every view module registers V[name] (render) and ACT[name] (click actions). Sample data only.
const CONT = {}; // approval id -> what happens after the answer
const V = {}, ACT = {}, CHANGE = {}, INPUT = {}, SEEDS = [], AFTER = [];
let S = {};
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const money = v => '$' + v.toFixed(2);
const ktok = n => n >= 1000 ? Math.round(n / 1000) + 'K' : String(n);
const secs = s => s >= 60 ? Math.floor(s / 60) + 'm ' + (s % 60) + 's' : s + 's';
const byId = id => document.getElementById(id);
const AG = {
  lead: {name: 'lead', col: '#7c6cf2', txt: '#a99df7', role: 'Leads the team, splits work', engine: 'Score runtime · API key', model: 'claude-opus-5-5', fallback: ['gpt-5.5 (OpenAI API)'], status: 'idle', tasks: 2, failed: 0, tok: 6000, soul: 'I am lead. I split work, decide when it is done, and ask you when it matters.'},
  builder: {name: 'builder', col: '#2fbf8f', txt: '#2fbf8f', role: 'Builds features', engine: 'Score runtime · API key', model: 'claude-sonnet-5-5', fallback: [], status: 'idle', tasks: 3, failed: 0, tok: 18000, soul: 'I am builder. I write code and docs, run the tests, and show every change.'},
  reviewer: {name: 'reviewer', col: '#e0a526', txt: '#e0a526', role: 'Checks work before it ships', engine: 'Codex · ChatGPT sign-in', model: 'gpt-5.5-codex', fallback: [], status: 'idle', tasks: 1, failed: 0, tok: 9000, soul: 'I am reviewer. I read every change and send back what is not ready.'},
  coder: {name: 'coder', col: '#4fa3e0', txt: '#7dbdf0', role: 'Works in your repositories', engine: 'Claude Code · your Claude plan', model: 'claude-opus-5-5', fallback: [], status: 'idle', tasks: 1, failed: 0, tok: 24000, soul: 'I am coder. I change code in small steps and run the tests.'},
  designer: {name: 'designer', col: '#ec5f7e', txt: '#ec5f7e', role: 'Designs screens, boards and images', engine: 'Score runtime · API key', model: 'gemini-3-pro (Gemini API)', fallback: ['grok-5 (xAI API)'], status: 'idle', tasks: 0, failed: 0, tok: 0, soul: 'I am designer. I sketch screens and pictures and explain my choices.'},
};
const A = n => (S.agents && S.agents[n]) || AG[n];
const av = (n, size) => '<span class="av" style="background:' + A(n).col + (size ? ';width:' + size + 'px;height:' + size + 'px' : '') + '"></span>';
const NAV = [
  ['home', '⌂', 'Home', 1],
  ['chats', '◧', 'Chats', 1], ['tasks', '▦', 'Tasks', 1], ['workflows', '⟲', 'Workflows', 1], ['needs-you', '⚑', 'Needs you', 1],
  ['code', '⌥', 'Code', 2], ['knowledge', '▤', 'Knowledge', 2], ['boards', '◫', 'Boards', 2], ['apps', '◰', 'Apps', 2],
  ['screens', '▣', 'Screens', 3], ['team', '◎', 'Agents', 3], ['reports', '$', 'Reports', 3],
  ['connectors', '⧉', 'Connectors', 4], ['setup', '⚙', 'Settings', 4]];
const PHONE_NAV = ['home', 'chats', 'needs-you', 'tasks'];
function toast(t) { S.toast = t; render(); clearTimeout(toast.h); toast.h = setTimeout(() => { S.toast = null; render(); }, 1900); }
function modal(title, html, wide) { S.modal = {title, html, wide: !!wide}; render(); }
function save() { try { window.claude?.hot?.snapshot?.(() => S); } catch (e) { /* not available */ } }
function openApprovals() { return S.approvals.filter(x => x.status === 'open'); }
function go(v) { if (v !== S.view && S.panel && S.panel.mode === 'full') S.panel.mode = 'open'; S.view = v; S.more = false; S.sub = null; if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v); render(); }
function seg(act, cur, opts) { return '<div class="seg">' + opts.map(([k, l]) => '<button class="' + (cur === k ? 'on' : '') + '" data-act="' + act + '" data-v="' + k + '">' + l + '</button>').join('') + '</div>'; }
function rail() {
  const n = openApprovals().length; let last = 0, out = '<nav class="rail"><div class="brand">score</div>';
  NAV.forEach(([id, ic, lb, g]) => {
    if (g !== last && last) out += g === 4 ? '<div class="spacer"></div>' : '<div class="rdiv"></div>';
    last = g;
    out += '<button class="nav' + (S.view === id ? ' on' : '') + (PHONE_NAV.includes(id) ? '' : ' hide-sm') + '" data-act="nav" data-v="' + id + '"><span class="ic">' + ic + '</span>' + lb + (id === 'needs-you' && n ? '<span class="badge">' + n + '</span>' : '') + '</button>';
  });
  return out + '<button class="nav show-sm" data-act="more"><span class="ic">⋯</span>More</button></nav>';
}
function moreSheet() {
  if (!S.more) return '';
  return '<div class="modal" data-act="more"><div class="mbox" data-stop="1" style="width:min(420px,100%)"><div class="mhead"><b>Go to</b><span class="spacer"></span><button class="pill sm" data-act="more">Close</button></div><div class="moregrid">' + NAV.map(([id, ic, lb]) => '<button class="nav' + (S.view === id ? ' on' : '') + '" data-act="nav" data-v="' + id + '"><span class="ic">' + ic + '</span>' + lb + '</button>').join('') + '</div></div></div>';
}
function modalHtml() {
  if (!S.modal) return '';
  return '<div class="modal" data-act="closemodal"><div class="mbox" data-stop="1"' + (S.modal.wide ? ' style="width:min(1100px,100%)"' : '') + '><div class="mhead"><b>' + esc(S.modal.title) + '</b><span class="spacer"></span><button class="pill sm" data-act="closemodal">Close</button></div><div class="mbody">' + S.modal.html + '</div></div></div>';
}
function render() {
  const keep = {};
  document.querySelectorAll('[data-scroll]').forEach(el => { keep[el.id] = [el.scrollTop, el.scrollHeight - el.scrollTop - el.clientHeight < 80]; });
  const ae = document.activeElement, focusId = ae && ae.id, sel = ae && ae.selectionStart, sel2 = ae && ae.selectionEnd;
  const view = V[S.view] || V.chats;
  byId('app').innerHTML = '<div class="app">' + rail() + '<main class="main">' + view() + '</main></div>' + modalHtml() + moreSheet() + (S.toast ? '<div class="toast">' + esc(S.toast) + '</div>' : '');
  document.querySelectorAll('[data-scroll]').forEach(el => { const k = keep[el.id]; if (!k) { if (el.dataset.scroll === 'bottom') el.scrollTop = el.scrollHeight; return; } el.scrollTop = (el.dataset.scroll === 'bottom' && k[1]) ? el.scrollHeight : k[0]; });
  if (focusId) { const el = byId(focusId); if (el) { el.focus({preventScroll: true}); try { if (sel != null) el.setSelectionRange(sel, sel2); } catch (e) { /* not text */ } } }
  AFTER.forEach(f => f());
  save();
}
ACT.nav = d => go(d.v);
ACT.more = (d, e) => { if (e.target.closest('[data-stop]') && !e.target.closest('button[data-act="more"]')) return; S.more = !S.more; render(); };
ACT.closemodal = (d, e) => { if (e.target.closest('[data-stop]') && !e.target.closest('button[data-act="closemodal"]')) return; S.modal = null; render(); };
ACT.copy = d => { const t = byId(d.src); const v = t ? (t.value != null ? t.value : t.textContent) : ''; if (navigator.clipboard) navigator.clipboard.writeText(v).then(() => toast('Copied'), () => toast('Copy is not allowed here')); else toast('Copy is not allowed here'); };
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  if (b.dataset.stop && !b.matches('button')) return;
  const f = ACT[b.dataset.act]; if (f) f(b.dataset, e, b);
});
document.addEventListener('input', e => { const f = INPUT[e.target.id] || INPUT[e.target.dataset.in]; if (f) f(e.target, e); });
document.addEventListener('change', e => { const f = CHANGE[e.target.dataset.act]; if (f) f(e.target, e); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (S.modal) { S.modal = null; render(); } else if (S.more) { S.more = false; render(); } else if (S.screen) { S.screen = null; render(); } }
  (KEYS[e.target.id] || (() => {}))(e);
});
const KEYS = {};
