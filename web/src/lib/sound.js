// Tiny WebAudio chimes, no audio files. Browsers only allow sound after the first click/keypress,
// so we unlock on the first user gesture.
let ctx = null;
let enabled = true;

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

if (typeof window !== 'undefined') {
  const unlock = () => {
    ac();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

export function setSound(on) {
  enabled = on;
}

function tone(freq, start, dur, type = 'triangle', gain = 0.12) {
  const c = ac();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t0 = c.currentTime + start;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(c.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

const PATTERNS = {
  hit: [[660, 0], [880, 0.12]],
  hot: [[660, 0], [880, 0.1], [1100, 0.2]],
  disco: [[523, 0], [659, 0.08], [784, 0.16], [1047, 0.24], [784, 0.32], [1047, 0.4], [1319, 0.48]],
  graduated: [[784, 0], [1175, 0.14]],
  migrated: [[587, 0], [880, 0.14]],
  dex_paid: [[988, 0], [988, 0.1], [1319, 0.2]],
};

export function chime(kind) {
  if (!enabled || !ctx) return;
  const p = PATTERNS[kind] || PATTERNS.hit;
  for (const [f, t] of p) tone(f, t, kind === 'disco' ? 0.22 : 0.3, kind === 'disco' ? 'square' : 'triangle', kind === 'disco' ? 0.06 : 0.12);
}
