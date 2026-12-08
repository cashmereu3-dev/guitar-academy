import { OPEN_MIDI, midiToFreq } from '../audio/guitar';

export interface Chord {
  name: string;
  sub?: string;
  /** frets low E (index 0) → high e (index 5); -1 = don't play */
  frets: number[];
  fing: number[];
  barre?: { fret: number; from: number; to: number };
  level: 'Phase 1' | 'Phase 2' | 'Phase 5';
}

export const CHORDS: Chord[] = [
  { name: 'Em', frets: [0, 2, 2, 0, 0, 0], fing: [0, 2, 3, 0, 0, 0], level: 'Phase 1' },
  { name: 'Am', frets: [-1, 0, 2, 2, 1, 0], fing: [0, 0, 2, 3, 1, 0], level: 'Phase 1' },
  { name: 'D', frets: [-1, -1, 0, 2, 3, 2], fing: [0, 0, 0, 1, 3, 2], level: 'Phase 1' },
  { name: 'G', frets: [3, 2, 0, 0, 0, 3], fing: [2, 1, 0, 0, 0, 3], level: 'Phase 1' },
  { name: 'C', frets: [-1, 3, 2, 0, 1, 0], fing: [0, 3, 2, 0, 1, 0], level: 'Phase 1' },
  { name: 'E', frets: [0, 2, 2, 1, 0, 0], fing: [0, 2, 3, 1, 0, 0], level: 'Phase 1' },
  { name: 'A', frets: [-1, 0, 2, 2, 2, 0], fing: [0, 0, 1, 2, 3, 0], level: 'Phase 1' },
  { name: 'F', sub: 'barre · E shape', frets: [1, 3, 3, 2, 1, 1], fing: [1, 3, 4, 2, 1, 1], barre: { fret: 1, from: 0, to: 5 }, level: 'Phase 2' },
  { name: 'Bm', sub: 'barre · A shape', frets: [-1, 2, 4, 4, 3, 2], fing: [0, 1, 3, 4, 2, 1], barre: { fret: 2, from: 1, to: 5 }, level: 'Phase 2' },
  { name: 'Cmaj7', frets: [-1, 3, 2, 0, 0, 0], fing: [0, 3, 2, 0, 0, 0], level: 'Phase 5' },
  { name: 'Am7', frets: [-1, 0, 2, 0, 1, 0], fing: [0, 0, 2, 0, 1, 0], level: 'Phase 5' },
  { name: 'Dm7', frets: [-1, -1, 0, 2, 1, 1], fing: [0, 0, 0, 2, 1, 1], level: 'Phase 5' },
];

/** string index 0..5 (low E → high e) to string number 6..1 */
export const strNum = (i: number) => 6 - i;
export const chordMidi = (c: Chord, i: number) => OPEN_MIDI[strNum(i)] + c.frets[i];

export type StringState = 'ring' | 'dead' | 'silent' | 'extra';
export interface StringResult {
  index: number;
  state: StringState;
  db: number;
  overlapped: boolean;
}
export interface ChordResult {
  strings: StringResult[];
  ok: boolean;
  headline: string;
  tips: string[];
}

/**
 * Decide which strings rang from an averaged magnitude spectrum (dB, as from AnalyserNode.getFloatFrequencyData).
 * Each expected string is checked for a peak at its fundamental relative to the spectrum's noise floor.
 */
export function analyzeChord(c: Chord, specDb: Float32Array, sampleRate: number, baseDb?: Float32Array | null): ChordResult {
  const n = specDb.length; // = fftSize / 2
  const binHz = sampleRate / (n * 2);
  const lin = new Float32Array(n);
  for (let i = 0; i < n; i++) lin[i] = Math.pow(10, specDb[i] / 20);
  const lo = Math.floor(60 / binHz);
  const hi = Math.floor(1500 / binHz);
  const band = Array.from(lin.slice(lo, hi)).sort((a, b) => a - b);
  const median = band[Math.floor(band.length / 2)] || 1e-9;

  const range = (f: number) => [Math.max(1, Math.floor((f * 0.985) / binHz)), Math.min(n - 1, Math.ceil((f * 1.015) / binHz))];
  const peakDb = (f: number) => {
    const [a, b] = range(f);
    let m = 0;
    for (let i = a; i <= b; i++) m = Math.max(m, lin[i]);
    return 20 * Math.log10(m / median);
  };
  /** How much louder this frequency got compared with just before the strum (dB). A string still ringing from the last strum doesn't count. */
  const baseMedianDb = (() => {
    if (!baseDb) return -200;
    const arr = Array.from(baseDb.slice(lo, hi)).sort((x, y) => x - y);
    return arr[Math.floor(arr.length / 2)];
  })();
  const isFresh = (f: number) => {
    if (!baseDb) return true;
    const [a, b] = range(f);
    let now = -200;
    let before = -200;
    for (let i = a; i <= b; i++) {
      now = Math.max(now, specDb[i]);
      before = Math.max(before, baseDb[i]);
    }
    if (before - baseMedianDb < 12) return true; // wasn't ringing before the strum
    return now - before > -0.6; // was ringing: it must have been struck again, not just decaying
  };

  const played = c.frets.map((f, i) => (f >= 0 ? midiToFreq(chordMidi(c, i)) : 0));
  const measured = c.frets.map((f, i) => {
    const freq = f >= 0 ? played[i] : midiToFreq(OPEN_MIDI[strNum(i)]);
    // is this frequency also a harmonic of a lower played string?
    const overlapped = played.some((p, j) => j < i && p > 0 && [2, 3, 4].some((k) => Math.abs(p * k - freq) / freq < 0.015));
    return { f, freq, overlapped, db: peakDb(freq), fresh: isFresh(freq) };
  });
  // judge each string against the loudest string that should be ringing
  const top = Math.max(...measured.filter((m) => m.f >= 0).map((m) => m.db));
  const strings: StringResult[] = measured.map((m, i) => {
    if (m.f < 0) {
      const extra = m.db > 10 && m.db >= top - 12 && m.fresh && !m.overlapped;
      return { index: i, state: extra ? 'extra' : 'silent', db: m.db, overlapped: m.overlapped };
    }
    const ring = m.db > 8 && m.db >= top - 20 && m.fresh;
    return { index: i, state: ring ? 'ring' : 'dead', db: m.db, overlapped: m.overlapped };
  });

  const tips: string[] = [];
  const dead = strings.filter((s) => s.state === 'dead');
  const extra = strings.filter((s) => s.state === 'extra');
  for (const s of dead) {
    const num = strNum(s.index);
    const f = c.frets[s.index];
    if (f === 0) {
      tips.push(`String ${num} (open) is dead. A finger on string ${num + 1} is leaning on it. Arch that finger so only the fingertip touches its own string.`);
    } else if (c.barre && f === c.barre.fret && s.index >= c.barre.from && s.index <= c.barre.to) {
      tips.push(`String ${num} is dead under the barre. Roll finger 1 onto its bony edge and shift it a few millimeters so no crease sits on string ${num}.`);
    } else {
      tips.push(`String ${num} is dead. Press finger ${c.fing[s.index]} right behind fret ${f}, on the very tip, with the finger arched.`);
    }
  }
  for (const s of extra) {
    tips.push(`String ${strNum(s.index)} should be silent but it rang. Start your strum on string ${strNum(s.index) - 1}, or rest your thumb lightly on string ${strNum(s.index)} to mute it.`);
  }
  const ok = dead.length === 0 && extra.length === 0;
  return {
    strings,
    ok,
    headline: ok ? `${c.name} rang clean on every string` : dead.length && extra.length ? `${dead.length} dead, ${extra.length} extra` : dead.length ? `${dead.length} dead string${dead.length > 1 ? 's' : ''}` : `${extra.length} string${extra.length > 1 ? 's' : ''} should be silent`,
    tips,
  };
}
