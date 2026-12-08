import { NOTE_NAMES } from './pitchUtils';

/** Open-string MIDI numbers, keyed by string number (1 = high e, 6 = low E). */
export const OPEN_MIDI: Record<number, number> = { 6: 40, 5: 45, 4: 50, 3: 55, 2: 59, 1: 64 };
export const STRING_NAME: Record<number, string> = { 6: 'E', 5: 'A', 4: 'D', 3: 'G', 2: 'B', 1: 'e' };

export function midiName(midi: number): string {
  return NOTE_NAMES[((midi % 12) + 12) % 12];
}

export function midiLabel(midi: number): string {
  return `${midiName(midi)}${Math.floor(midi / 12) - 1}`;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidiFloat(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

/* ---------- Karplus-Strong pluck so reference notes sound like a guitar ---------- */
let ctx: AudioContext | null = null;
const cache = new Map<number, AudioBuffer>();

export function audioCtx(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function pluckBuffer(c: AudioContext, midi: number): AudioBuffer {
  const hit = cache.get(midi);
  if (hit) return hit;
  const sr = c.sampleRate;
  const len = Math.floor(sr * 2.2);
  const n = Math.max(2, Math.round(sr / midiToFreq(midi)));
  const buf = c.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const ring = new Float32Array(n);
  for (let i = 0; i < n; i++) ring[i] = Math.random() * 2 - 1;
  let p = 0;
  for (let i = 0; i < len; i++) {
    const nx = (p + 1) % n;
    d[i] = ring[p];
    ring[p] = (ring[p] + ring[nx]) * 0.4985;
    p = nx;
  }
  cache.set(midi, buf);
  return buf;
}

export function pluck(midi: number, when?: number, vol = 0.32): void {
  const c = audioCtx();
  if (!c) return;
  const s = c.createBufferSource();
  s.buffer = pluckBuffer(c, midi);
  const g = c.createGain();
  g.gain.value = vol;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 3200;
  s.connect(lp);
  lp.connect(g);
  g.connect(c.destination);
  s.start(when ?? c.currentTime);
}

export function click(when: number, accent: boolean, out?: AudioNode): void {
  const c = audioCtx();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.frequency.value = accent ? 1500 : 1000;
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
  o.connect(g);
  g.connect(out ?? c.destination);
  o.start(when);
  o.stop(when + 0.06);
}
