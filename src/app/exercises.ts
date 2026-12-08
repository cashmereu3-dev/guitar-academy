import { OPEN_MIDI } from '../audio/guitar';

export interface Target {
  string: number; // 1 = high e ... 6 = low E
  fret: number;
  finger: number; // 0 = open
  midi: number;
}

export interface Exercise {
  id: string;
  phase: string;
  title: string;
  blurb: string;
  bpm: number;
  random?: boolean;
  targets: Target[];
}

const t = (string: number, fret: number, finger: number): Target => ({
  string,
  fret,
  finger,
  midi: OPEN_MIDI[string] + fret,
});

const pentaUp = [t(6, 5, 1), t(6, 8, 4), t(5, 5, 1), t(5, 7, 3), t(4, 5, 1), t(4, 7, 3), t(3, 5, 1), t(3, 7, 3), t(2, 5, 1), t(2, 8, 4), t(1, 5, 1), t(1, 8, 4)];

const chromAll: Target[] = [];
for (const s of [6, 5, 4, 3, 2, 1]) for (const f of [1, 2, 3, 4]) chromAll.push(t(s, f, f));

export const NATURAL_POOL: Target[] = [
  t(6, 0, 0), t(6, 1, 1), t(6, 3, 3), t(6, 5, 1), t(6, 7, 3), t(6, 8, 4), t(6, 10, 1), t(6, 12, 3),
  t(5, 0, 0), t(5, 2, 2), t(5, 3, 3), t(5, 5, 1), t(5, 7, 3), t(5, 8, 4), t(5, 10, 1), t(5, 12, 3),
];

export const EXERCISES: Exercise[] = [
  {
    id: 'open-strings',
    phase: 'Phase 1 · Week 1',
    title: 'Open strings, 6 to 1',
    blurb: 'Pick each open string from low E to high e. Checks your tuning and that each string rings clean.',
    bpm: 60,
    targets: [t(6, 0, 0), t(5, 0, 0), t(4, 0, 0), t(3, 0, 0), t(2, 0, 0), t(1, 0, 0)],
  },
  {
    id: 'chromatic-6',
    phase: 'Phase 1 · Week 1',
    title: '1-2-3-4 on string 6',
    blurb: 'One finger per fret on the low E string: frets 1, 2, 3, 4. Builds clean fretting.',
    bpm: 60,
    targets: [t(6, 1, 1), t(6, 2, 2), t(6, 3, 3), t(6, 4, 4), t(6, 1, 1), t(6, 2, 2), t(6, 3, 3), t(6, 4, 4)],
  },
  {
    id: 'chromatic-all',
    phase: 'Phase 1 · Daily warm-up',
    title: '1-2-3-4 across all strings',
    blurb: 'The full warm-up from string 6 to string 1. Alternate picking, one note per click.',
    bpm: 60,
    targets: chromAll,
  },
  {
    id: 'penta-up',
    phase: 'Phase 3 · Weeks 11–12',
    title: 'A minor pentatonic, up',
    blurb: 'Shape 1 at fret 5, low to high. Fret 5 = finger 1, fret 7 = finger 3, fret 8 = finger 4.',
    bpm: 70,
    targets: pentaUp,
  },
  {
    id: 'penta-updown',
    phase: 'Phase 3 · Weeks 11–12',
    title: 'A minor pentatonic, up and down',
    blurb: 'Shape 1 up and back down without stopping. Land on A at the end.',
    bpm: 70,
    targets: [...pentaUp, ...[...pentaUp].reverse().slice(1)],
  },
  {
    id: 'naturals-6',
    phase: 'Phase 4 · Month 5',
    title: 'Natural notes on string 6',
    blurb: 'G, A, B, C, D, E at frets 3, 5, 7, 8, 10, 12. Use the inlay dots as landmarks.',
    bpm: 60,
    targets: [t(6, 3, 2), t(6, 5, 1), t(6, 7, 3), t(6, 8, 4), t(6, 10, 1), t(6, 12, 3)],
  },
  {
    id: 'note-finder',
    phase: 'Phase 4 · Month 5',
    title: 'Note finder quiz',
    blurb: 'A random natural note on string 6 or 5. Find it and play it. 10 rounds.',
    bpm: 60,
    random: true,
    targets: [],
  },
];

export function buildTargets(ex: Exercise): Target[] {
  if (!ex.random) return ex.targets;
  const out: Target[] = [];
  for (let i = 0; i < 10; i++) {
    let pick = NATURAL_POOL[Math.floor(Math.random() * NATURAL_POOL.length)];
    while (out.length && out[out.length - 1].midi === pick.midi) {
      pick = NATURAL_POOL[Math.floor(Math.random() * NATURAL_POOL.length)];
    }
    out.push(pick);
  }
  return out;
}
