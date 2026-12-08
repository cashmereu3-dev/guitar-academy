import { EXERCISES } from './exercises';
import { CHORDS } from '../lib/chords';
import { best, load, practicedToday, streak } from '../lib/store';

export interface PlanItem {
  minutes: number;
  title: string;
  why: string;
  href: string;
}

/** Builds today's 15-minute session from what the player has done and where they're weakest. */
export function buildPlan(): PlanItem[] {
  const d = load();
  const plan: PlanItem[] = [];
  plan.push({ minutes: 3, title: 'Tune up', why: 'Every session starts in tune, or every note sounds wrong.', href: '#tuner' });
  plan.push({ minutes: 3, title: 'Warm-up: 1-2-3-4 across all strings', why: 'Wakes up all four fingers and your picking hand.', href: '#coach/chromatic-all' });

  // weakest exercise the player has tried, else the next one in order
  const tried = EXERCISES.filter((e) => !e.random && d.sessions.some((s) => s.id === e.id));
  const weakest = tried
    .map((e) => ({ e, acc: best(e.id)?.accuracy ?? 0 }))
    .filter((x) => x.e.id !== 'chromatic-all')
    .sort((a, b) => a.acc - b.acc)[0];
  const next = EXERCISES.find((e) => !e.random && e.id !== 'chromatic-all' && !d.sessions.some((s) => s.id === e.id));
  if (weakest && weakest.acc < 90) {
    plan.push({ minutes: 4, title: weakest.e.title, why: `Your best here is ${weakest.acc}%. Today's goal: one run at 90% or better.`, href: `#coach/${weakest.e.id}` });
  } else if (next) {
    plan.push({ minutes: 4, title: next.title, why: 'New skill for today. Go slow and aim for clean notes.', href: `#coach/${next.id}` });
  } else {
    plan.push({ minutes: 4, title: 'Note finder quiz', why: 'Keep the fretboard map fresh.', href: '#coach/note-finder' });
  }

  // weakest chord
  const chordTries = CHORDS.map((c) => ({ c, recs: d.sessions.filter((s) => s.kind === 'chord' && s.id === c.name) }));
  const shaky = chordTries.filter((x) => x.recs.length && x.recs.slice(0, 5).some((r) => r.accuracy < 100))[0];
  const newChord = chordTries.find((x) => !x.recs.length);
  const ch = shaky?.c ?? newChord?.c ?? CHORDS[0];
  plan.push({ minutes: 3, title: `Chord check: ${ch.name}`, why: shaky ? 'This chord still has a dead string sometimes. Get 5 clean strums in a row.' : 'Learn a new shape and make every string ring.', href: `#chords/${ch.name}` });

  plan.push({ minutes: 2, title: 'Play something you love', why: 'End by making music: a song, a riff, or a progression from the Program.', href: 'program.html#p1' });
  return plan;
}

export default function Today({ onSoundCheck }: { onSoundCheck: () => void }) {
  const plan = buildPlan();
  const s = streak();
  const mins = practicedToday();
  const total = plan.reduce((a, p) => a + p.minutes, 0);
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const checked = load().settings.soundChecked;

  return (
    <div className="today">
      <div className="today-hero">
        <div>
          <p className="kicker">{greet}</p>
          <h1>Today's {total}-minute session</h1>
          <p className="blurb">Built from what you've practiced and where you need work. Do it top to bottom.</p>
        </div>
        <div className="today-stats">
          <div><b>{s}</b><span>day streak</span></div>
          <div><b>{mins}</b><span>min today</span></div>
        </div>
      </div>
      {!checked && (
        <button type="button" className="banner" onClick={onSoundCheck}>
          <b>First time? Run the 20-second sound check.</b>
          <span>It teaches the coach your room's noise level so it only listens to your guitar.</span>
        </button>
      )}
      <ol className="plan">
        {plan.map((p, i) => (
          <li key={i}>
            <a href={p.href}>
              <span className="pm">{p.minutes}<small>min</small></span>
              <span className="pt"><b>{p.title}</b><span>{p.why}</span></span>
              <span className="pgo" aria-hidden="true">→</span>
            </a>
          </li>
        ))}
      </ol>
      <p className="fine">Short on time? 5 minutes still keeps your streak alive.</p>
    </div>
  );
}
