import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Listener, NoteTracker, type NoteEvent } from '../audio/listener';
import { audioCtx, click, freqToMidiFloat, midiName, STRING_NAME } from '../audio/guitar';
import { summarize, type Verdict } from './grader';
import Fretboard from './Fretboard';
import ChordDiagram from './ChordDiagram';
import SongTab from './SongTab';
import { addPracticeSeconds, addSession, best, getSettings, load } from '../lib/store';
import { Paywall } from './Account';
import { isPremium, useAccount } from '../lib/account';
import { buildSongTargets, chromaOf, gradeSong, gradeStrum, loadLibrary, onTheWay, PHASE_NAMES, rank, type Library, type Song, type SongTarget } from './songData';

type Mode = 'follow' | 'click' | 'band';
type Phase = 'idle' | 'ready' | 'loading' | 'countin' | 'running' | 'done';
/** Seconds to get both hands on the guitar after pressing Start. */
const READY_SECONDS = 5;
const SPEEDS = [0.5, 0.75, 1];
const bandCache = new Map<string, AudioBuffer>();

const missed = (tg: SongTarget): Verdict => ({
  status: 'wrong', played: -1, cents: 0, headline: 'Missed',
  detail: `Nothing heard for ${tg.chord ? `the ${tg.chordName} strum` : `${midiName(tg.goal[0])} (string ${tg.string}, fret ${tg.fret})`}. Keep going with the music.`,
});

function markOf(v: Verdict | undefined): 'ok' | 'warn' | 'bad' | undefined {
  if (!v) return undefined;
  return v.status === 'correct' ? 'ok' : v.status === 'sharp' || v.status === 'flat' ? 'warn' : 'bad';
}

export default function Songs({ songId }: { songId?: string }) {
  const acct = useAccount();
  const premium = isPremium(acct);
  const [lib, setLib] = useState<Library | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [song, setSong] = useState<Song | null>(null);
  const [phaseNo, setPhaseNo] = useState(1);
  const [lessonId, setLessonId] = useState('1.1');
  const [mode, setMode] = useState<Mode>('follow');
  const [speed, setSpeed] = useState(0.75);
  const [targets, setTargets] = useState<SongTarget[]>([]);
  const [verdicts, setVerdicts] = useState<(Verdict | undefined)[]>([]);
  const [idx, setIdx] = useState(0);
  const [last, setLast] = useState<Verdict | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [ready, setReady] = useState(0);
  const ringing = useRef({ midi: -100, t: -100 });
  const [cursor, setCursor] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [live, setLive] = useState<{ note: string; cents: number } | null>(null);
  const [level, setLevel] = useState(0);
  const [preview, setPreview] = useState(false);

  const listener = useRef<Listener | null>(null);
  const tracker = useRef<NoteTracker | null>(null);
  const timers = useRef<number[]>([]);
  const raf = useRef(0);
  const bus = useRef<GainNode | null>(null);
  const previewEl = useRef<HTMLAudioElement | null>(null);
  const micStart = useRef(0);
  const lastRms = useRef(0);
  const st = useRef({ phase: 'idle' as Phase, mode: 'follow' as Mode, targets: [] as SongTarget[], verdicts: [] as (Verdict | undefined)[], idx: 0, tried: false, start: 0, spb: 1, wins: [] as number[], song: null as Song | null, started: 0 });

  /* ---------- load library ---------- */
  useEffect(() => {
    let alive = true;
    loadLibrary().then((d) => {
      if (!alive) return;
      setLib(d);
      const first = d.songs.find((s) => s.id === songId) ?? d.songs[0];
      pick(first, d);
    }).catch((e) => setLoadErr(`Couldn't load the song library (${e instanceof Error ? e.message : e}). Check your connection and reload.`));
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const clearRun = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    cancelAnimationFrame(raf.current);
    try { bus.current?.disconnect(); } catch { /* already gone */ }
    bus.current = null;
  };

  const flushTime = () => {
    if (!listener.current) return;
    const now = performance.now();
    addPracticeSeconds(Math.round((now - micStart.current) / 1000));
    micStart.current = now;
  };

  useEffect(() => () => { clearRun(); flushTime(); listener.current?.stop(); previewEl.current?.pause(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = (s: Song | null = song, m: Mode = mode) => {
    clearRun();
    const tg = s ? buildSongTargets(s, m === 'follow') : [];
    st.current = { ...st.current, phase: 'idle', mode: m, targets: tg, verdicts: [], idx: 0, tried: false, song: s };
    tracker.current?.reset();
    setTargets(tg);
    setVerdicts([]);
    setIdx(0);
    setLast(null);
    setPhase('idle');
    setCursor(null);
  };

  function pick(s: Song, d: Library | null = lib) {
    previewEl.current?.pause();
    setPreview(false);
    setSong(s);
    setLessonId(s.lesson);
    const l = d?.lessons.find((x) => x.id === s.lesson);
    if (l) setPhaseNo(l.phase);
    window.history.replaceState(null, '', `#songs/${s.id}`);
    reset(s, mode);
  }

  /* ---------- finishing and recording ---------- */
  const finish = useCallback(() => {
    const s = st.current;
    if (s.phase === 'done') return;
    clearRun();
    s.phase = 'done';
    setPhase('done');
    setCursor(null);
    flushTime();
    const vs = s.targets.map((tg, i) => s.verdicts[i] ?? missed(tg));
    s.verdicts = vs;
    setVerdicts(vs);
    const sum = summarize(s.targets, vs);
    if (s.song) {
      addSession({
        at: Date.now(), kind: 'song', id: s.song.id, title: s.song.title, mode: s.mode === 'follow' ? 'follow' : s.mode === 'band' ? 'band' : 'tempo',
        accuracy: sum.accuracy, bpm: s.mode === 'follow' ? null : Math.round(60 / s.spb), timing: sum.avgAbsTiming, seconds: Math.round((performance.now() - s.started) / 1000),
      });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const record = (i: number, v: Verdict) => {
    const s = st.current;
    s.verdicts = [...s.verdicts];
    s.verdicts[i] = v;
    setVerdicts(s.verdicts);
    setLast(v);
  };

  /* ---------- hearing notes ---------- */
  const onNote = useCallback((n: NoteEvent) => {
    const s = st.current;
    setLive({ note: midiName(n.midi), cents: n.cents });
    if (s.phase !== 'running') return;
    if (s.mode === 'follow') {
      const tg = s.targets[s.idx];
      if (!tg || tg.chord) return;
      // the note you just got right is still ringing: don't count it against the next one
      if (n.midi % 12 === ringing.current.midi % 12 && !tg.goal.some((g) => g % 12 === n.midi % 12) && n.t - ringing.current.t < 2.5) return;
      const v = gradeSong(tg, n.midi, n.cents);
      if (onTheWay(tg, n.midi)) { setLast(v); return; }
      const ok = rank(v) >= 2;
      if (!s.tried) { s.tried = true; record(s.idx, v); } else setLast(v);
      if (ok) {
        ringing.current = { midi: n.midi, t: n.t };
        s.idx += 1;
        s.tried = false;
        setIdx(s.idx);
        if (s.idx >= s.targets.length) finish();
      }
      return;
    }
    // timed: match to the nearest target whose window contains this note
    const c = audioCtx();
    const lat = c ? (c.outputLatency || 0) + (c.baseLatency || 0) : 0;
    const t = n.t - lat;
    let bi = -1, bd = Infinity;
    s.targets.forEach((tg, i) => {
      const exp = s.start + tg.beat * s.spb;
      const d = Math.abs(t - exp);
      if (!tg.chord && d <= s.wins[i] && d < bd && rank(s.verdicts[i]) < 3) { bi = i; bd = d; }
    });
    if (bi < 0) return;
    const tg = s.targets[bi];
    const v = gradeSong(tg, n.midi, n.cents);
    v.timingMs = Math.round((t - (s.start + tg.beat * s.spb)) * 1000);
    if (rank(v) > rank(s.verdicts[bi])) record(bi, v);
  }, [finish]);

  /* ---------- hearing strums (chord targets) ---------- */
  const onStrum = useCallback((t0: number, chroma: number[]) => {
    const s = st.current;
    if (s.phase !== 'running') return;
    if (s.mode === 'follow') {
      const tg = s.targets[s.idx];
      if (!tg || !tg.chord) return;
      const v = gradeStrum(tg, chroma);
      if (!s.tried) { s.tried = true; record(s.idx, v); } else setLast(v);
      if (rank(v) >= 2) {
        s.idx += 1;
        s.tried = false;
        setIdx(s.idx);
        if (s.idx >= s.targets.length) finish();
      }
      return;
    }
    const c = audioCtx();
    const t = t0 - (c ? (c.outputLatency || 0) + (c.baseLatency || 0) : 0);
    let bi = -1, bd = Infinity;
    s.targets.forEach((tg, i) => {
      const d = Math.abs(t - (s.start + tg.beat * s.spb));
      if (tg.chord && d <= s.wins[i] && d < bd && rank(s.verdicts[i]) < 3) { bi = i; bd = d; }
    });
    if (bi < 0) return;
    const v = gradeStrum(s.targets[bi], chroma);
    v.timingMs = Math.round((t - (s.start + s.targets[bi].beat * s.spb)) * 1000);
    if (rank(v) > rank(s.verdicts[bi])) record(bi, v);
  }, [finish]);

  const ensureListening = async (): Promise<boolean> => {
    if (listener.current?.running) return true;
    setErr(null);
    const l = new Listener();
    const tr = new NoteTracker(onNote);
    tr.floor = getSettings().noiseFloor;
    let peak = 0;
    const on = { smooth: 0, last: -1 };
    l.onFrame = (f) => {
      tr.push(f);
      lastRms.current = f.rms;
      // strum onsets: read a short spectrum ~200 ms after each attack
      const attack = f.rms > Math.max(0.01, Math.min(tr.floor, 0.008) * 3, on.smooth * 1.5) && f.t - on.last > 0.12;
      on.smooth = on.smooth * 0.8 + f.rms * 0.2;
      if (attack) {
        on.last = f.t;
        const t0 = f.t;
        window.setTimeout(() => {
          const c = audioCtx();
          if (l.chroma && c) onStrum(t0, chromaOf(l.chroma, c.sampleRate));
        }, 200);
      }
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
      setErr(/denied|NotAllowed/i.test(msg) ? 'Microphone access was blocked. Allow the mic for this site in your browser settings, then try again.' : `Couldn't start the microphone: ${msg}`);
      return false;
    }
    listener.current = l;
    tracker.current = tr;
    micStart.current = performance.now();
    setListening(true);
    return true;
  };

  const getBand = async (s: Song): Promise<AudioBuffer> => {
    const hit = bandCache.get(s.id);
    if (hit) return hit;
    const c = audioCtx()!;
    const r = await fetch(`songs/audio/${s.id}-band.mp3`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const buf = await c.decodeAudioData(await r.arrayBuffer());
    bandCache.set(s.id, buf);
    return buf;
  };

  /* ---------- start ---------- */
  const start = async () => {
    if (!song) return;
    previewEl.current?.pause();
    setPreview(false);
    reset(song, mode);
    if (!(await ensureListening())) return;
    const c = audioCtx();
    if (!c) return;
    const s = st.current;
    // give the player time to put the phone down and get both hands on the guitar
    s.phase = 'ready';
    setPhase('ready');
    for (let k = READY_SECONDS; k > 0; k--) {
      setReady(k);
      await new Promise((r) => { timers.current.push(window.setTimeout(r, 1000)); });
      if (st.current !== s || s.phase !== 'ready') return;
    }
    setReady(0);
    tracker.current?.reset();
    s.started = performance.now();
    if (mode === 'follow') {
      s.phase = 'running';
      setPhase('running');
      return;
    }
    const rate = mode === 'band' ? 1 : speed;
    const spb = 60 / (song.bpm * rate);
    const bpb = song.beats_per_bar;
    let t0: number;
    const out = c.createGain();
    out.connect(c.destination);
    bus.current = out;
    if (mode === 'band') {
      setPhase('loading');
      let buf: AudioBuffer;
      try { buf = await getBand(song); } catch (e) {
        setErr(`Couldn't load the backing track (${e instanceof Error ? e.message : e}).`);
        setPhase('idle');
        return;
      }
      if (st.current.song?.id !== song.id) return;
      t0 = c.currentTime + 0.3;
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(out);
      src.start(t0);
    } else {
      t0 = c.currentTime + 0.3;
      const beats = bpb * (song.chords.length + 2);
      for (let k = 0; k < beats; k++) click(t0 + k * spb, k % bpb === 0, out);
    }
    const startT = t0 + 2 * bpb * spb; // after a two-bar count-in
    s.start = startT;
    s.spb = spb;
    s.wins = s.targets.map((tg, i) => {
      const prev = i > 0 ? tg.beat - s.targets[i - 1].beat : 4;
      const next = i < s.targets.length - 1 ? s.targets[i + 1].beat - tg.beat : 4;
      return Math.min(0.35, Math.max(0.09, Math.min(prev, next) * spb * 0.48));
    });
    s.phase = 'countin';
    setPhase('countin');
    const ms = (t: number) => Math.max(0, (t - c.currentTime) * 1000);
    timers.current.push(window.setTimeout(() => { if (st.current.phase === 'countin') { st.current.phase = 'running'; setPhase('running'); } }, ms(startT - spb * 0.5)));
    s.targets.forEach((tg, i) => {
      timers.current.push(window.setTimeout(() => {
        const x = st.current;
        if (x.verdicts[i]) return;
        // a quiet or palm-muted strum can slip past the attack detector: if the guitar is sounding, read the chord now
        const ch = listener.current?.chroma;
        if (tg.chord && ch && lastRms.current > Math.max(0.006, getSettings().noiseFloor * 2)) {
          const v = gradeStrum(tg, chromaOf(ch, c.sampleRate));
          if (rank(v) >= 2) { record(i, v); return; }
        }
        record(i, missed(tg));
      }, ms(startT + tg.beat * spb + s.wins[i] + 0.05)));
    });
    const endT = startT + song.chords.length * bpb * spb + 0.4;
    timers.current.push(window.setTimeout(() => finish(), ms(endT)));
    const loop = () => {
      const x = st.current;
      if (x.phase !== 'running' && x.phase !== 'countin') return;
      let b = (c.currentTime - x.start) / x.spb;
      if (song.swing && b >= 0) { const w = Math.floor(b), f = b - w; b = w + (f < 2 / 3 ? f * 0.75 : 0.5 + (f - 2 / 3) * 1.5); }
      setCursor(b);
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
  };

  const stop = () => {
    if (st.current.phase === 'running' && st.current.verdicts.some(Boolean)) finish();
    else reset();
  };

  const togglePreview = () => {
    if (!song) return;
    if (preview) { previewEl.current?.pause(); setPreview(false); return; }
    const a = new Audio(`songs/audio/${song.id}-lesson.mp3`);
    a.onended = () => setPreview(false);
    previewEl.current?.pause();
    previewEl.current = a;
    void a.play().then(() => setPreview(true)).catch(() => setPreview(false));
  };

  /* ---------- derived ---------- */
  const marks = useMemo(() => {
    const m = new Map<number, 'ok' | 'warn' | 'bad'>();
    targets.forEach((tg, i) => { const k = markOf(verdicts[i]); if (k) m.set(tg.ev, k); });
    return m;
  }, [targets, verdicts]);
  const summary = useMemo(() => (phase === 'done' ? summarize(targets, verdicts.map((v, i) => v ?? missed(targets[i]))) : null), [phase, targets, verdicts]);

  const timedIdx = useMemo(() => {
    if (mode === 'follow' || cursor === null) return null;
    let k = targets.findIndex((tg) => tg.beat >= cursor - 0.05 && !verdicts[targets.indexOf(tg)]);
    if (k < 0) k = targets.length - 1;
    return k;
  }, [mode, cursor, targets, verdicts]);
  const curIdx = mode === 'follow' ? (phase === 'done' ? null : Math.min(idx, targets.length - 1)) : timedIdx;
  const target = curIdx !== null && curIdx >= 0 ? targets[curIdx] ?? null : null;
  const tone = last ? (last.status === 'correct' ? 'ok' : last.status === 'wrong' || last.status === 'octave' ? 'bad' : 'warn') : '';
  const lesson = lib?.lessons.find((l) => l.id === lessonId);
  const running = phase === 'running' || phase === 'countin' || phase === 'loading' || phase === 'ready';
  const bestRec = song ? best(song.id) : null;

  if (loadErr) return <p className="err" role="alert">{loadErr}</p>;
  if (!lib || !song) return <p className="blurb">Loading songs…</p>;

  const recent = load().sessions.filter((s) => s.kind === 'song').slice(0, 4);

  return (
    <div className="coach songs">
      <aside className="ex-list song-list" aria-label="Song library">
        <h2>Songs <small>{lib.songs.length}</small></h2>
        <div className="seg phase-seg" role="radiogroup" aria-label="Phase">
          {[1, 2, 3, 4, 5].map((p) => (
            <button key={p} type="button" role="radio" aria-checked={p === phaseNo} className={p === phaseNo ? 'on' : ''} title={PHASE_NAMES[p]}
              onClick={() => { setPhaseNo(p); const l = lib.lessons.find((x) => x.phase === p)!; setLessonId(l.id); pick(lib.songs.find((s) => s.id === l.songs[0])!); }}>{p}</button>
          ))}
        </div>
        <label className="lesson-pick">
          <span>Phase {phaseNo} · {PHASE_NAMES[phaseNo]}</span>
          <select value={lessonId} onChange={(e) => { const l = lib.lessons.find((x) => x.id === e.target.value)!; setLessonId(l.id); pick(lib.songs.find((s) => s.id === l.songs[0])!); }}>
            {lib.lessons.filter((l) => l.phase === phaseNo).map((l) => <option key={l.id} value={l.id}>{l.id} {l.title} ({l.songs.length})</option>)}
          </select>
        </label>
        {lesson?.songs.map((id) => {
          const s = lib.songs.find((x) => x.id === id)!;
          const b = best(id);
          return (
            <button key={id} type="button" className={`ex ${id === song.id ? 'on' : ''}`} onClick={() => !running && pick(s)} disabled={running && id !== song.id}>
              <span className="ex-phase">{!premium && phaseNo > 1 ? 'Premium · ' : ''}{s.genre} · {s.key}{b ? ` · best ${b.accuracy}%` : ''}</span>
              <span className="ex-title">{s.title}</span>
            </button>
          );
        })}
        {recent.length > 0 && (
          <div className="hist">
            <h3>Recent songs</h3>
            <ul>{recent.map((h, i) => <li key={i}><span>{h.title}</span><b className={h.accuracy >= 90 ? 'g' : h.accuracy >= 70 ? 'y' : 'r'}>{h.accuracy}%</b><small>{h.mode === 'band' ? 'with band' : h.mode === 'tempo' ? `with click · ${h.bpm} BPM` : 'follow me'}{h.timing !== null ? ` · ±${h.timing} ms` : ''}</small></li>)}</ul>
          </div>
        )}
      </aside>

      {!premium && (lib.lessons.find((l) => l.id === song.lesson)?.phase ?? 1) > 1 ? (
        <section className="stage-main">
          <div className="ex-head"><div><p className="kicker">Lesson {lesson?.id} · {lesson?.title}</p><h1>{song.title}</h1><p className="blurb">{song.genre} · {song.key} · {song.display_bpm ?? `${song.bpm} BPM`} · {song.position}</p></div></div>
          <Paywall what={`Phase ${phaseNo} songs`} />
        </section>
      ) : (
      <section className="stage-main">
        <div className="ex-head">
          <div>
            <p className="kicker">Lesson {lesson?.id} · {lesson?.title}</p>
            <h1>{song.title}</h1>
            <p className="blurb">{song.genre} · {song.key} · {song.display_bpm ?? `${song.bpm} BPM`} · {song.meter} · {song.position}{bestRec ? ` · your best ${bestRec.accuracy}%` : ''}</p>
          </div>
          <div className="controls">
            <div className="seg" role="radiogroup" aria-label="Practice mode">
              {([['follow', 'Follow me'], ['click', 'With click'], ['band', 'With band']] as [Mode, string][]).map(([m, lab]) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} disabled={running} onClick={() => { setMode(m); reset(song, m); }}>{lab}</button>
              ))}
            </div>
            {mode === 'click' && (
              <div className="seg" role="radiogroup" aria-label="Speed">
                {SPEEDS.map((sp) => (
                  <button key={sp} type="button" role="radio" aria-checked={speed === sp} className={speed === sp ? 'on' : ''} disabled={running} onClick={() => setSpeed(sp)}>{Math.round(sp * 100)}%</button>
                ))}
              </div>
            )}
          </div>
        </div>

        {err && <p className="err" role="alert">{err}</p>}
        {mode === 'band' && phase === 'idle' && <p className="hint">Use headphones for “With band”, so the coach hears only your guitar.</p>}

        <div className="board">
          <div className="now">
            {phase === 'done' ? (
              <>
                <p className="now-label">Song complete</p>
                <p className="now-note"><b>{summary?.accuracy ?? 0}%</b><span>{summary?.correct}/{summary?.total} clean</span></p>
              </>
            ) : (
              <>
                <p className={`now-label${phase === 'ready' ? ' ready' : ''}`}>
                  {phase === 'ready' ? `Hands on the guitar… ${ready}` : phase === 'loading' ? 'Loading the band…' : phase === 'countin' ? 'Count-in… play on the next bar' : mode === 'follow' ? `Play ${Math.min(idx + 1, targets.length)} of ${targets.length}` : phase === 'running' ? `Bar ${Math.max(1, Math.floor((cursor ?? 0) / song.beats_per_bar) + 1)} of ${song.chords.length}` : `${targets.length} notes to play`}
                </p>
                {target && (
                  <p className="now-note">
                    <b>{target.chord ? target.chordName : midiName(target.goal[0])}</b>
                    <span>{target.chord ? `strum the ${target.chordName} shape` : target.fret === 0 && !target.tech ? `open ${STRING_NAME[target.string]} string` : `string ${target.string} · fret ${target.fret} · finger ${target.finger}${target.tech === 'b' ? ' · bend up' : target.tech === 'sl' ? ' · slide' : target.tech === 'h' ? ' · hammer-on' : target.tech === 'p' ? ' · pull-off' : target.tech === 'v' ? ' · vibrato' : ''}`}</span>
                  </p>
                )}
              </>
            )}
          </div>
          <div className="ear">
            <div className="meter" role="meter" aria-label="Input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level)}><i style={{ width: `${level}%` }} /></div>
            <p className="heard">{listening ? (live ? <>Hearing <b>{live.note}</b> <span>{live.cents > 0 ? '+' : ''}{live.cents}¢</span></> : 'Listening… play a note') : 'Mic off'}</p>
          </div>
        </div>

        <div className={`verdict ${tone}`} aria-live="polite">
          {last ? (
            <>
              <b>{last.headline}{typeof last.timingMs === 'number' && last.played >= 0 ? ` · ${Math.abs(last.timingMs) <= 50 ? 'on time' : last.timingMs < 0 ? `${-last.timingMs} ms early` : `${last.timingMs} ms late`}` : ''}</b>
              <span>{last.detail}</span>
            </>
          ) : (
            <span>
              {phase === 'idle'
                ? mode === 'follow'
                  ? 'Press Start, get your hands ready during the 5-second countdown, then play the highlighted note. The coach waits for you, so go at your own pace.'
                  : mode === 'click'
                    ? 'Press Start. You get 5 seconds to get ready, then two bars of clicks, then play along. Every note is graded for pitch and timing.'
                    : 'Press Start. You get 5 seconds to get ready, then the count-in, then play along with the band. Every note is graded for pitch and timing.'
                : 'Waiting for your first note…'}
            </span>
          )}
        </div>

        <div className="actions">
          {running ? (
            <button type="button" className="btn red" onClick={stop}>Stop</button>
          ) : (
            <button type="button" className="btn red" onClick={start}>{phase === 'done' ? 'Play it again' : listening ? 'Start' : 'Start (turn on mic)'}</button>
          )}
          <button type="button" className="btn ghost" onClick={togglePreview} disabled={running}>{preview ? '❚❚ Stop listening' : '▶ Hear the song'}</button>
        </div>

        {summary && (
          <div className="summary">
            <div className="ring" style={{ ['--p' as string]: summary.accuracy }}><b>{summary.accuracy}%</b><span>accuracy</span></div>
            <div className="sum-body">
              <h3>Coach notes</h3>
              <ul>{summary.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              <div className="stats">
                <span><b>{summary.correct}/{summary.total}</b> clean</span>
                <span><b>{summary.inTune}%</b> in tune</span>
                {summary.avgAbsTiming !== null && <span><b>±{summary.avgAbsTiming} ms</b> timing</span>}
              </div>
              {summary.missed.length > 0 && <p className="missed">Work on: {summary.missed.map((m) => `${m.label}${m.count > 1 ? ` (×${m.count})` : ''}`).join(' · ')}</p>}
              <p className="next">{summary.accuracy >= 90 ? (mode === 'follow' ? 'Ready for “With click” at 75%.' : mode === 'click' && speed < 1 ? `Try ${Math.round(SPEEDS[SPEEDS.indexOf(speed) + 1] * 100)}% speed next.` : 'Next song in this lesson, or play it with the band.') : 'Run it again. The red notes in the tab are where to slow down.'}</p>
            </div>
          </div>
        )}

        <div className="fig song-tab-wrap">
          <SongTab song={song} marks={marks} cursor={mode === 'follow' ? null : cursor} current={target ? target.ev : null} />
          <p className="tab-key">Top line = high e. Under each note: finger, D/U strum, PM palm mute, x muted, &gt; accent, or the note name. b bend (target), ~ vibrato, / slide, h hammer-on, p pull-off. Green = clean, gold = pitch off, red = wrong or missed.</p>
        </div>

        {song.shapes ? (
          <div className="fig shapes">{song.shapes.map((sh) => <ChordDiagram key={sh.name} chord={{ name: sh.name, frets: sh.frets, fing: sh.fingers, level: 'Phase 1' }} />)}</div>
        ) : (
          <div className="fig fb-wrap">
            {(() => {
              const tg = target && !target.chord ? target : null;
              const fr = song.events.flatMap((e) => e.notes.map((n) => n.fret));
              const mx = Math.max(...fr), mn = Math.min(...fr.filter((f) => f > 0).concat([99]));
              const lo = mx <= 12 ? 0 : Math.max(0, mn - 1);
              return <Fretboard target={tg} played={last && last.played >= 0 ? last.played : null} playedOk={last?.status === 'correct'} minFret={lo} maxFret={Math.max(lo + 7, Math.min(15, mx + 1))} />;
            })()}
          </div>
        )}
        <p className="blurb">{song.tips}</p>
      </section>
      )}
    </div>
  );
}
