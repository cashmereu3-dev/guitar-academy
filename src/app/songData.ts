import { OPEN_MIDI, midiName } from '../audio/guitar';
import { grade, type Verdict } from './grader';
import type { Target } from './exercises';

export interface SNote { string: number; fret: number; finger: number }
export interface SEvent {
  start: number;
  dur: number;
  notes: SNote[];
  tech?: 'b' | 'v' | 'sl' | 'h' | 'p';
  bend?: number;
  slide?: number;
  label?: string;
  mute?: boolean;
  dir?: 'D' | 'U';
  pm?: boolean;
}
export interface Shape { name: string; frets: number[]; fingers: number[] }
export interface Song {
  id: string;
  title: string;
  genre: string;
  key: string;
  bpm: number;
  display_bpm?: string;
  beats_per_bar: number;
  meter: string;
  swing: boolean;
  chords: string[];
  position: string;
  tips: string;
  lesson: string;
  events: SEvent[];
  shapes?: Shape[];
}
export interface Lesson { id: string; phase: number; title: string; when: string; songs: string[] }
export interface Library { lessons: Lesson[]; songs: Song[] }

let lib: Promise<Library> | null = null;
export function loadLibrary(): Promise<Library> {
  if (!lib) {
    lib = fetch('songs/library.json').then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<Library>;
    });
    lib.catch(() => { lib = null; });
  }
  return lib;
}

export const PHASE_NAMES = ['', 'Foundations', 'Rhythm', 'Lead basics', 'Fretboard + theory', 'Your sound'];

export const swingT = (b: number, sw: boolean) => (sw && Math.abs(b - Math.floor(b) - 0.5) < 1e-6 ? Math.floor(b) + 2 / 3 : b);

/** One gradable moment in a song. Muted scratches are skipped. */
export interface SongTarget extends Target {
  ev: number; // index into song.events
  beat: number; // swung beat position
  chord: number[] | null; // midi notes when several strings sound together
  chordName: string;
  tech?: SEvent['tech'];
  alt: number[]; // other pitches that count as "on the way" (bend start, slide start)
  goal: number[]; // pitches that count as fully correct
}

export function midiOf(n: SNote): number {
  return OPEN_MIDI[n.string] + n.fret;
}

export function buildSongTargets(song: Song, follow: boolean): SongTarget[] {
  const out: SongTarget[] = [];
  let prevKey = '';
  song.events.forEach((e, i) => {
    if (e.mute) return;
    const notes = [...e.notes].sort((a, b) => midiOf(b) - midiOf(a));
    const top = notes[0];
    const bar = Math.floor(e.start / song.beats_per_bar + 1e-9);
    const chordName = song.chords[bar] ?? '';
    const many = notes.length > 1;
    const key = notes.map((n) => `${n.string}:${n.fret}`).join(',');
    // in Follow mode, repeated strums of the same chord count once per bar
    if (follow && many && key === prevKey && out.length && Math.floor(out[out.length - 1].beat / song.beats_per_bar) === bar) return;
    prevKey = many ? key : '';
    const m = midiOf(top);
    let goal = [m];
    let alt: number[] = [];
    if (e.tech === 'b') { goal = [m + (e.bend ?? 2)]; alt = [m]; }
    if (e.tech === 'sl') { alt = [m + (e.slide ?? -1)]; }
    out.push({
      string: top.string, fret: top.fret, finger: top.finger, midi: goal[0],
      ev: i, beat: swingT(e.start, song.swing), chord: many ? notes.map(midiOf) : null, chordName, tech: e.tech, alt, goal,
    });
  });
  return out;
}

/** True when a pitch sits between the start and the target of a bend or slide. */
export function onTheWay(tg: SongTarget, played: number): boolean {
  if (!tg.alt.length || tg.goal.includes(played)) return false;
  const lo = Math.min(...tg.alt, ...tg.goal), hi = Math.max(...tg.alt, ...tg.goal);
  return played >= lo && played <= hi;
}

/** Pitch-class energy from a short spectrum, using spectral peaks between 75 and 700 Hz (fundamentals, few overtones). */
export function chromaOf(an: AnalyserNode, sampleRate: number): number[] {
  const db = new Float32Array(an.frequencyBinCount);
  an.getFloatFrequencyData(db);
  const hz = sampleRate / an.fftSize;
  let max = -Infinity;
  for (let i = 1; i < db.length; i++) if (i * hz > 75 && i * hz < 700 && db[i] > max) max = db[i];
  const ch = new Array(12).fill(0);
  for (let i = 2; i < db.length - 1; i++) {
    const f = i * hz;
    if (f < 75 || f > 700) continue;
    if (db[i] < max - 36 || db[i] < db[i - 1] || db[i] < db[i + 1]) continue;
    const pc = ((Math.round(12 * Math.log2(f / 440) + 69) % 12) + 12) % 12;
    ch[pc] += Math.pow(10, db[i] / 20);
  }
  return ch;
}

const PCN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const TRIADS: number[][] = [];
for (let r = 0; r < 12; r++) for (const q of [3, 4]) TRIADS.push([r, (r + q) % 12, (r + 7) % 12]);

/** Grade a strum: does the target shape explain what rang better than any other common triad? */
export function gradeStrum(tg: SongTarget, chroma: number[]): Verdict {
  const pcs = new Set((tg.chord ?? [tg.goal[0]]).map((m) => m % 12));
  const total = chroma.reduce((a, b) => a + b, 0) || 1;
  const share = (set: Iterable<number>) => [...set].reduce((a, p) => a + chroma[p], 0) / total;
  const sc = share(pcs);
  let bestOther = 0;
  let bestSet: number[] = [];
  for (const T of TRIADS) {
    if ([...pcs].every((p) => T.includes(p))) continue; // contains the whole target shape
    const v = share(T);
    if (v > bestOther) { bestOther = v; bestSet = T; }
  }
  let worst = -1;
  chroma.forEach((v, p) => { if (!pcs.has(p) && (worst < 0 || v > chroma[worst])) worst = p; });
  const name = tg.chordName || 'chord';
  const v: Verdict = { status: 'correct', played: tg.goal[0], cents: 0, headline: `${name} rang clean`, detail: `${Math.round(sc * 100)}% of what rang belongs to the ${name} shape.` };
  if (sc >= bestOther - 0.02 && sc >= 0.4) return v;
  if (sc >= bestOther - 0.12 && sc >= 0.3) return { ...v, status: 'flat', headline: `${name}, but a string is off`, detail: `${PCN[worst]} is ringing and isn't in this shape. Check each finger is on the right fret and arched so it doesn't touch the next string.` };
  const heard = bestSet.map((p) => PCN[p]).join(' ');
  return { ...v, status: 'wrong', played: -2, headline: `That didn't sound like ${name}`, detail: `It sounded closer to ${heard}. Look at the ${name} chord box and set every finger before you strum.` };
}

/** Grade a heard note against a song target. */
export function gradeSong(tg: SongTarget, played: number, cents: number): Verdict {
  if (tg.chord) {
    const pcs = new Set(tg.chord.map((m) => m % 12));
    const names = [...new Set(tg.chord.map((m) => midiName(m)))].join(' ');
    if (pcs.has(((played % 12) + 12) % 12)) {
      return { status: 'correct', played, cents, headline: `${tg.chordName || 'Chord'} rang`, detail: `Heard ${midiName(played)}, which belongs to this shape (${names}).` };
    }
    return { status: 'wrong', played, cents, headline: `${midiName(played)} isn't in this shape`, detail: `The shape has ${names}. Check the chord box: a finger may be on the wrong fret or string.` };
  }
  if (tg.goal.includes(played)) {
    const v = grade({ ...tg, midi: played }, played, cents);
    if (tg.tech === 'b' && v.status === 'correct') v.headline = `Bend hit ${midiName(played)}`;
    if (tg.tech === 'b' && v.status !== 'correct') v.detail = v.status === 'flat' ? 'Push the bend a little further until it matches the target.' : 'Ease off a little: the bend went past the target.';
    return v;
  }
  if (tg.alt.includes(played) || onTheWay(tg, played)) {
    if (tg.tech === 'b') return { status: 'flat', played, cents, headline: `Now bend it up to ${midiName(tg.goal[0])}`, detail: 'You picked the right note. Push the string up with fingers 1, 2 and 3 until it matches the target.' };
    return { status: 'flat', played, cents, headline: `Slide on up to fret ${tg.fret}`, detail: 'Right starting note. Keep pressure on and glide to the target fret without picking again.' };
  }
  return grade({ ...tg, midi: tg.goal[0] }, played, cents);
}

export const rank = (v: Verdict | undefined) => (!v ? -1 : v.status === 'correct' ? 3 : v.status === 'sharp' || v.status === 'flat' ? 2 : v.status === 'octave' ? 1 : 0);
