// Sound effects synthesized with WebAudio (no audio files to load).
let ctx = null;
let master = null;

export function unlockAudio() {
  if (!ctx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return false;
    }
    ctx = new AudioCtx();
    master = ctx.createGain();
    master.gain.value = 0.7;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') {
    ctx.resume();
  }
  return true;
}

export function audioReady() {
  return Boolean(ctx) && ctx.state === 'running';
}

function noiseBuffer(seconds) {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function tone({ freq, to, type = 'sine', start = 0, dur = 0.2, gain = 0.3 }) {
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (to) {
    osc.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  }
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

export function playCrack(strength = 1) {
  if (!audioReady()) {
    return;
  }
  const t0 = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(0.12);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 1800 + Math.random() * 1200;
  filter.Q.value = 2.5;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.9 * strength, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
  src.connect(filter).connect(g).connect(master);
  src.start(t0);
}

export function playPop() {
  if (!audioReady()) {
    return;
  }
  tone({ freq: 260, to: 900, type: 'triangle', dur: 0.16, gain: 0.35 });
}

export function playDrop() {
  if (!audioReady()) {
    return;
  }
  tone({ freq: 700, to: 320, type: 'sine', dur: 0.12, gain: 0.12 });
}

export function playChime() {
  if (!audioReady()) {
    return;
  }
  [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
    tone({ freq, type: 'triangle', start: i * 0.08, dur: 0.5, gain: 0.22 });
  });
}

export function playFanfare() {
  if (!audioReady()) {
    return;
  }
  const notes = [392, 523.25, 659.25, 783.99, 659.25, 783.99, 1046.5];
  notes.forEach((freq, i) => {
    tone({ freq, type: 'square', start: i * 0.11, dur: i === notes.length - 1 ? 0.7 : 0.16, gain: 0.08 });
    tone({ freq: freq / 2, type: 'triangle', start: i * 0.11, dur: 0.2, gain: 0.12 });
  });
}

export function playSad() {
  if (!audioReady()) {
    return;
  }
  tone({ freq: 392, to: 330, type: 'triangle', dur: 0.3, gain: 0.2 });
  tone({ freq: 330, to: 262, type: 'triangle', start: 0.3, dur: 0.5, gain: 0.2 });
}

// Short drum roll for suspense, `seconds` long.
export function playRoll(seconds = 1) {
  if (!audioReady()) {
    return;
  }
  const t0 = ctx.currentTime;
  const hits = Math.floor(seconds * 18);
  for (let i = 0; i < hits; i++) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(0.05);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    const g = ctx.createGain();
    const at = t0 + i / 18;
    const level = 0.15 + 0.35 * (i / hits);
    g.gain.setValueAtTime(level, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
    src.connect(filter).connect(g).connect(master);
    src.start(at);
  }
}
