// NEON VOID sound: every effect and the music loop are synthesized with the
// WebAudio API at runtime. No audio files, no network, nothing to load.
// The context is created lazily on the first user gesture (browser policy),
// and M toggles mute. All functions are safe to call before init().

let ctx = null;
let master = null;
let muted = false;
let musicTimer = null;
let musicStep = 0;

// A driving minor-key bass line (A minor) plus a sparse arpeggio on top.
const BASS = [55, 55, 65.41, 55, 49, 49, 55, 82.41];
const ARP = [220, 261.63, 329.63, 440, 329.63, 261.63, 392, 329.63];

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  master.connect(ctx.destination);
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.5;
  return muted;
}

export function isMuted() { return muted; }

function tone({ type = 'square', from = 440, to = null, dur = 0.1, vol = 0.2, delay = 0 }) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t0);
  if (to !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t0 + dur);
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise({ dur = 0.2, vol = 0.3, delay = 0, low = 400, high = 3000 }) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(high, t0);
  filter.frequency.exponentialRampToValueAtTime(low, t0 + dur);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(gain).connect(master);
  src.start(t0);
}

export const sfx = {
  shoot() { tone({ type: 'square', from: 880 + Math.random() * 120, to: 220, dur: 0.07, vol: 0.06 }); },
  enemyShoot() { tone({ type: 'sawtooth', from: 320, to: 140, dur: 0.12, vol: 0.05 }); },
  hit() { tone({ type: 'triangle', from: 500, to: 300, dur: 0.05, vol: 0.08 }); },
  explode() { noise({ dur: 0.35, vol: 0.25 }); tone({ type: 'sine', from: 160, to: 40, dur: 0.3, vol: 0.2 }); },
  bigExplode() { noise({ dur: 0.8, vol: 0.4, low: 120 }); tone({ type: 'sine', from: 120, to: 30, dur: 0.7, vol: 0.35 }); },
  playerHit() { tone({ type: 'sawtooth', from: 300, to: 60, dur: 0.35, vol: 0.3 }); noise({ dur: 0.3, vol: 0.2 }); },
  dash() { noise({ dur: 0.15, vol: 0.12, low: 800, high: 4000 }); },
  powerup() { tone({ type: 'sine', from: 660, dur: 0.08, vol: 0.15 }); tone({ type: 'sine', from: 990, dur: 0.1, vol: 0.15, delay: 0.07 }); tone({ type: 'sine', from: 1320, dur: 0.14, vol: 0.12, delay: 0.14 }); },
  wave() { tone({ type: 'triangle', from: 440, dur: 0.12, vol: 0.18 }); tone({ type: 'triangle', from: 554, dur: 0.12, vol: 0.18, delay: 0.1 }); tone({ type: 'triangle', from: 659, dur: 0.2, vol: 0.18, delay: 0.2 }); },
  boss() { tone({ type: 'sawtooth', from: 98, to: 65, dur: 0.6, vol: 0.25 }); tone({ type: 'sawtooth', from: 147, to: 98, dur: 0.6, vol: 0.18, delay: 0.15 }); },
  gameOver() { tone({ type: 'triangle', from: 392, dur: 0.25, vol: 0.2 }); tone({ type: 'triangle', from: 311, dur: 0.25, vol: 0.2, delay: 0.22 }); tone({ type: 'triangle', from: 233, dur: 0.5, vol: 0.2, delay: 0.44 }); },
  extraLife() { tone({ type: 'sine', from: 523, dur: 0.1, vol: 0.15 }); tone({ type: 'sine', from: 784, dur: 0.1, vol: 0.15, delay: 0.09 }); tone({ type: 'sine', from: 1046, dur: 0.2, vol: 0.15, delay: 0.18 }); },
};

export function startMusic() {
  if (!ctx || musicTimer !== null) return;
  const stepMs = 190;
  musicTimer = setInterval(() => {
    if (muted) return;
    const i = musicStep % BASS.length;
    tone({ type: 'triangle', from: BASS[i], dur: 0.17, vol: 0.16 });
    if (musicStep % 2 === 0) tone({ type: 'sine', from: ARP[i] * 2, dur: 0.12, vol: 0.045 });
    musicStep++;
  }, stepMs);
}

export function stopMusic() {
  if (musicTimer !== null) { clearInterval(musicTimer); musicTimer = null; }
}
