import * as sound from './sound.js';

const {invoke} = window.__TAURI__.core;

// What the user can change. Saved on this Mac and applied as soon as it changes.
// Red is not offered as a background: it has to keep meaning that a test failed.
const DEFAULTS = {color: 'teal', globe: true, gauges: true, sound: false, clicks: false, voice: '', text: 14};
const SIZES = [11, 24], SWITCHES = ['globe', 'gauges', 'sound', 'clicks'];
const $ = s => document.querySelector(s), box = $('#settings'), form = box.querySelector('form');

let saved = {}; try { saved = JSON.parse(localStorage.settings) || {}; } catch { /* none yet, or unreadable */ }
export const settings = {...DEFAULTS, ...saved};

export function open() {
  form.elements.color.value = settings.color; for (const k of SWITCHES) form.elements[k].checked = settings[k];
  $('#size').textContent = settings.text; voices();
  box.showModal(); form.querySelector('[name=color]:checked').focus();
}
// Listed afresh each time, so a voice downloaded a moment ago is there.
async function voices() {
  const pick = form.elements.voice; pick.disabled = !settings.sound;
  const show = names => {
    pick.replaceChildren(pick.options[0], ...names.map(n => new Option(n, n)));
    // macOS renames a voice when it fetches a fuller version: "Daniel" becomes "Daniel (English (UK))".
    const stem = n => n.split(' (')[0];
    pick.value = names.includes(settings.voice) ? settings.voice : names.find(n => settings.voice && stem(n) === stem(settings.voice)) || '';
  };
  show(settings.voice ? [settings.voice] : []);
  show(await invoke('voices'));
}
export function start(changed) {
  const apply = () => {
    document.body.dataset.color = settings.color;
    $('#globe').hidden = !settings.globe; $('#sys').hidden = !settings.gauges;
    $('#gauges').hidden = !settings.globe && !settings.gauges;
    document.body.style.setProperty('--text', settings.text + 'px');
    changed();
  };
  const save = () => { localStorage.settings = JSON.stringify(settings); apply(); };
  form.onchange = e => {
    settings.color = form.elements.color.value; for (const k of SWITCHES) settings[k] = form.elements[k].checked;
    // Only when it was the voice that changed: the list may still be loading, and would read as the default.
    if (e.target.name === 'voice') settings.voice = e.target.value;
    form.elements.voice.disabled = !settings.sound;
    save(); sound.sample(e.target.name);
  };
  const resize = by => () => { settings.text = Math.min(SIZES[1], Math.max(SIZES[0], settings.text + by)); $('#size').textContent = settings.text; save(); };
  $('#smaller').onclick = resize(-1); $('#bigger').onclick = resize(1);
  $('#reset').onclick = () => { Object.assign(settings, DEFAULTS); save(); box.close(); open(); };
  apply();
}
