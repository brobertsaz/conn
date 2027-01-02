import {Terminal} from './vendor/xterm.mjs';
import {FitAddon} from './vendor/addon-fit.mjs';
import {newAgent, applyAll, answered, status} from './agents.js';
import {colours, countries, network, start} from './draw.js';
import * as sound from './sound.js';
import * as options from './settings.js';

const {core: {invoke, Channel}, event: {listen}, dialog, window: win, webviewWindow} = window.__TAURI__;
const $ = s => document.querySelector(s);
const make = (tag, cls = '', text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };
const MAX_SHIPS = 12;
const ANSI = {cursor: '#ffffff', red: '#ff7a63', green: '#8fdc9a', yellow: '#fff05a', blue: '#8fbcff', magenta: '#e0a8f0', cyan: '#7fe0d8', white: '#e6f7f5', brightBlack: '#6fa0a4', brightRed: '#ff9f8d', brightGreen: '#b4ecb8', brightYellow: '#fff79a', brightBlue: '#b8d4ff', brightMagenta: '#f0c4fa', brightCyan: '#aef0ea', brightWhite: '#ffffff'};

const theme = () => { const s = getComputedStyle($('#term')), v = k => s.getPropertyValue('--' + k).trim(); return {...ANSI, background: v('well'), cursorAccent: v('well'), foreground: v('ink'), selectionBackground: v('line'), black: v('bar')}; };

// A tab is a terminal, a terminal running an agent, or a read-only log of an agent started elsewhere.
const tabs = [], ships = [];
let active = null, nextId = 1, silenced = null, fixed = null;

// ---- Tabs and terminals
function addTab(name, agent, log) {
  const t = {id: agent?.id ?? nextId++, name, agent, pane: make('div', log ? 'pane log' : 'pane'), button: make('button')};
  t.pane.hidden = true; t.button.setAttribute('role', 'tab'); t.button.onclick = () => select(t);
  // A session started elsewhere can't be typed in, so it stays off the tab bar until its ship is clicked.
  if (log) { t.button.hidden = true; t.pane.tabIndex = 0; t.pane.setAttribute('role', 'log'); }
  $('#panes').append(t.pane); $('#tabs').append(t.button); tabs.push(t);
  return t;
}
async function openTerminal(t, command, args = {}) {
  const term = t.term = new Terminal({fontFamily: 'Mono, monospace', fontSize: options.settings.text, lineHeight: 1.2, theme: theme(), scrollback: 5000, macOptionIsMeta: true});
  t.fit = new FitAddon(); term.loadAddon(t.fit); term.open(t.pane); select(t);
  term.onData(data => invoke('pty_write', {id: t.id, data}));
  term.onKey(() => sound.click());
  term.onResize(({cols, rows}) => invoke('pty_resize', {id: t.id, cols, rows}));
  const out = new Channel(); out.onmessage = bytes => term.write(new Uint8Array(bytes));
  await invoke(command, {id: t.id, cols: term.cols, rows: term.rows, out, ...args});
}
function select(t) {
  active = t; t.button.hidden = false;
  for (const o of tabs) o.pane.hidden = o !== t;
  render(); t.button.scrollIntoView({block: 'nearest', inline: 'nearest'});
  if (t.term) { t.fit.fit(); t.term.focus(); } else if (t.pane.scrollHeight) t.pane.scrollTop = t.pane.scrollHeight;
}
async function shell() {
  const t = addTab('shell');
  try { await openTerminal(t, 'open_shell'); } catch (e) { t.term.write(String(e)); }
}
const busy = t => t?.agent && t.term && !['idle', 'ended'].includes(t.agent.state);
async function close(t) {
  if (!t) return;
  if (!t.term) { t.button.hidden = true; return leaveTab(t); } // its ship stays on the radar
  if (busy(t) && !await dialog.ask(`${t.name} is still working. Stop it?`, {title: 'Conn', kind: 'warning'})) return;
  if (!tabs.includes(t)) return;
  if (t.term) { invoke('pty_close', {id: t.id}); t.term.dispose(); }
  remove(t);
}
const open = () => tabs.filter(t => !t.button.hidden);
function leaveTab(t) {
  if (active !== t) return render();
  active = null; const next = open().at(-1); next ? select(next) : shell();
}
function remove(t) {
  t.pane.remove(); t.button.remove(); tabs.splice(tabs.indexOf(t), 1);
  if (t.agent) { t.agent.el.remove(); ships.splice(ships.indexOf(t.agent), 1); if (silenced === t.agent) silenced = null; if (fixed === t.agent) fixed = null; }
  leaveTab(t);
}

// ---- Ships
function addShip(id, name) {
  const used = new Set(ships.map(s => s.slot)); let slot = 0; while (used.has(slot)) slot++;
  // The golden angle keeps any number of ships well apart.
  const s = Object.assign(newAgent(id, name), {slot, angle: -1.1 + slot * 2.39996, r: 1.1, burn: 0, el: make('button')});
  s.el.innerHTML = '<svg viewBox="-24 -24 48 48" aria-hidden="true"><path d="M0-23C6-15 8-4 7 8L11 17 4 15 3 20H-3L-4 15-11 17-7 8C-8-4-6-15 0-23Z"/></svg><span></span>';
  s.el.onclick = () => select(tabs.find(t => t.agent === s));
  $('#ships').append(s.el); ships.push(s);
  return s;
}
// Messages are written out. What Claude did in between folds into one line that opens for the detail.
function write(pane, cls, text) {
  const chat = cls === 'me' || cls === 'say', last = pane.lastChild;
  if (chat || cls === 'bad' || cls === 'good') {
    const e = make('div', cls);
    // Just enough Markdown to read well: bold, code and links.
    for (const part of text.replace(/^#+ (.+)$/gm, '**$1**').split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\n]+\))/)) {
      if (/^\*\*.+\*\*$/.test(part)) e.append(make('b', '', part.slice(2, -2)));
      else if (/^`.+`$/.test(part)) e.append(make('code', '', part.slice(1, -1)));
      else e.append(part.replace(/^\[(.+)\]\(.+\)$/, '$1'));
    }
    return pane.append(e);
  }
  let d = last; if (d?.tagName !== 'DETAILS') { d = make('details'); d.append(make('summary')); pane.append(d); }
  d.append(make('div', cls, text)); if (d.childElementCount > 200) d.children[1].remove();
  const n = d.n = (d.n || 0) + 1;
  d.firstChild.textContent = n === 1 ? text : `${text} (and ${n - 1} earlier)`;
}
function happen(t, events, quiet) {
  const {log, cue, burn} = applyAll(t.agent, events);
  if (!t.term) for (const [cls, text] of log) {
    const end = t.pane.scrollHeight - t.pane.scrollTop - t.pane.clientHeight < 60;
    write(t.pane, cls, text); while (t.pane.childElementCount > 400) t.pane.firstChild.remove();
    if (end) t.pane.scrollTop = t.pane.scrollHeight;
  }
  if (burn) t.agent.burn = 1;
  if (cue === 'fail') silenced = fixed = null;
  // Say so when the alarm ends well, briefly, instead of just going quiet.
  if (cue === 'clear' && !quiet) { const a = fixed = t.agent; setTimeout(() => { if (fixed === a) { fixed = null; render(); } }, 8000); }
  if (cue && !quiet) sound.cue(cue, t.name);
}

// ---- Screen
function render() {
  for (const t of tabs) {
    t.button.textContent = t.button.title = t.name; t.button.setAttribute('aria-selected', t === active);
    t.button.className = t.agent?.state || '';
  }
  for (const s of ships) {
    s.el.className = `ship ${s.state}${s === active?.agent ? ' on' : ''}`;
    s.el.lastChild.replaceChildren(s.name, make('small', '', status(s))); s.el.setAttribute('aria-label', `${s.name}, ${status(s)}`);
  }
  $('#empty').hidden = ships.length > 0; $('#readonly').hidden = !active || !!active.term;
  const bad = ships.find(s => s.state === 'fail' && s !== silenced), ask = ships.find(s => s.state === 'ask');
  $('#scope').classList.toggle('alert', !!bad); colours(); network(); call(bad, ask);
}
let shown = '';
function call(bad, ask) {
  // An approval always comes first: something is waiting on it.
  const s = ask || bad || fixed, q = ask?.asks[0], key = s ? `${s.id}|${q ? q.request || 'question' : bad ? 'bad' : 'fixed'}` : '';
  if (key === shown) return;
  shown = key; $('#call').hidden = !s; if (!s) return;
  $('#call').className = q ? '' : bad ? 'bad' : 'good';
  const [p, pre] = [$('#call p'), $('#call pre')], [no, go] = document.querySelectorAll('#call button');
  const show = () => select(tabs.find(t => t.agent === s));
  const detail = q?.request ? q.input.command || q.input.file_path || q.input.url || q.input.description || '' : '';
  pre.textContent = detail + (q?.input?.cut ? '\n… cut short. Open the terminal to see it all.' : ''); pre.hidden = !detail;
  no.hidden = false;
  if (!q) {
    p.textContent = bad ? `A test failed in ${s.name}. The agent is still working.` : `${s.name} is fixed. Its tests pass now.`;
    no.textContent = 'Dismiss'; go.textContent = 'Show me';
    no.onclick = () => { if (bad) silenced = s; else fixed = null; render(); }; go.onclick = show;
  } else if (!q.request) {
    p.textContent = `${s.name} ${q.tool === 'ExitPlanMode' ? 'has a plan for you to review' : 'has a question for you'}`;
    no.hidden = true; go.textContent = 'Show me'; go.onclick = show;
  } else {
    p.textContent = `${s.name} wants to ${q.tool === 'Bash' ? 'run' : 'use ' + q.tool}`; no.textContent = 'Deny'; go.textContent = 'Approve';
    const reply = allow => async () => {
      if (await invoke('answer', {request: q.request, allow})) sound.beep(allow ? 880 : 300, .12);
      answered(s, q.request); render();
    };
    no.onclick = reply(false); go.onclick = reply(true);
  }
}

// ---- Launching
// Whole words only, up to 20 characters.
const slug = s => {
  const words = s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); let out = (words.shift() || '').slice(0, 20);
  for (const w of words) { if (out.length + w.length >= 20) break; out += '-' + w; }
  return out;
};
const box = $('#launcher'), folder = $('#folder'), task = $('#task'), asks = $('#asks');
asks.checked = localStorage.asks === 'yes';
$('#launch').onclick = () => { folder.value ||= localStorage.folder || ''; $('#problem').textContent = ''; box.showModal(); (folder.value ? task : folder).focus(); };
$('#browse').onclick = async () => { const d = await dialog.open({directory: true, defaultPath: folder.value || undefined}); if (d) folder.value = d; };
$('#cancel').onclick = () => box.close();
task.onkeydown = e => { if (e.key === 'Enter' && e.metaKey) box.querySelector('form').requestSubmit(); };
box.querySelector('form').onsubmit = async e => {
  e.preventDefault();
  const dir = folder.value.trim(), words = task.value.trim();
  if (ships.length >= MAX_SHIPS) return $('#problem').textContent = `The radar holds ${MAX_SHIPS} agents. Close one first.`;
  let name = slug(words) || slug(dir.split('/').filter(Boolean).pop() || '') || 'agent', n = 2;
  const stem = name; while (tabs.some(t => t.name === name)) name = `${stem}-${n++}`;
  const before = active, t = addTab(name, addShip(nextId++, name));
  try {
    await openTerminal(t, 'launch_agent', {folder: dir, task: words, asks: asks.checked});
    localStorage.folder = dir; localStorage.asks = asks.checked ? 'yes' : 'no'; task.value = ''; box.close(); t.term.focus();
  } catch (e) {
    t.term.dispose(); remove(t); if (before) select(before);
    $('#problem').textContent = String(e);
  }
};

// ---- Events from the app
const byId = id => tabs.find(t => t.id === id);
const size = n => n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB/s' : Math.round(n / 1e3) + ' KB/s';
const on = (name, fn) => listen(name, e => fn(e.payload));
await Promise.all([
  on('hook', e => { const t = byId(e.agent); if (t?.agent && !(e.sub && e.kind === 'Stop')) { happen(t, [e]); render(); } }),
  on('answered', e => { const t = byId(e.agent); if (t?.agent) { answered(t.agent, e.request); render(); } }),
  on('exit', e => {
    const t = byId(e.agent); if (!t) return;
    if (!t.agent) return close(t);
    happen(t, [{kind: 'exit'}]); t.term.write(`\r\n\x1b[2mSession ended. Close this tab when you're done.\x1b[0m\r\n`); render();
  }),
  on('seen', e => {
    const id = 'seen:' + e.session; let t = byId(id);
    const name = e.name || (e.folder || '').split('/').pop() || 'session';
    if (!t) {
      if (!e.events.length || ships.length >= MAX_SHIPS) return;
      t = addTab(name, addShip(id, name), true);
      t.agent.turns = 1; // it was going before we looked, so quiet means finished
    }
    t.name = t.agent.name = name;
    happen(t, e.events, e.replay);
    if (e.replay && t.agent.state === 'fail') silenced = t.agent;
    render();
  }),
  on('gone', id => { const t = byId('seen:' + id); if (t) remove(t); }),
  on('stats', e => {
    const c = $('#cores'); while (c.childElementCount < e.cores.length) c.append(make('i'));
    e.cores.forEach((v, i) => c.children[i].style.setProperty('--v', v / 100));
    $('#cpu').textContent = Math.round(e.cores.reduce((a, b) => a + b, 0) / e.cores.length) + '%';
    $('#mem').textContent = `${(e.memory[0] / 2 ** 30).toFixed(1)} of ${Math.round(e.memory[1] / 2 ** 30)} GB`;
    $('#ram').style.setProperty('--v', e.memory[0] / e.memory[1]);
    $('#rate').textContent = size(e.network); network(e.network);
  }),
  on('countries', countries),
  on('quit', leave),
]);
async function leave() {
  const n = tabs.filter(busy).length;
  if (!n || await dialog.ask(n === 1 ? 'One agent is still working. Quit and stop it?' : `${n} agents are still working. Quit and stop them?`, {title: 'Conn', kind: 'warning'})) invoke('quit');
}
win.getCurrentWindow().onCloseRequested(e => { e.preventDefault(); leave(); });

$('#plus').onclick = shell; $('#close').onclick = () => close(active);
$('#options').onclick = options.open;
options.start(() => {
  colours(); network();
  for (const t of tabs) if (t.term) { t.term.options.theme = theme(); t.term.options.fontSize = options.settings.text; }
  if (active?.term) active.fit.fit();
  // So the window's title is dark on the lighter colors.
  win.getCurrentWindow().setTheme(getComputedStyle(document.body).getPropertyValue('--theme').trim()).catch(console.error);
  // The title bar takes its color from the window and the page behind it, so this sets both.
  webviewWindow.getCurrentWebviewWindow().setBackgroundColor(getComputedStyle(document.body).backgroundColor.match(/\d+/g).slice(0, 3).map(Number)).catch(console.error);
});
new ResizeObserver(() => active?.term && active.fit.fit()).observe($('#panes'));
addEventListener('keydown', e => {
  if (!e.metaKey || e.ctrlKey || e.altKey || $('dialog[open]')) return;
  if (e.key === 'n') $('#launch').click(); else if (e.key === 't') shell(); else if (e.key === 'w') close(active); else if (e.key === ',') options.open();
  else if (/^[1-9]$/.test(e.key)) open()[e.key - 1] && select(open()[e.key - 1]); else return;
  e.preventDefault(); e.stopPropagation();
}, true);

await Promise.all(['400 14px Mono', '700 14px Mono', '600 17px Barlow'].map(f => document.fonts.load(f)));
colours(); start(ships); shell(); invoke('ready');
