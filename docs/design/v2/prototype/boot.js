'use strict';
// Boot: build the sample state, restore what the viewer had before a reload, route on the hash.
function seed() { const s = {view: 'chats', agents: JSON.parse(JSON.stringify(AG)), toast: null, modal: null, more: false}; SEEDS.forEach(f => f(s)); return s; }
function fromHash() { const h = location.hash.slice(1); if (NAV.some(n => n[0] === h) && h !== S.view) { if (S.panel && S.panel.mode === 'full') S.panel.mode = 'open'; S.view = h; } render(); }
addEventListener('hashchange', fromHash);
function start(data) {
  S = seed();
  if (data && data.chats && data.events && data.panel && data.wf) {
    Object.assign(S, data); S.modal = null; S.toast = null; S.more = false; S.kAgent = null;
    Object.values(S.events).forEach(l => l.forEach(ev => { if (ev.t === 'steps' && ev.status === 'working') { ev.status = 'done'; ev.rows.forEach(r => { r.run = false; }); } }));
    Object.values(S.agents).forEach(a => { if (a.status === 'working') a.status = 'idle'; });
    S.wf.forEach(w => w.steps.forEach(x => { delete x.runState; }));
  }
  fromHash();
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
