// Off until the user turns it on in Settings.
import {settings} from './settings.js';

let ctx;
// The system only lets a page make sound after a click or a key press.
const wake = () => { if (settings.sound || settings.clicks) { ctx ??= new AudioContext(); ctx.resume(); } };
addEventListener('pointerdown', wake); addEventListener('keydown', wake);

// Lets the user hear a switch they have just turned on.
export function sample(name) {
  wake();
  if (name === 'sound') { beep(660, .2); say(settings.sound ? 'Sound on.' : '', true); }
  if (name === 'voice') say('Commander, your input is required.', true);
  if (name === 'clicks') for (let i = 0; i < 3; i++) click(i * .12);
}
export const click = (delay = 0) => settings.clicks && tone(1400 + Math.random() * 300, .03, 'square', .05, delay);
export const beep = (...a) => settings.sound && tone(...a);
function tone(freq, secs, type = 'sine', volume = .25, delay = 0) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + delay;
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(.0001, t + secs);
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + secs);
}
// `now` cuts off whatever is being said. Empty text just stops it.
function say(text, now = false) {
  if (settings.sound || now) window.__TAURI__.core.invoke('speak', {text, voice: settings.voice, now});
}
export function cue(kind, name) {
  name = name.replace(/[-_]/g, ' ');
  if (kind === 'ask') { beep(520, .15); say('Commander, your input is required.'); }
  if (kind === 'dock') { beep(990, .25); say(name + ' has finished.'); }
  if (kind === 'clear') beep(880, .2);
  if (kind === 'fail') {
    for (let i = 0; i < 3; i++) { beep(330, .35, 'sawtooth', .2, i * .7); beep(247, .35, 'sawtooth', .2, i * .7 + .35); }
    say('Red alert. ' + name + '. A test failed.');
  }
}
