import { useEffect, useRef, useState } from 'react';
import { EXERCISES } from './exercises';
import { bestAt, deleteRecording, lastNDays, listRecordings, load, saveRecording, streak, subscribe, type Recording } from '../lib/store';

interface Skill {
  id: string;
  name: string;
  how: string;
  href: string;
  done: () => boolean;
}

const chordClean = (name: string) => load().sessions.some((s) => s.kind === 'chord' && s.id === name && s.accuracy === 100);

const TIERS: { name: string; skills: Skill[] }[] = [
  {
    name: 'Foundations',
    skills: [
      { id: 'sound', name: 'Sound check', how: 'Run the sound check', href: '#progress', done: () => load().settings.soundChecked },
      { id: 'open', name: 'Clean open strings', how: 'Open strings at 90%+', href: '#coach/open-strings', done: () => bestAt('open-strings', 90) },
      { id: 'fingers', name: 'Four fingers', how: '1-2-3-4 on string 6 at 90%+', href: '#coach/chromatic-6', done: () => bestAt('chromatic-6', 90) },
      { id: 'first3', name: 'First chords', how: 'Em, Am and D ring clean', href: '#chords/Em', done: () => ['Em', 'Am', 'D'].every(chordClean) },
    ],
  },
  {
    name: 'Rhythm',
    skills: [
      { id: 'warm', name: 'Full warm-up in time', how: '1-2-3-4 all strings, 90%+ with click at 70 BPM', href: '#coach/chromatic-all', done: () => bestAt('chromatic-all', 90, 70) },
      { id: 'open7', name: 'All 7 open chords', how: 'Em Am D G C E A ring clean', href: '#chords/G', done: () => ['Em', 'Am', 'D', 'G', 'C', 'E', 'A'].every(chordClean) },
      { id: 'barre', name: 'Barre chords', how: 'F and Bm ring clean', href: '#chords/F', done: () => ['F', 'Bm'].every(chordClean) },
    ],
  },
  {
    name: 'Lead',
    skills: [
      { id: 'penta', name: 'Pentatonic shape 1', how: 'Scale up at 90%+', href: '#coach/penta-up', done: () => bestAt('penta-up', 90) },
      { id: 'pentatime', name: 'Pentatonic in time', how: 'Scale up 90%+ with click at 80 BPM', href: '#coach/penta-up', done: () => bestAt('penta-up', 90, 80) },
      { id: 'pentaud', name: 'Up and back down', how: 'Up and down at 90%+', href: '#coach/penta-updown', done: () => bestAt('penta-updown', 90) },
    ],
  },
  {
    name: 'Fretboard',
    skills: [
      { id: 'nat6', name: 'String 6 notes', how: 'Natural notes on string 6 at 90%+', href: '#coach/naturals-6', done: () => bestAt('naturals-6', 90) },
      { id: 'finder', name: 'Note finder', how: 'Quiz score 90%+', href: '#coach/note-finder', done: () => bestAt('note-finder', 90) },
    ],
  },
  {
    name: 'Your sound',
    skills: [{ id: 'rnb', name: 'R&B chords', how: 'Cmaj7, Am7 and Dm7 ring clean', href: '#chords/Cmaj7', done: () => ['Cmaj7', 'Am7', 'Dm7'].every(chordClean) }],
  },
];

function Recorder() {
  const [recs, setRecs] = useState<Recording[]>([]);
  const [left, setLeft] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const mr = useRef<MediaRecorder | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (mr.current?.state === 'recording') mr.current.stop();
    };
  }, []);
  const urls = useRef(new Map<number, string>());

  const refresh = () => void listRecordings().then(setRecs);
  useEffect(() => {
    refresh();
    const u = urls.current;
    return () => u.forEach((x) => URL.revokeObjectURL(x));
  }, []);
  const url = (r: Recording) => {
    if (!urls.current.has(r.id)) urls.current.set(r.id, URL.createObjectURL(r.blob));
    return urls.current.get(r.id)!;
  };

  const record = async () => {
    setErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const t0 = Date.now();
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        await saveRecording({ at: Date.now(), seconds: Math.round((Date.now() - t0) / 1000), label: `Check-in ${new Date().toLocaleDateString([], { month: 'short', day: 'numeric' })}`, blob });
        refresh();
        setLeft(0);
      };
      rec.start();
      mr.current = rec;
      let s = 30;
      setLeft(s);
      const iv = window.setInterval(() => {
        if (!alive.current) { window.clearInterval(iv); if (rec.state === 'recording') rec.stop(); return; }
        s -= 1;
        setLeft(s);
        if (s <= 0 || rec.state !== 'recording') {
          window.clearInterval(iv);
          if (rec.state === 'recording') rec.stop();
        }
      }, 1000);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setErr(/denied|NotAllowed/i.test(m) ? 'Microphone access was blocked.' : `Couldn't record: ${m}`);
    }
  };

  const first = recs[0];
  const latest = recs.length > 1 ? recs[recs.length - 1] : null;
  return (
    <section className="panel rec">
      <h2>Before and after</h2>
      <p className="blurb">Record 30 seconds of your best playing once a week. Months from now, play Day 1 next to today and hear how far you've come.</p>
      {left > 0 ? (
        <button type="button" className="btn red" onClick={() => mr.current?.stop()}>Stop · {left}s left</button>
      ) : (
        <button type="button" className="btn red" onClick={record}>Record a 30-second check-in</button>
      )}
      {err && <p className="err">{err}</p>}
      {first && (
        <div className="ba">
          <div><span className="tag">First</span><b>{new Date(first.at).toLocaleDateString()}</b><audio controls src={url(first)} /></div>
          {latest && <div><span className="tag new">Latest</span><b>{new Date(latest.at).toLocaleDateString()}</b><audio controls src={url(latest)} /></div>}
        </div>
      )}
      {recs.length > 2 && (
        <details>
          <summary>All {recs.length} check-ins</summary>
          <ul className="reclist">
            {recs.map((r) => (
              <li key={r.id}>
                <span>{r.label} · {r.seconds}s</span>
                <audio controls src={url(r)} />
                <button type="button" className="link" onClick={() => void deleteRecording(r.id).then(refresh)}>Delete</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export default function Progress({ onSoundCheck }: { onSoundCheck: () => void }) {
  const [, setV] = useState(0);
  useEffect(() => subscribe(() => setV((x) => x + 1)), []);
  const d = load();
  const days = lastNDays(7);
  const maxMin = Math.max(15, ...days.map((x) => x.minutes));
  const weekMin = days.reduce((a, x) => a + x.minutes, 0);
  const exSessions = d.sessions.filter((s) => s.kind === 'exercise');
  const withData = EXERCISES.filter((e) => exSessions.some((s) => s.id === e.id));
  const [exId, setExId] = useState<string>(withData[0]?.id ?? 'penta-up');
  const trend = exSessions.filter((s) => s.id === exId).slice(0, 12).reverse();
  const allSkills = TIERS.flatMap((t) => t.skills);
  const doneCount = allSkills.filter((s) => s.done()).length;
  let nextMarked = false;

  return (
    <div className="progress">
      <h1 className="sr-only">Your progress</h1>
      <div className="p-stats">
        <div><b>{streak()}</b><span>day streak</span></div>
        <div><b>{weekMin}</b><span>min this week</span></div>
        <div><b>{d.sessions.length}</b><span>sessions</span></div>
        <div><b>{doneCount}/{allSkills.length}</b><span>skills</span></div>
      </div>

      <section className="panel">
        <h2>Practice this week</h2>
        <div className="week">
          {days.map((x) => (
            <div key={x.key} className="wk">
              <div className="wbar"><i style={{ height: `${(x.minutes / maxMin) * 100}%` }} className={x.minutes >= 15 ? 'full' : ''} /></div>
              <b>{x.minutes || ''}</b>
              <span>{x.label}</span>
            </div>
          ))}
        </div>
        <p className="fine">Full bars = 15 minutes or more.</p>
      </section>

      <section className="panel">
        <h2>Skill tree</h2>
        <p className="blurb">Skills unlock when the coach measures you hitting the target. No honor system.</p>
        <div className="tree">
          {TIERS.map((t) => (
            <div key={t.name} className="tier">
              <h3>{t.name}</h3>
              <div className="nodes">
                {t.skills.map((s) => {
                  const done = s.done();
                  const isNext = !done && !nextMarked;
                  if (isNext) nextMarked = true;
                  return (
                    s.id === 'sound' ? (
                      <button key={s.id} type="button" onClick={onSoundCheck} className={`node ${done ? 'done' : isNext ? 'next' : ''}`}>
                        <i aria-hidden="true">{done ? '✓' : isNext ? '→' : ''}</i>
                        <b>{s.name}</b>
                        <span>{s.how}</span>
                      </button>
                    ) : (
                      <a key={s.id} href={s.href} className={`node ${done ? 'done' : isNext ? 'next' : ''}`}>
                        <i aria-hidden="true">{done ? '✓' : isNext ? '→' : ''}</i>
                        <b>{s.name}</b>
                        <span>{s.how}</span>
                      </a>
                    )
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Accuracy over time</h2>
        {withData.length === 0 ? (
          <p className="blurb">Finish an exercise in the Coach and your scores show up here.</p>
        ) : (
          <>
            <select value={exId} onChange={(e) => setExId(e.target.value)} aria-label="Exercise">
              {withData.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
            <svg viewBox="0 0 600 180" className="trend" role="img" aria-label="Accuracy trend">
              {[0, 50, 90, 100].map((y) => (
                <g key={y}>
                  <line x1="40" x2="590" y1={160 - y * 1.4} y2={160 - y * 1.4} stroke={y === 90 ? '#2fbf71' : 'var(--line)'} strokeDasharray={y === 90 ? '5 5' : undefined} />
                  <text x="32" y={164 - y * 1.4} textAnchor="end" fontSize="12" fill="var(--soft)">{y}%</text>
                </g>
              ))}
              {trend.length > 1 && (
                <polyline fill="none" stroke="#d8332a" strokeWidth="3" points={trend.map((s, i) => `${40 + (i * 550) / Math.max(1, trend.length - 1)},${160 - s.accuracy * 1.4}`).join(' ')} />
              )}
              {trend.map((s, i) => (
                <circle key={i} cx={40 + (i * 550) / Math.max(1, trend.length - 1)} cy={160 - s.accuracy * 1.4} r="5" fill="#d8332a" />
              ))}
            </svg>
            <p className="fine">Dashed green line = 90%, the target to unlock skills and raise the tempo.</p>
          </>
        )}
      </section>

      <Recorder />

      <section className="panel">
        <h2>Settings</h2>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onSoundCheck}>Redo sound check</button>
        </div>
        <p className="fine">Everything is saved on this device only. Nothing you play is uploaded.</p>
      </section>
    </div>
  );
}
