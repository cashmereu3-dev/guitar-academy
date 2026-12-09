import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Listener, NoteTracker, type NoteEvent } from '../audio/listener';
import { audioCtx, click, freqToMidiFloat, midiName, pluck, STRING_NAME } from '../audio/guitar';
import { EXERCISES, buildTargets, type Exercise, type Target } from './exercises';
import { grade, summarize, type Verdict } from './grader';
import Fretboard from './Fretboard';
import { addPracticeSeconds, addSession, getSettings, getTempo, goodRuns, load, recordTempoRun, subscribe } from '../lib/store';

type Mode = 'follow' | 'tempo';
type Phase = 'idle' | 'ready' | 'countin' | 'running' | 'done';
/** Seconds to get both hands on the guitar after pressing Start. */
const READY_SECONDS = 5;
const COUNT_IN = 8; // two bars of clicks

function initialExercise(id?: string): Exercise {
  const m = location.hash.match(/coach\/([\w-]+)/);
  return EXERCISES.find((e) => e.id === (id ?? m?.[1])) ?? EXERCISES[0];
}

function useStoreVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => subscribe(() => setV((x) => x + 1)), []);
  return v;
}

function useNarrow(): boolean {
  const q = '(max-width: 600px)';
  const [n, setN] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setN(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return n;
}

export default function Coach({ exerciseId }: { exerciseId?: string }) {
  const narrow = useNarrow();
  useStoreVersion();
  const [ex, setEx] = useState<Exercise>(() => initialExercise(exerciseId));
  const [targets, setTargets] = useState<Target[]>(() => buildTargets(initialExercise(exerciseId)));
  const [idx, setIdx] = useState(0);
  const [verdicts, setVerdicts] = useState<Verdict[]>([]);
  const [last, setLast] = useState<Verdict | null>(null);
  const [mode, setMode] = useState<Mode>('follow');
  const [bpm, setBpm] = useState(() => { const e = initialExercise(exerciseId); return getTempo(e.id, e.bpm); });
  const [toast, setToast] = useState<string | null>(null);
  const micStart = useRef(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [listening, setListening] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [live, setLive] = useState<{ note: string; cents: number } | null>(null);
  const [level, setLevel] = useState(0);
  const [beat, setBeat] = useState(-1);
  const [ready, setReady] = useState(0);
  
  const listener = useRef<Listener | null>(null);
  const tracker = useRef<NoteTracker | null>(null);
  const st = useRef({ idx: 0, targets, verdicts: [] as Verdict[], mode, phase, start: 0, beatSec: 1, tried: false });
  const timers = useRef<number[]>([]);
  const ringing = useRef({ midi: -100, t: -100 });

  st.current.targets = targets;
  st.current.mode = mode;

  const clickBus = useRef<GainNode | null>(null);
  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    // silence any metronome clicks already scheduled for this run
    try { clickBus.current?.disconnect(); } catch { /* already disconnected */ }
    clickBus.current = null;
  };

  const flushTime = () => {
    if (!listener.current) return;
    const now = performance.now();
    addPracticeSeconds(Math.round((now - micStart.current) / 1000));
    micStart.current = now;
  };

  const finish = useCallback((vs: Verdict[]) => {
    st.current.phase = 'done';
    setPhase('done');
    clearTimers();
    setBeat(-1);
    flushTime();
    const s = summarize(st.current.targets, vs);
    const tempo = st.current.mode === 'tempo';
    addSession({ at: Date.now(), kind: 'exercise', id: ex.id, title: ex.title, mode: tempo ? 'tempo' : 'follow', accuracy: s.accuracy, bpm: tempo ? bpm : null, timing: s.avgAbsTiming, seconds: Math.round(vs.length * (60 / bpm)) });
    if (tempo) {
      const up = recordTempoRun(ex.id, bpm, s.accuracy);
      if (up) {
        setBpm(up);
        setToast(`3 clean runs in a row — tempo raised to ${up} BPM`);
      } else if (s.accuracy >= 90) {
        setToast(`Clean run ${goodRuns(ex.id)} of 3 at ${bpm} BPM`);
      }
    }
  }, [ex, bpm]);

  const record = useCallback((i: number, v: Verdict, advance: boolean) => {
    const s = st.current;
    s.verdicts = [...s.verdicts];
    s.verdicts[i] = v;
    setVerdicts(s.verdicts);
    setLast(v);
    if (advance) {
      s.idx = i + 1;
      s.tried = false;
      setIdx(i + 1);
      if (s.idx >= s.targets.length) finish(s.verdicts);
    }
  }, [finish]);

  const onNote = useCallback((n: NoteEvent) => {
    const s = st.current;
    setLive({ note: midiName(n.midi), cents: n.cents });
    if (s.phase !== 'running' && !(s.mode === 'tempo' && s.phase === 'countin')) return;
    if (s.mode === 'follow') {
      const tg = s.targets[s.idx];
      if (!tg) return;
      // the string you just got right is still ringing: don't count it against the next note
      if (n.midi % 12 === ringing.current.midi % 12 && n.midi % 12 !== tg.midi % 12 && n.t - ringing.current.t < 2.5) return;
      const v = grade(tg, n.midi, n.cents);
      const pitchOk = v.status === 'correct' || v.status === 'sharp' || v.status === 'flat';
      if (!s.tried) {
        s.tried = true;
        if (pitchOk) ringing.current = { midi: n.midi, t: n.t };
        record(s.idx, v, pitchOk);
      } else {
        setLast(v);
        if (pitchOk) {
          ringing.current = { midi: n.midi, t: n.t };
          s.idx += 1;
          s.tried = false;
          setIdx(s.idx);
          if (s.idx >= s.targets.length) finish(s.verdicts);
        }
      }
    } else {
      const k = Math.round((n.t - s.start) / s.beatSec);
      if (k < 0 || k >= s.targets.length || s.verdicts[k]) return;
      const v = grade(s.targets[k], n.midi, n.cents);
      v.timingMs = Math.round((n.t - (s.start + k * s.beatSec)) * 1000);
      if (Math.abs(v.timingMs) > s.beatSec * 450) return;
      record(k, v, false);
      s.idx = k + 1;
      setIdx(k + 1);
    }
  }, [record, finish]);


  useEffect(() => {
    const onHide = () => flushTime();
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onHide);
      flushTime();
      listener.current?.stop();
      clearTimers();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const ensureListening = async (): Promise<boolean> => {
    if (listener.current?.running) return true;
    setErr(null);
    const l = new Listener();
    const tr = new NoteTracker(onNote);
    tr.floor = getSettings().noiseFloor;
    let peak = 0;
    l.onFrame = (f) => {
      tr.push(f);
      peak = Math.max(f.rms, peak * 0.85);
      setLevel(Math.min(100, Math.round(peak * 400)));
      if (f.freq > 0 && f.conf > 0.75 && f.rms > 0.005) {
        const mf = freqToMidiFloat(f.freq);
        const m = Math.round(mf);
        setLive({ note: midiName(m), cents: Math.round((mf - m) * 100) });
      }
    };
    try {
      await l.start();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(
        /denied|NotAllowed/i.test(msg)
          ? 'Microphone access was blocked. Allow the mic for this site in your browser settings, then try again.'
          : `Couldn't start the microphone: ${msg}`,
      );
      return false;
    }
    listener.current = l;
    tracker.current = tr;
    micStart.current = performance.now();
    setListening(true);
    return true;
  };

  const reset = (e: Exercise = ex, keepTargets = false) => {
    clearTimers();
    const tg = keepTargets ? targets : buildTargets(e);
    setTargets(tg);
    st.current = { ...st.current, idx: 0, targets: tg, verdicts: [], phase: 'idle', tried: false };
    tracker.current?.reset();
    setIdx(0);
    setVerdicts([]);
    setLast(null);
    setPhase('idle');
    setBeat(-1);
  };

  const pickExercise = (e: Exercise) => {
    setEx(e);
    setBpm(getTempo(e.id, e.bpm));
    setToast(null);
    window.history.replaceState(null, '', `#coach/${e.id}`);
    reset(e);
  };

  const start = async () => {
    setToast(null);
    reset(ex, true);
    if (!(await ensureListening())) return;
    const c = audioCtx();
    if (!c) return;
    // give the player time to put the phone down and get both hands on the guitar
    const run = st.current;
    run.phase = 'ready';
    setPhase('ready');
    for (let k = READY_SECONDS; k > 0; k--) {
      setReady(k);
      await new Promise((r) => { timers.current.push(window.setTimeout(r, 1000)); });
      if (st.current !== run || run.phase !== 'ready') return;
    }
    setReady(0);
    tracker.current?.reset();
    if (mode === 'follow') {
      st.current.phase = 'running';
      setPhase('running');
      return;
    }
    const beatSec = 60 / bpm;
    const t0 = c.currentTime + 0.25;
    const start = t0 + COUNT_IN * beatSec;
    st.current.beatSec = beatSec;
    st.current.start = start;
    st.current.phase = 'countin';
    setPhase('countin');
    const n = targets.length;
    const bus = c.createGain();
    bus.connect(c.destination);
    clickBus.current = bus;
    for (let i = -COUNT_IN; i < n; i++) {
      const tt = start + i * beatSec;
      click(tt, i < 0 ? (i + COUNT_IN) % 4 === 0 : i % 4 === 0, bus);
      const delay = Math.max(0, (tt - c.currentTime) * 1000);
      timers.current.push(
        window.setTimeout(() => {
          setBeat(i);
          if (i === 0) {
            st.current.phase = 'running';
            setPhase('running');
          }
        }, delay),
      );
      // mark a note as missed once its window has passed with nothing heard
      if (i >= 0) {
        timers.current.push(
          window.setTimeout(() => {
            const s = st.current;
            if (!s.verdicts[i]) {
              record(i, { status: 'wrong', played: -1, cents: 0, headline: 'Missed note', detail: `Nothing heard for ${midiName(s.targets[i].midi)} on beat ${i + 1}. Keep going with the click.` }, false);
            }
            if (i === n - 1) finish(st.current.verdicts);
          }, delay + beatSec * 500),
        );
      }
    }
  };

  const hear = () => {
    const c = audioCtx();
    if (!c) return;
    let t = c.currentTime + 0.05;
    const step = Math.min(0.6, 60 / bpm);
    targets.slice(0, 24).forEach((tg) => {
      pluck(tg.midi, t);
      t += step;
    });
  };

  const target = phase === 'done' ? null : targets[Math.min(idx, targets.length - 1)] ?? null;
  const summary = useMemo(() => (phase === 'done' ? summarize(targets, verdicts) : null), [phase, targets, verdicts]);
  const tone = last ? (last.status === 'correct' ? 'ok' : last.status === 'wrong' || last.status === 'octave' ? 'bad' : 'warn') : '';

  return (
    <div className="coach">
      <aside className="ex-list" aria-label="Exercises">
        <h2>Exercises</h2>
        {EXERCISES.map((e) => (
          <button key={e.id} type="button" className={`ex ${e.id === ex.id ? 'on' : ''}`} onClick={() => pickExercise(e)}>
            <span className="ex-phase">{e.phase}</span>
            <span className="ex-title">{e.title}</span>
          </button>
        ))}
        {(() => {
          const recent = load().sessions.filter((s) => s.kind === 'exercise').slice(0, 5);
          return recent.length > 0 && (
            <div className="hist">
              <h3>Recent sessions</h3>
              <ul>
                {recent.map((h, i) => (
                  <li key={i}>
                    <span>{h.title}</span>
                    <b className={h.accuracy >= 90 ? 'g' : h.accuracy >= 70 ? 'y' : 'r'}>{h.accuracy}%</b>
                    <small>
                      {new Date(h.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      {h.bpm ? ` · ${h.bpm} BPM` : ''}
                      {h.timing !== null ? ` · ±${h.timing} ms` : ''}
                    </small>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}
      </aside>

      <section className="stage-main">
        <div className="ex-head">
          <div>
            <p className="kicker">{ex.phase}</p>
            <h1>{ex.title}</h1>
            <p className="blurb">{ex.blurb}</p>
          </div>
          <div className="controls">
            <div className="seg" role="radiogroup" aria-label="Practice mode">
              <button type="button" role="radio" aria-checked={mode === 'follow'} className={mode === 'follow' ? 'on' : ''} onClick={() => { setMode('follow'); reset(ex, true); }}>
                Follow me
              </button>
              <button type="button" role="radio" aria-checked={mode === 'tempo'} className={mode === 'tempo' ? 'on' : ''} onClick={() => { setMode('tempo'); reset(ex, true); }}>
                With click
              </button>
            </div>
            {mode === 'tempo' && (
              <label className="bpm">
                <span>{bpm} BPM <small>· {goodRuns(ex.id)}/3 clean runs to go faster</small></span>
                <input type="range" min={40} max={160} step={5} value={bpm} onChange={(e) => setBpm(+e.target.value)} disabled={phase === 'countin' || phase === 'running'} />
              </label>
            )}
          </div>
        </div>

        {err && <p className="err" role="alert">{err}</p>}
        {toast && <p className="toast" role="status">{toast}</p>}

        <div className="board">
          <div className="now">
            {phase === 'done' ? (
              <>
                <p className="now-label">Session complete</p>
                <p className="now-note"><b>{summary?.accuracy ?? 0}%</b><span>{summary?.correct}/{summary?.total} clean notes</span></p>
              </>
            ) : (
              <>
                <p className={`now-label${phase === 'ready' ? ' ready' : ''}`}>{phase === 'ready' ? `Hands on the guitar… ${ready}` : phase === 'countin' ? `Count-in… ${beat < -4 ? `${beat + 9} (next bar: play)` : beat + 5}` : `Play note ${Math.min(idx + 1, targets.length)} of ${targets.length}`}</p>
                {target && (
                  <p className="now-note">
                    <b>{midiName(target.midi)}</b>
                    <span>
                      {target.fret === 0 ? `open ${STRING_NAME[target.string]} string` : `string ${target.string} · fret ${target.fret} · finger ${target.finger}`}
                    </span>
                  </p>
                )}
              </>
            )}
          </div>
          <div className="ear">
            <div className="meter" role="meter" aria-label="Input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level)}><i style={{ width: `${level}%` }} /></div>
            <p className="heard">
              {listening ? (live ? <>Hearing <b>{live.note}</b> <span>{live.cents > 0 ? '+' : ''}{live.cents}¢</span></> : 'Listening… play a note') : 'Mic off'}
            </p>
          </div>
        </div>

        <div className="fig fb-wrap">
          {(() => {
            const f = target?.fret ?? 5;
            const lo = narrow ? Math.max(0, Math.min(f - 3, 12 - 6)) : 0;
            return <Fretboard target={target} played={last && last.played >= 0 ? last.played : null} playedOk={last?.status === 'correct'} minFret={lo} maxFret={narrow ? lo + 6 : 12} />;
          })()}
        </div>

        <div className={`verdict ${tone}`} aria-live="polite">
          {last ? (
            <>
              <b>{last.headline}{typeof last.timingMs === 'number' && last.played >= 0 ? ` · ${Math.abs(last.timingMs) <= 40 ? 'on time' : last.timingMs < 0 ? `${-last.timingMs} ms early` : `${last.timingMs} ms late`}` : ''}</b>
              <span>{last.detail}</span>
            </>
          ) : (
            <span>{phase === 'idle' ? 'Press Start, get your hands ready during the 5-second countdown, then play the red note. The coach tells you if it was right, and why if it wasn’t.' : 'Waiting for your first note…'}</span>
          )}
        </div>

        <ol className="dots" aria-label="Progress through the exercise">
          {targets.map((tg, i) => {
            const v = verdicts[i];
            const cls = v ? (v.status === 'correct' ? 'ok' : v.status === 'wrong' || v.status === 'octave' ? 'bad' : 'warn') : i === idx && phase !== 'done' ? 'cur' : '';
            return <li key={i} className={cls} title={`${midiName(tg.midi)} · string ${tg.string} fret ${tg.fret}`}>{midiName(tg.midi)}</li>;
          })}
        </ol>

        <div className="actions">
          {phase === 'idle' || phase === 'done' ? (
            <button type="button" className="btn red" onClick={start}>{phase === 'done' ? 'Run it again' : listening ? 'Start' : 'Start (turn on mic)'}</button>
          ) : (
            <button type="button" className="btn red" onClick={() => reset(ex, true)}>Stop</button>
          )}
          <button type="button" className="btn ghost" onClick={hear}>Hear how it sounds</button>
          {ex.random && phase !== 'running' && (
            <button type="button" className="btn ghost" onClick={() => reset(ex)}>New questions</button>
          )}
        </div>

        {summary && (
          <div className="summary">
            <div className="ring" style={{ ['--p' as string]: summary.accuracy }}>
              <b>{summary.accuracy}%</b>
              <span>accuracy</span>
            </div>
            <div className="sum-body">
              <h3>Coach notes</h3>
              <ul>{summary.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              <div className="stats">
                <span><b>{summary.correct}/{summary.total}</b> clean notes</span>
                <span><b>{summary.inTune}%</b> in tune</span>
                {summary.avgAbsTiming !== null && <span><b>±{summary.avgAbsTiming} ms</b> timing</span>}
              </div>
              {summary.missed.length > 0 && (
                <p className="missed">Work on: {summary.missed.map((m) => `${m.label}${m.count > 1 ? ` (×${m.count})` : ''}`).join(' · ')}</p>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
