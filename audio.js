// Sons synthétisés (aucun fichier audio à charger).
let ctx = null, master = null, noiseBuf = null, rumbleGain = null, muted = false;

export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
    const len = ctx.sampleRate * 1.5;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 170;
    rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0;
    src.connect(lp); lp.connect(rumbleGain); rumbleGain.connect(master);
    src.start();
  }
  if (ctx.state === 'suspended') ctx.resume();
}

export function setMuted(m) {
  muted = m;
  if (master) master.gain.value = m ? 0 : 0.5;
}
export function isMuted() { return muted; }

export function setRumble(level) {
  if (rumbleGain) rumbleGain.gain.setTargetAtTime(Math.max(0, Math.min(1, level)) * 0.22, ctx.currentTime, 0.15);
}

function tone(f, f2, dur, type = 'square', vol = 0.15, delay = 0) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(master);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

function noise(dur, freq, vol = 0.2, type = 'highpass', delay = 0) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const s = ctx.createBufferSource(); s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  s.connect(f); f.connect(g); g.connect(master);
  s.start(t0, Math.random()); s.stop(t0 + dur + 0.02);
}

export const sfx = {
  coin() { tone(988, null, 0.07, 'triangle', 0.16); tone(1319, null, 0.14, 'triangle', 0.16, 0.06); },
  jump() { tone(240, 620, 0.16, 'sine', 0.2); },
  land() { noise(0.08, 300, 0.12, 'lowpass'); },
  slide() { noise(0.28, 1800, 0.12, 'highpass'); },
  tick() { tone(1200, null, 0.03, 'square', 0.04); },
  stumble() { noise(0.18, 420, 0.3, 'lowpass'); tone(130, 70, 0.18, 'sine', 0.3); },
  crash() { noise(0.55, 600, 0.45, 'lowpass'); tone(150, 38, 0.5, 'sawtooth', 0.28); },
  count() { tone(660, null, 0.12, 'square', 0.1); },
  go() { tone(990, null, 0.3, 'square', 0.12); },
  win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, null, 0.18, 'triangle', 0.18, i * 0.11)); },
  lose() { [392, 330, 262].forEach((f, i) => tone(f, null, 0.24, 'triangle', 0.18, i * 0.16)); },
};
