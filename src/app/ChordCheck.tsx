import { useEffect, useRef, useState } from 'react';
import { Listener } from '../audio/listener';
import { audioCtx, pluck } from '../audio/guitar';
import { CHORDS, analyzeChord, chordMidi, type Chord, type ChordResult } from '../lib/chords';
import { addPracticeSeconds, addSession, getSettings } from '../lib/store';
import ChordDiagram from './ChordDiagram';

export default function ChordCheck({ initial }: { initial?: string }) {
  const [chord, setChord] = useState<Chord>(() => CHORDS.find((c) => c.name === initial) ?? CHORDS[0]);
  const [on, setOn] = useState(false);
  const [status, setStatus] = useState<'idle' | 'ready' | 'hearing'>('idle');
  const [result, setResult] = useState<ChordResult | null>(null);
  const [streak, setStreak] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const l = useRef<Listener | null>(null);
  const busy = useRef(false);
  const base = useRef<Float32Array<ArrayBuffer> | null>(null);
  const baseTick = useRef(0);
  const chordRef = useRef(chord);
  const started = useRef(0);
  chordRef.current = chord;

  useEffect(() => {
    const onHide = () => {
      if (!l.current) return;
      const now = performance.now();
      addPracticeSeconds(Math.round((now - started.current) / 1000));
      started.current = now;
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onHide);
      stop();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function stop() {
    if (l.current) {
      l.current.stop();
      l.current = null;
      addPracticeSeconds(Math.round((performance.now() - started.current) / 1000));
    }
    setOn(false);
    setStatus('idle');
  }

  const capture = async () => {
    const li = l.current;
    const c = audioCtx();
    if (!li?.spectrum || !c) return;
    busy.current = true;
    const before = base.current ? new Float32Array(base.current) : null;
    setStatus('hearing');
    const sp = li.spectrum;
    const alive = () => l.current === li && !!li.spectrum;
    await new Promise((r) => setTimeout(r, 140));
    if (!alive()) { busy.current = false; setStatus('idle'); return; }
    const n = sp.frequencyBinCount;
    const acc = new Float32Array(n).fill(0);
    const tmp = new Float32Array(n);
    const frames = 8;
    for (let k = 0; k < frames; k++) {
      if (!alive()) { busy.current = false; setStatus('idle'); return; }
      sp.getFloatFrequencyData(tmp);
      for (let i = 0; i < n; i++) acc[i] += Math.pow(10, Math.max(-160, tmp[i]) / 20) / frames;
      await new Promise((r) => setTimeout(r, 55));
    }
    const db = new Float32Array(n);
    for (let i = 0; i < n; i++) db[i] = 20 * Math.log10(acc[i] + 1e-12);
    const ch = chordRef.current;
    const r = analyzeChord(ch, db, c.sampleRate, before);
    setResult(r);
    setStreak((s) => (r.ok ? s + 1 : 0));
    const expected = ch.frets.length;
    const good = r.strings.filter((s) => s.state === 'ring' || s.state === 'silent').length;
    addSession({ at: Date.now(), kind: 'chord', id: ch.name, title: `${ch.name} chord`, mode: 'chord', accuracy: Math.round((good / expected) * 100), bpm: null, timing: null, seconds: 3 });
    setTimeout(() => {
      busy.current = false;
      setStatus('ready');
    }, 1400);
  };

  const start = async () => {
    setErr(null);
    const li = new Listener();
    const floor = getSettings().noiseFloor;
    let smooth = 0;
    let lastHit = 0;
    li.onFrame = (f) => {
      const attack = f.rms > Math.max(0.012, Math.min(floor, 0.008) * 4, smooth * 1.6) && f.t - lastHit > 0.4;
      smooth = smooth * 0.85 + f.rms * 0.15;
      if (attack && !busy.current) {
        lastHit = f.t;
        void capture();
      } else if (!busy.current && li.spectrum && ++baseTick.current % 4 === 0) {
        // keep a snapshot of the sound just before the next strum
        if (!base.current || base.current.length !== li.spectrum.frequencyBinCount) base.current = new Float32Array(li.spectrum.frequencyBinCount);
        li.spectrum.getFloatFrequencyData(base.current);
      }
    };
    try {
      await li.start();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(/denied|NotAllowed/i.test(msg) ? 'Microphone access was blocked. Allow the mic for this site, then try again.' : `Couldn't start the microphone: ${msg}`);
      return;
    }
    l.current = li;
    started.current = performance.now();
    setOn(true);
    setStatus('ready');
  };

  const hear = () => {
    const c = audioCtx();
    if (!c) return;
    let t = c.currentTime + 0.03;
    chord.frets.forEach((f, i) => {
      if (f >= 0) {
        pluck(chordMidi(chord, i), t, 0.22);
        t += 0.03;
      }
    });
  };

  const pick = (c: Chord) => {
    setChord(c);
    setResult(null);
    setStreak(0);
  };

  return (
    <div className="chordcheck">
      <div className="cc-head">
        <div>
          <p className="kicker">Chord check</p>
          <h1>Strum it. See which strings rang.</h1>
          <p className="blurb">Pick a chord, turn on the mic, then strum once and let it ring. Green strings rang, red strings are dead, orange strings should have been silent.</p>
        </div>
      </div>
      <div className="cc-picker" role="listbox" aria-label="Chord">
        {CHORDS.map((c) => (
          <button key={c.name} type="button" role="option" aria-selected={c.name === chord.name} className={c.name === chord.name ? 'on' : ''} onClick={() => pick(c)}>
            <b>{c.name}</b>
            <small>{c.level}</small>
          </button>
        ))}
      </div>
      <div className="cc-main">
        <div className="fig cc-fig">
          <ChordDiagram chord={chord} result={result?.strings} big />
        </div>
        <div className="cc-side">
          <div className={`verdict ${result ? (result.ok ? 'ok' : 'bad') : ''}`} aria-live="polite">
            {result ? (
              <>
                <b>{result.headline}</b>
                {result.ok ? <span>Clean. {streak >= 5 ? 'That’s 5 in a row: this chord is solid.' : `${streak} in a row. Get 5 clean in a row to lock it in.`}</span> : result.tips.map((t, i) => <span key={i}>{t}</span>)}
              </>
            ) : (
              <span>{status === 'idle' ? 'Turn on the mic to start.' : status === 'hearing' ? 'Listening to the chord…' : `Strum ${chord.name} once and let it ring. Mute the strings with your palm before the next strum.`}</span>
            )}
          </div>
          {err && <p className="err" role="alert">{err}</p>}
          <div className="actions">
            {on ? <button type="button" className="btn red" onClick={stop}>Stop mic</button> : <button type="button" className="btn red" onClick={start}>Start chord check (mic)</button>}
            <button type="button" className="btn ghost" onClick={hear}>Hear {chord.name}</button>
          </div>
          <p className="fine">Works best on a clean tone with the phone near the guitar. Strings that share a note with a lower string's overtones are hardest to judge, so trust a red mark more than a green one.</p>
        </div>
      </div>
    </div>
  );
}
