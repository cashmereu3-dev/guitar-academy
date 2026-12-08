import { useEffect, useRef, useState } from 'react';
import { Listener } from '../audio/listener';
import { getClosestGuitarString, frequencyToPitch } from '../audio/pitchUtils';
import { pluck } from '../audio/guitar';

const STRINGS = [
  { n: 6, label: 'E', midi: 40 },
  { n: 5, label: 'A', midi: 45 },
  { n: 4, label: 'D', midi: 50 },
  { n: 3, label: 'G', midi: 55 },
  { n: 2, label: 'B', midi: 59 },
  { n: 1, label: 'e', midi: 64 },
];

export default function Tuner() {
  const l = useRef<Listener | null>(null);
  const smooth = useRef(0);
  const [on, setOn] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reading, setReading] = useState<{ note: string; cents: number; string: number; hz: number } | null>(null);

  useEffect(() => () => l.current?.stop(), []);

  const toggle = async () => {
    if (on) {
      l.current?.stop();
      setOn(false);
      setReading(null);
      return;
    }
    const li = new Listener();
    li.onFrame = (f) => {
      if (f.freq <= 0 || f.conf < 0.85 || f.rms < 0.005) return;
      const close = getClosestGuitarString(f.freq);
      const p = frequencyToPitch(f.freq);
      if (!close || !p) return;
      const c = Math.max(-50, Math.min(50, close.centsDiff));
      smooth.current = smooth.current * 0.6 + c * 0.4;
      setReading({ note: close.targetString.noteName, cents: Math.round(smooth.current), string: close.targetString.stringNumber, hz: Math.round(f.freq * 10) / 10 });
    };
    try {
      await li.start();
      l.current = li;
      setOn(true);
      setErr(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(/denied|NotAllowed/i.test(msg) ? 'Microphone access was blocked. Allow the mic for this site, then try again.' : `Couldn't start the microphone: ${msg}`);
    }
  };

  const cents = reading?.cents ?? 0;
  const inTune = reading !== null && Math.abs(cents) <= 5;
  const angle = (cents / 50) * 60;

  return (
    <div className="tuner">
      <h1 className="sr-only">Tuner</h1>
      <div className="tuner-card">
        <p className="kicker">Standard tuning · E A D G B e</p>
        <svg viewBox="0 0 400 230" className="dial" role="img" aria-label={reading ? `${reading.note}, ${cents} cents` : 'Tuner idle'}>
          <path d="M60 200 A140 140 0 0 1 340 200" fill="none" stroke="var(--line)" strokeWidth="14" strokeLinecap="round" />
          <path d="M186 62 A140 140 0 0 1 214 62" fill="none" stroke="#2fbf71" strokeWidth="14" />
          {[-50, -25, 0, 25, 50].map((c) => {
            const a = ((c / 50) * 60 - 90) * (Math.PI / 180);
            return <line key={c} x1={200 + Math.cos(a) * 118} y1={200 + Math.sin(a) * 118} x2={200 + Math.cos(a) * 104} y2={200 + Math.sin(a) * 104} stroke="var(--soft)" strokeWidth="2" />;
          })}
          <g style={{ transform: `rotate(${angle}deg)`, transformOrigin: '200px 200px', transition: 'transform .12s' }}>
            <line x1="200" y1="200" x2="200" y2="78" stroke={inTune ? '#2fbf71' : '#d8332a'} strokeWidth="5" strokeLinecap="round" />
          </g>
          <circle cx="200" cy="200" r="10" fill="var(--ink)" />
          <text x="60" y="226" textAnchor="middle" fontSize="13" fill="var(--soft)">flat</text>
          <text x="340" y="226" textAnchor="middle" fontSize="13" fill="var(--soft)">sharp</text>
        </svg>
        <div className={`t-note ${inTune ? 'ok' : ''}`}>{reading ? reading.note : '—'}</div>
        <p className="t-sub">
          {reading
            ? inTune
              ? `String ${reading.string} is in tune`
              : `String ${reading.string}: ${cents > 0 ? `${cents}¢ sharp, loosen slightly` : `${-cents}¢ flat, tighten slightly`}`
            : on
              ? 'Pick one open string and let it ring'
              : 'Turn on the mic to start tuning'}
          {reading && <small> · {reading.hz} Hz</small>}
        </p>
        {err && <p className="err" role="alert">{err}</p>}
        <button type="button" className="btn red" onClick={toggle}>{on ? 'Stop tuner' : 'Start tuner (mic)'}</button>
      </div>
      <div className="ref">
        <h2 className="h3">Reference tones</h2>
        <p>Tap a string to hear the note it should be.</p>
        <div className="ref-btns">
          {STRINGS.map((s) => (
            <button key={s.n} type="button" className={reading?.string === s.n ? 'on' : ''} onClick={() => pluck(s.midi)}>
              <b>{s.label}</b>
              <span>string {s.n}</span>
            </button>
          ))}
        </div>
        <ol className="steps small">
          <li>Turn your guitar's volume all the way up.</li>
          <li>Start with string 6. Pick it once and let it ring.</li>
          <li>Flat: tighten the peg. Sharp: loosen a little past the note, then tighten back up.</li>
          <li>Tune all six, then check them all once more.</li>
        </ol>
      </div>
    </div>
  );
}
