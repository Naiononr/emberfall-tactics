// Synthesised WebAudio sound effects — no audio files, no network.
// Every sound is a few oscillators / filtered noise bursts shaped by envelopes.

let ctx = null;
let muted = false;

export function setMuted(value) { muted = value; }
export function isMuted() { return muted; }

function ensure() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return ctx; }
  try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { ctx = null; }
  return ctx;
}

function tone(freq, dur, type = 'sine', gain = 0.12, slideTo = null, delay = 0) {
  if (muted || !ensure()) return;
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t); osc.stop(t + dur + 0.02);
}

function noise(dur, gain = 0.1, freq = 1200, delay = 0) {
  if (muted || !ensure()) return;
  const t = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buffer;
  const filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = freq; filter.Q.value = 0.8;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter).connect(g).connect(ctx.destination);
  src.start(t);
}

export const sfx = {
  select() { tone(660, 0.07, 'triangle', 0.06); },
  move() { noise(0.12, 0.05, 500); tone(220, 0.1, 'sine', 0.04, 180); },
  sword() { noise(0.16, 0.14, 2600); tone(1400, 0.14, 'sawtooth', 0.03, 300); },
  bow() { noise(0.1, 0.1, 1800); tone(900, 0.12, 'triangle', 0.05, 1400); },
  magic() { tone(520, 0.3, 'sine', 0.1, 1560); tone(1040, 0.3, 'triangle', 0.05, 2080, 0.05); },
  explosion() { noise(0.45, 0.22, 220); tone(90, 0.45, 'sine', 0.18, 40); },
  heal() { [523, 659, 784].forEach((f, i) => tone(f, 0.25, 'sine', 0.07, null, i * 0.09)); },
  hit() { noise(0.1, 0.13, 700); tone(160, 0.12, 'square', 0.05, 90); },
  crit() { noise(0.2, 0.18, 3200); tone(1800, 0.2, 'sawtooth', 0.06, 500); tone(120, 0.25, 'sine', 0.16, 50, 0.02); },
  miss() { noise(0.14, 0.06, 2400); },
  death() { tone(330, 0.5, 'triangle', 0.1, 82); noise(0.3, 0.08, 400, 0.05); },
  stun() { tone(1180, 0.18, 'square', 0.05, 590); tone(1180, 0.18, 'square', 0.05, 590, 0.16); },
  turn() { tone(392, 0.16, 'triangle', 0.08); tone(587, 0.22, 'triangle', 0.08, null, 0.12); },
  enemyTurn() { tone(311, 0.18, 'triangle', 0.08); tone(233, 0.26, 'triangle', 0.08, null, 0.13); },
  victory() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.4, 'triangle', 0.1, null, i * 0.14)); },
  defeat() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.45, 'triangle', 0.1, null, i * 0.18)); },
  error() { tone(180, 0.12, 'square', 0.05); },
  boon() { [659, 880, 1319].forEach((f, i) => tone(f, 0.3, 'sine', 0.08, null, i * 0.1)); },
};
