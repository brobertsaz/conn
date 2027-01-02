// The three canvases: radar, globe and network graph.
import {left} from './agents.js';
import {COUNTRY, ZONE} from './places.js';

const TAU = Math.PI * 2, R = Math.random, $ = s => document.querySelector(s);
const still = matchMedia('(prefers-reduced-motion:reduce)');
let C = {}, alarm = {};
export function colours() {
  const read = el => { const s = getComputedStyle(el); return Object.fromEntries(['bg', 'disc', 'line', 'ink', 'soft', 'plume', 'ring'].map(k => [k, s.getPropertyValue('--' + k).trim()])); };
  C = read(document.body); alarm = read($('#scope')); // the radar alone turns red
}
function fit(c) {
  const d = Math.min(devicePixelRatio || 1, 2), w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
  const x = c.getContext('2d'); x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h);
  return [x, w, h];
}
const circle = (x, cx, cy, r) => { x.beginPath(); x.arc(cx, cy, r, 0, TAU); };

const sparks = [];
function radar(ships, t, dt, calm) {
  const [x, w, h] = fit($('#radar')), cx = w / 2, cy = h / 2, rad = Math.max(20, Math.min(w, h) / 2 - 4);
  const ring = (r, col, lw = 1.5) => { circle(x, cx, cy, r); x.strokeStyle = col; x.lineWidth = lw; x.stroke(); };
  x.fillStyle = alarm.disc; circle(x, cx, cy, rad); x.fill();
  const sweep = calm ? -.6 : t * .55 % TAU, edge = 1.1 / TAU;
  const g = x.createConicGradient(sweep - 1.1, cx, cy);
  for (const [at, a] of [[0, '00'], [edge, 'cc'], [edge + .0001, '00'], [1, '00']]) g.addColorStop(at, alarm.line + a);
  x.fillStyle = g; circle(x, cx, cy, rad); x.fill();
  for (let i = 1; i < 5; i++) ring(rad * i / 4.6, alarm.line);
  ring(rad, alarm.ink, 2);
  x.strokeStyle = alarm.ink; x.lineWidth = 1.5; x.beginPath();
  for (let i = 0; i < 72; i++) {
    const a = i / 72 * TAU, l = i % 6 ? 7 : 16;
    x.moveTo(cx + Math.cos(a) * (rad - l), cy + Math.sin(a) * (rad - l)); x.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
  }
  x.stroke();
  x.fillStyle = alarm.ink; circle(x, cx, cy, 7); x.fill(); ring(16, alarm.ink, 2);

  for (const s of ships) {
    const docked = s.state === 'idle' || s.state === 'ended', goal = docked ? .34 + s.slot % 2 * .16 : .45 + .38 * left(s);
    s.r += (goal - s.r) * (calm ? 1 : Math.min(1, dt * .9));
    const a = s.angle + (calm || docked ? 0 : Math.sin(t * .25 + s.slot) * .04);
    const px = cx + Math.cos(a) * s.r * rad, py = cy + Math.sin(a) * s.r * rad;
    s.el.style.transform = `translate(${px - 70}px,${py - 24}px)`;
    s.el.lastChild.style.translate = `${Math.max(0, 70 - px) + Math.min(0, w - 70 - px)}px`; // keeps the label on screen
    s.el.firstChild.style.transform = `rotate(${a - Math.PI / 2}rad)`;
    if (s.state === 'ask' || s.state === 'fail') for (let k = 0; k < 2; k++) {
      const p = calm ? .5 : (t * .5 + k / 2) % 1;
      x.globalAlpha = 1 - p; circle(x, px, py, 26 + p * 50);
      x.strokeStyle = s.state === 'ask' ? alarm.ring : alarm.ink; x.lineWidth = 3; x.stroke(); x.globalAlpha = 1;
    }
    s.burn = Math.max(0, s.burn - dt * .6);
    if (!calm && s.state === 'work') for (let i = 0; i < (s.burn > 0 ? 5 : R() < .5); i++) {
      const v = 50 + R() * 60, b = a + (R() - .5) * .5;
      sparks.push({x: px + Math.cos(a) * 20 + (R() - .5) * 5, y: py + Math.sin(a) * 20 + (R() - .5) * 5, vx: Math.cos(b) * v, vy: Math.sin(b) * v, l: 1});
    }
  }
  x.fillStyle = alarm.plume;
  for (let i = sparks.length; i--;) {
    const p = sparks[i]; p.l -= dt * 1.7;
    if (p.l <= 0) { sparks.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; x.globalAlpha = p.l; x.fillRect(p.x - 2, p.y - 2, 4 * p.l + 1, 4 * p.l + 1);
  }
  x.globalAlpha = 1;
}

// Coarse land mask: one character per 10 degrees, from 80N down to 50S.
const dots = [];
['......######.###.......#...######...', '.###########.##.#..#################', '..#..########....#.#############.##.', '.....#######......###############...', '......#####......##.###########.#...', '.......##.......#########.#####.....', '........##......#######..#..#.#.....', '..........###....######.....###.....', '..........#####....###......#.###...', '...........####....####.......###...', '...........###.....###.......#####..', '...........##.......#........#..##.#', '...........#.......................#']
  .forEach((row, j) => [...row].forEach((c, i) => { if (c === '#') for (const a of [1.7, 5, 8.3]) for (const b of [1.7, 5, 8.3]) dots.push([-180 + i * 10 + a, 80 - j * 10 - b]); }));
const HOME = ZONE[Intl.DateTimeFormat().resolvedOptions().timeZone] || COUNTRY.US;
const names = new Intl.DisplayNames('en', {type: 'region'});
let peers = [], focus = 0, turned = 0;
export function countries(list) { peers = Object.keys(list).filter(c => COUNTRY[c]).sort((a, b) => list[b] - list[a]).slice(0, 12); }
function globe(t, calm) {
  if ($('#globe').hidden) return;
  const [x, w, h] = fit($('#globe')), rad = Math.max(10, Math.min(w, h) / 2 - 4), cx = w / 2, cy = h / 2;
  const spin = HOME[0] + 20 + (calm ? 0 : Math.sin(t * .12) * 65), T = .2;
  const P = (lo, la, k = 1) => {
    const a = (lo - spin) * Math.PI / 180, b = la * Math.PI / 180, X = Math.cos(b) * Math.sin(a), Y = Math.sin(b), Z = Math.cos(b) * Math.cos(a);
    return [cx + X * rad * k, cy - (Y * Math.cos(T) - Z * Math.sin(T)) * rad * k, Y * Math.sin(T) + Z * Math.cos(T)];
  };
  x.fillStyle = C.disc; circle(x, cx, cy, rad); x.fill();
  x.fillStyle = C.soft; const q = Math.max(1.6, rad / 48);
  for (const [lo, la] of dots) { const p = P(lo, la); if (p[2] > 0) { x.globalAlpha = .3 + .7 * p[2]; x.fillRect(p[0] - q / 2, p[1] - q / 2, q, q); } }
  x.globalAlpha = 1;
  if (focus >= peers.length || t - turned > 3.5) {
    turned = t;
    for (let i = 1; i <= peers.length; i++) { const n = (focus + i) % peers.length; if (P(...COUNTRY[peers[n]])[2] > .15) { focus = n; break; } }
  }
  peers.forEach((cc, i) => {
    const to = COUNTRY[cc], east = ((to[0] - HOME[0] + 540) % 360) - 180; // the short way round
    x.strokeStyle = i === focus ? C.ink : C.plume; x.lineWidth = i === focus ? 2.5 : 1.3; x.beginPath();
    for (let k = 0, pen = false; k <= 30; k++) {
      const f = k / 30, p = P(HOME[0] + east * f, HOME[1] + (to[1] - HOME[1]) * f, 1 + Math.sin(f * Math.PI) * .16);
      if (p[2] > -.05) { pen ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); pen = true; } else pen = false;
    }
    x.stroke();
  });
  const cc = peers[focus], p = cc && P(...COUNTRY[cc]);
  if (p && p[2] > 0) {
    x.fillStyle = C.ink; circle(x, p[0], p[1], 5); x.fill();
    x.font = '600 17px Barlow,sans-serif';
    const name = names.of(cc), tw = x.measureText(name).width + 12, lx = Math.max(0, Math.min(w - tw, p[0] - tw / 2)), ly = Math.min(h - 24, p[1] + 10);
    x.fillRect(lx, ly, tw, 23); x.fillStyle = C.bg; x.fillText(name, lx + 6, ly + 17);
  }
}

const flow = Array(60).fill(0);
export function network(rate) {
  if (rate !== undefined) { flow.shift(); flow.push(rate); }
  const [x, w, h] = fit($('#net')), top = Math.max(50e3, ...flow), b = w / flow.length;
  x.fillStyle = C.disc; x.fillRect(0, 0, w, h); x.fillStyle = C.ink;
  flow.forEach((v, i) => { const y = Math.max(1, v / top * h * .95); x.fillRect(i * b, h - y, Math.max(1, b - 1.5), y); });
}

// 30 frames a second is plenty for this, and halves the work.
export function start(ships) {
  let last = 0, n = 0;
  const frame = ms => {
    requestAnimationFrame(frame);
    if (ms - last < 30) return;
    const dt = Math.min(.1, (ms - last) / 1000); last = ms;
    radar(ships, ms / 1000, dt, still.matches); if (n++ % 3 === 0) globe(ms / 1000, still.matches); // it turns slowly enough
  };
  requestAnimationFrame(frame);
}
