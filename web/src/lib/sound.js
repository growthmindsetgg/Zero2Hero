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
  graduated: [[784, 0], [1175, 0.14]],
  migrated: [[587, 0], [880, 0.14]],
  dex_paid: [[988, 0], [988, 0.1], [1319, 0.2]],
  big_buy: [[1047, 0], [1047, 0.13], [1047, 0.26], [1568, 0.42]],
};

export function chime(kind) {
  if (!enabled || !ctx) return;
  const p = PATTERNS[kind] || PATTERNS.hit;
  for (const [f, t] of p) tone(f, t, 0.3, 'triangle', 0.12);
}

// ---------- S tier: loud siren, then a hype track ----------
// Everything is synthesised with WebAudio (no audio files, nothing to license or download).
// One S-tier show plays at a time; stopShow() fades it out (e.g. when the celebration is closed).
let show = null;

function master(c, volume) {
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.knee.value = 6;
  comp.ratio.value = 8;
  comp.attack.value = 0.003;
  comp.release.value = 0.2;
  const g = c.createGain();
  g.gain.value = volume;
  g.connect(comp).connect(c.destination);
  return g;
}

function osc(c, out, type, t0, t1, freqAt, gain) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  freqAt(o.frequency, t0, t1);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.02);
  g.gain.setValueAtTime(gain, t1 - 0.05);
  g.gain.linearRampToValueAtTime(0, t1);
  o.connect(g).connect(out);
  o.start(t0);
  o.stop(t1 + 0.05);
}

/** Wailing two-voice siren, `dur` seconds, starting at t0. */
function siren(c, out, t0, dur = 3.2) {
  const cycle = 0.8;
  const wail = (lo, hi) => (f, a, b) => {
    f.setValueAtTime(lo, a);
    for (let t = a; t < b; t += cycle) {
      f.linearRampToValueAtTime(hi, Math.min(b, t + cycle / 2));
      f.linearRampToValueAtTime(lo, Math.min(b, t + cycle));
    }
  };
  osc(c, out, 'sawtooth', t0, t0 + dur, wail(620, 1480), 0.32);
  osc(c, out, 'square', t0, t0 + dur, wail(625, 1490), 0.16);
  osc(c, out, 'sine', t0, t0 + dur, wail(310, 740), 0.3); // body
}

function noiseBuffer(c) {
  const b = c.createBuffer(1, c.sampleRate * 0.3, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

function kick(c, out, t) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.frequency.setValueAtTime(150, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
  g.gain.setValueAtTime(0.9, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.4);
}

function clap(c, out, t, buf) {
  const s = c.createBufferSource();
  s.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = 1800;
  const g = c.createGain();
  g.gain.setValueAtTime(0.5, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  s.connect(f).connect(g).connect(out);
  s.start(t);
  s.stop(t + 0.25);
}

function hat(c, out, t, buf) {
  const s = c.createBufferSource();
  s.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 7000;
  const g = c.createGain();
  g.gain.setValueAtTime(0.18, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  s.connect(f).connect(g).connect(out);
  s.start(t);
  s.stop(t + 0.08);
}

function note(c, out, type, freq, t, dur, gain, cutoff) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  let node = o;
  if (cutoff) {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(cutoff * 3, t);
    f.frequency.exponentialRampToValueAtTime(cutoff, t + dur);
    node = o.connect(f);
  }
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  node.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
}

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** Four bars of 140 bpm festival-style hype: drums, bass, chord stabs and a rising arpeggio. */
function hype(c, out, t0) {
  const beat = 60 / 140;
  const step = beat / 4;
  const buf = noiseBuffer(c);
  const chords = [ // root midi notes: C, G, A minor, F, then the last bar climbs
    [48, [60, 64, 67]],
    [43, [59, 62, 67]],
    [45, [60, 64, 69]],
    [41, [60, 65, 69]],
  ];
  const bars = 4;
  for (let bar = 0; bar < bars; bar++) {
    const [root, triad] = chords[bar % chords.length];
    for (let s = 0; s < 16; s++) {
      const t = t0 + (bar * 16 + s) * step;
      if (s % 4 === 0) kick(c, out, t);
      if (s === 4 || s === 12) clap(c, out, t, buf);
      if (s % 2 === 1) hat(c, out, t, buf);
      if (s % 2 === 0) note(c, out, 'sawtooth', hz(root + (s % 4 === 2 ? 12 : 0)), t, step * 1.8, 0.22, 400);
      if (s === 0 || s === 6 || s === 10) for (const n of triad) note(c, out, 'sawtooth', hz(n + 12), t, step * 2.5, 0.07, 2400);
      const arp = triad[s % 3] + 24 + (bar === bars - 1 ? Math.floor(s / 4) * 2 : 0);
      note(c, out, 'square', hz(arp), t, step * 0.9, 0.06, 3200);
    }
  }
  // closing hit
  const end = t0 + bars * 16 * step;
  kick(c, out, end);
  for (const n of [60, 64, 67, 72]) note(c, out, 'sawtooth', hz(n + 12), end, 1.4, 0.09, 1800);
  return end + 1.4 - t0;
}

/** Plays the S-tier show: siren, then hype music. Returns its length in seconds (0 if muted/locked). */
export function playSTier({ volume = 0.9 } = {}) {
  if (!enabled || !ctx) return 0;
  const c = ac();
  stopShow(0.05);
  const out = master(c, volume);
  const t0 = c.currentTime + 0.05;
  const sirenDur = 3.2;
  siren(c, out, t0, sirenDur);
  const len = hype(c, out, t0 + sirenDur - 0.4) + sirenDur - 0.4;
  show = { out, until: t0 + len };
  return len;
}

/** Fades out the S-tier show if one is playing. */
export function stopShow(fade = 0.4) {
  if (!show || !ctx) return;
  const { out } = show;
  const t = ctx.currentTime;
  out.gain.cancelScheduledValues(t);
  out.gain.setValueAtTime(out.gain.value, t);
  out.gain.linearRampToValueAtTime(0, t + fade);
  setTimeout(() => out.disconnect(), (fade + 0.1) * 1000);
  show = null;
}
