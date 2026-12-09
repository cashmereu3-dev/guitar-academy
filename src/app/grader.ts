import { OPEN_MIDI, STRING_NAME, midiName } from '../audio/guitar';
import type { Target } from './exercises';

export type Status = 'correct' | 'sharp' | 'flat' | 'octave' | 'wrong';

export interface Verdict {
  status: Status;
  played: number; // midi
  cents: number;
  headline: string;
  detail: string;
  timingMs?: number; // + late, - early (tempo mode only)
}

const ordinal = (n: number) => ['', '1st', '2nd', '3rd', '4th', '5th', '6th'][n];

/** Compare one played note to the target and explain the difference like a teacher would. */
export function grade(target: Target, played: number, cents: number): Verdict {
  const want = midiName(target.midi);
  const got = midiName(played);
  const where = target.fret === 0 ? `open ${STRING_NAME[target.string]} string` : `string ${target.string}, fret ${target.fret}`;

  if (played === target.midi) {
    if (cents > 25) {
      return {
        status: 'sharp',
        played,
        cents,
        headline: `${want}, but ${cents}¢ sharp`,
        detail:
          target.fret === 0
            ? 'The open string is out of tune. Loosen this string slightly with the tuner.'
            : 'Sharp usually means pressing too hard or pushing the string sideways. Relax and press straight down.',
      };
    }
    if (cents < -25) {
      return {
        status: 'flat',
        played,
        cents,
        headline: `${want}, but ${Math.abs(cents)}¢ flat`,
        detail:
          target.fret === 0
            ? 'The open string is flat. Tighten it up to pitch with the tuner.'
            : 'Flat on a fretted note usually means the string itself is flat. Check your tuning.',
      };
    }
    return { status: 'correct', played, cents, headline: `${want}, clean`, detail: `Right note at ${where}.` };
  }

  const diff = played - target.midi;
  // Phone mics often hear a string an octave off (strong harmonics, or a low hum under it). Count it.
  if (Math.abs(diff) === 12 || Math.abs(diff) === 24) {
    return { status: 'correct', played: target.midi, cents, headline: `${want}, clean`, detail: `Right note at ${where}.` };
  }
  if (diff % 12 === 0) {
    return {
      status: 'octave',
      played,
      cents,
      headline: `Right note, wrong octave`,
      detail: `You played ${got} ${diff > 0 ? 'higher' : 'lower'} than wanted. Play it on the ${ordinal(target.string)} string, fret ${target.fret}.`,
    };
  }

  const fretOnString = played - OPEN_MIDI[target.string];
  let detail: string;
  if (Math.abs(diff) <= 2 && target.fret > 0) {
    detail = `One finger off: that's fret ${fretOnString}. Move ${Math.abs(diff)} fret${Math.abs(diff) > 1 ? 's' : ''} ${diff > 0 ? 'toward the nut' : 'toward the body'} to fret ${target.fret}.`;
  } else if (fretOnString >= 0 && fretOnString <= 15) {
    detail = `On the ${ordinal(target.string)} string that's fret ${fretOnString}. The target is ${target.fret === 0 ? 'the open string' : `fret ${target.fret}`}. Check you're on the right string, too.`;
  } else {
    detail = `That note isn't on the ${ordinal(target.string)} string near this position. You're probably on a different string.`;
  }
  return { status: 'wrong', played, cents, headline: `You played ${got}, target is ${want}`, detail };
}

export interface Summary {
  total: number;
  correct: number;
  accuracy: number; // 0-100
  inTune: number;
  avgAbsTiming: number | null;
  rushing: boolean | null;
  notes: string[]; // coach notes
  missed: { label: string; count: number }[];
}

export function summarize(targets: Target[], verdicts: Verdict[]): Summary {
  const total = verdicts.length;
  const correct = verdicts.filter((v) => v.status === 'correct').length;
  const pitchRight = verdicts.filter((v) => v.status === 'correct' || v.status === 'sharp' || v.status === 'flat');
  const sharp = verdicts.filter((v) => v.status === 'sharp').length;
  const flat = verdicts.filter((v) => v.status === 'flat').length;
  const wrong = verdicts.filter((v) => v.status === 'wrong').length;
  const octave = verdicts.filter((v) => v.status === 'octave').length;
  const timed = verdicts.filter((v) => typeof v.timingMs === 'number');
  const avgAbsTiming = timed.length ? Math.round(timed.reduce((a, v) => a + Math.abs(v.timingMs!), 0) / timed.length) : null;
  const avgTiming = timed.length ? timed.reduce((a, v) => a + v.timingMs!, 0) / timed.length : 0;

  const missMap = new Map<string, number>();
  verdicts.forEach((v, i) => {
    if (v.status === 'correct') return;
    const tg = targets[i];
    if (!tg) return;
    const label = `${midiName(tg.midi)} · string ${tg.string}, fret ${tg.fret}`;
    missMap.set(label, (missMap.get(label) ?? 0) + 1);
  });
  const missed = [...missMap.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 4);

  const notes: string[] = [];
  const acc = total ? Math.round((correct / total) * 100) : 0;
  if (acc >= 90) notes.push('Excellent accuracy. If timing is steady too, raise the tempo by 5 BPM next session.');
  else if (acc >= 70) notes.push('Good, but not clean yet. Repeat this exercise at the same tempo until you get 3 runs at 90% or better.');
  else notes.push('Slow down. Drop the tempo 10–20 BPM and aim for zero mistakes before speed.');
  if (sharp >= 2 && sharp > flat) notes.push(`${sharp} notes were sharp. You're squeezing too hard: press just enough for the note to ring.`);
  if (flat >= 2 && flat > sharp) notes.push(`${flat} notes were flat. Retune before your next run.`);
  if (wrong >= 2) notes.push(`${wrong} wrong notes. Look at the fretboard before each note and say the fret number out loud.`);
  if (octave >= 1) notes.push('You found the right note on the wrong string. Check which string you are on before you pick.');
  if (avgAbsTiming !== null) {
    if (avgAbsTiming <= 40) notes.push(`Timing is tight: about ${avgAbsTiming} ms off the click on average.`);
    else if (avgTiming < -25) notes.push(`You're rushing, about ${Math.round(-avgTiming)} ms ahead of the click. Relax and let the click come to you.`);
    else if (avgTiming > 25) notes.push(`You're dragging, about ${Math.round(avgTiming)} ms behind the click. Prepare the next finger earlier.`);
    else notes.push(`Timing averages ${avgAbsTiming} ms off. Count out loud with the click.`);
  }
  return {
    total,
    correct,
    accuracy: acc,
    inTune: pitchRight.length ? Math.round(((pitchRight.length - sharp - flat) / pitchRight.length) * 100) : 0,
    avgAbsTiming,
    rushing: avgAbsTiming === null ? null : avgTiming < 0,
    notes,
    missed,
  };
}
