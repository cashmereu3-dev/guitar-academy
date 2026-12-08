import { OPEN_MIDI, STRING_NAME, midiName } from '../audio/guitar';
import type { Target } from './exercises';

interface Props {
  target: Target | null;
  played: number | null; // midi of last note heard
  playedOk: boolean;
  maxFret?: number;
  minFret?: number;
}

const X0 = 46;
const Y0 = 34;
const SG = 26;

/** Where the heard note most likely sits: same string as the target if possible, else the closest position. */
function placePlayed(midi: number, target: Target | null): { s: number; f: number } | null {
  let best: { s: number; f: number; d: number } | null = null;
  for (const s of [1, 2, 3, 4, 5, 6]) {
    const f = midi - OPEN_MIDI[s];
    if (f < 0 || f > 15) continue;
    const d = target ? Math.abs(s - target.string) * 6 + Math.abs(f - target.fret) : f;
    if (!best || d < best.d) best = { s, f, d };
  }
  return best;
}

export default function Fretboard({ target, played, playedOk, maxFret = 12, minFret = 0 }: Props) {
  const W = maxFret - minFret <= 7 ? 420 : 720;
  const fw = (W - X0 - 16) / (maxFret - minFret + 0.6);
  const fx = (f: number) => X0 + fw * 0.6 + (f - minFret - 0.5) * fw; // centre of fret f (f=0 sits left of the nut)
  const wire = (f: number) => X0 + fw * 0.6 + (f - minFret) * fw;
  const inView = (f: number) => f === 0 || (f > minFret && f <= maxFret);
  const sy = (s: number) => Y0 + (s - 1) * SG;
  const p = played !== null ? placePlayed(played, target) : null;
  const sameSpot = p && target && p.s === target.string && p.f === target.fret;

  return (
    <svg className="fb" viewBox={`0 0 ${W} ${Y0 + SG * 5 + 40}`} role="img" aria-label="Fretboard showing the target note">
      <rect x={wire(minFret)} y={Y0 - 12} width={wire(maxFret) - wire(minFret)} height={SG * 5 + 24} rx="4" fill="#4a2a1b" />
      {Array.from({ length: maxFret - minFret }, (_, i) => minFret + i + 1).map((f) => (
        <line key={f} x1={wire(f)} x2={wire(f)} y1={Y0 - 12} y2={Y0 + SG * 5 + 12} stroke="#d9d9de" strokeWidth="2.5" />
      ))}
      {minFret === 0 && <rect x={wire(0) - 5} y={Y0 - 14} width="7" height={SG * 5 + 28} rx="2" fill="#f6f1e7" />}
      {[3, 5, 7, 9].filter((f) => f > minFret && f <= maxFret).map((f) => (
        <circle key={f} cx={fx(f)} cy={Y0 + SG * 2.5} r="6" fill="#f6f1e7" opacity=".55" />
      ))}
      {maxFret >= 12 && <circle cx={fx(12)} cy={Y0 + SG * 1.5} r="6" fill="#f6f1e7" opacity=".55" />}
      {maxFret >= 12 && <circle cx={fx(12)} cy={Y0 + SG * 3.5} r="6" fill="#f6f1e7" opacity=".55" />}
      {[1, 2, 3, 4, 5, 6].map((s) => (
        <g key={s}>
          <line x1={wire(minFret)} x2={wire(maxFret)} y1={sy(s)} y2={sy(s)} stroke="#eeeef0" strokeWidth={0.8 + (s - 1) * 0.45} />
          <text x={14} y={sy(s) + 5} fontSize="15" fontWeight="700" fill="currentColor" className="fb-str">
            {STRING_NAME[s]}
          </text>
        </g>
      ))}
      {Array.from({ length: maxFret - minFret }, (_, i) => minFret + i + 1).map((f) =>
        f === 0 ? null : (
          <text key={f} x={fx(f)} y={Y0 + SG * 5 + 34} textAnchor="middle" fontSize="12" className="fb-num">
            {f}
          </text>
        ),
      )}
      {target && inView(target.fret) && (
        <g className="fb-target">
          <circle cx={fx(target.fret)} cy={sy(target.string)} r="17" fill="#d8332a" opacity=".25" className="pulse" />
          <circle cx={fx(target.fret)} cy={sy(target.string)} r="12" fill="#d8332a" stroke="#fff" strokeWidth="2" />
          <text x={fx(target.fret)} y={sy(target.string) + 4.5} textAnchor="middle" fontSize="13" fontWeight="800" fill="#fff">
            {target.finger || 'O'}
          </text>
        </g>
      )}
      {p && !sameSpot && inView(p.f) && (
        <g>
          <circle cx={fx(p.f)} cy={sy(p.s)} r="12" fill="none" stroke={playedOk ? '#2fbf71' : '#e0a43a'} strokeWidth="3" />
          <text x={fx(p.f)} y={sy(p.s) - 17} textAnchor="middle" fontSize="12" fontWeight="800" fill={playedOk ? '#2fbf71' : '#e0a43a'}>
            {midiName(played!)}
          </text>
        </g>
      )}
      {p && sameSpot && <circle cx={fx(p.f)} cy={sy(p.s)} r="17" fill="none" stroke="#2fbf71" strokeWidth="3" />}
    </svg>
  );
}
