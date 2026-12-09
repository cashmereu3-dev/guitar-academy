import { useEffect, useRef, useState } from 'react';
import { Listener } from '../audio/listener';
import { freqToMidiFloat, midiName } from '../audio/guitar';
import { setSettings } from '../lib/store';

type Step = 'intro' | 'quiet' | 'pluck' | 'done' | 'error';

export default function SoundCheck({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>('intro');
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const l = useRef<Listener | null>(null);

  useEffect(() => () => l.current?.stop(), []);

  const run = async () => {
    const li = new Listener();
    const quiet: number[] = [];
    let phase: 'quiet' | 'pluck' = 'quiet';
    let floor = 0.004;
    li.onFrame = (f) => {
      setLevel(Math.min(100, Math.round(f.rms * 400)));
      if (phase === 'quiet') {
        quiet.push(f.rms);
        if (quiet.length >= 100) {
          const sorted = [...quiet].sort((a, b) => a - b);
          const p80 = sorted[Math.floor(sorted.length * 0.8)];
          floor = Math.min(0.012, Math.max(0.002, p80 * 2.5));
          setSettings({ noiseFloor: floor });
          phase = 'pluck';
          setStep('pluck');
          setMsg(p80 > 0.01 ? 'Your room is a bit noisy. The coach will ignore sounds below that level.' : 'Nice and quiet.');
        }
        return;
      }
      if (f.freq > 0 && f.conf > 0.85 && f.rms > floor * 2) {
        const m = Math.round(freqToMidiFloat(f.freq));
        setHeard(midiName(m));
        if (midiName(m) === 'E') {
          setSettings({ soundChecked: true });
          li.stop();
          setStep('done');
        }
      }
    };
    try {
      await li.start();
      l.current = li;
      setStep('quiet');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setStep('error');
    }
  };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Sound check">
      <div className="modal-card">
        <p className="kicker">Sound check · 20 seconds</p>
        {step === 'intro' && (
          <>
            <h2>Let the coach learn your room</h2>
            <p>The coach measures the background noise, then makes sure it can hear your guitar. Use a clean tone and put your phone or laptop close to the guitar.</p>
            <div className="actions"><button type="button" className="btn red" onClick={run}>Start sound check</button><button type="button" className="btn ghost" onClick={onClose}>Skip for now</button></div>
          </>
        )}
        {step === 'quiet' && (
          <>
            <h2>Stay quiet for 2 seconds…</h2>
            <p>Don't touch the strings. Measuring the room.</p>
          </>
        )}
        {step === 'pluck' && (
          <>
            <h2>Now pick your open low E string</h2>
            <p>{msg} Pick string 6 with no fingers on the frets and let it ring.</p>
            {heard && <p className="heard">Hearing <b>{heard}</b>{heard !== 'E' ? ' — that’s not E. Tune string 6 with the Tuner, or check you picked the thickest string.' : ''}</p>}
          </>
        )}
        {step === 'done' && (
          <>
            <h2>All set. The coach can hear you clearly.</h2>
            <p>{msg} You can redo this any time from the Progress tab.</p>
            <div className="actions"><button type="button" className="btn red" onClick={onClose}>Start practicing</button></div>
          </>
        )}
        {step === 'error' && (
          <>
            <h2>Couldn't use the microphone</h2>
            <p>{/denied|NotAllowed/i.test(msg) ? 'Mic access was blocked. Allow the microphone for this site in your browser settings, then try again.' : msg}</p>
            <div className="actions"><button type="button" className="btn ghost" onClick={onClose}>Close</button></div>
          </>
        )}
        {(step === 'quiet' || step === 'pluck') && <div className="meter big" aria-label="Input level"><i style={{ width: `${level}%` }} /></div>}
      </div>
    </div>
  );
}
