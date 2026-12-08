import type { Chord, StringResult } from '../lib/chords';

const INK = '#2a1810';
const SOFT = '#7a6252';
const LINE = '#cdbba6';
const WOOD = '#3a2116';
const OK = '#2fbf71';
const BAD = '#d8332a';
const WARN = '#e0a43a';

export default function ChordDiagram({ chord, result, big = false }: { chord: Chord; result?: StringResult[] | null; big?: boolean }) {
  const played = chord.frets.filter((f) => f > 0);
  const mx = Math.max(0, ...played);
  const mn = played.length ? Math.min(...played) : 1;
  const base = mx > 4 ? mn : 1;
  const x0 = 26;
  const sw = 18;
  const y0 = chord.sub ? 60 : 48;
  const fh = 26;
  const rows = 4;
  const W = x0 * 2 + sw * 5;
  const color = (i: number) => {
    const s = result?.[i];
    if (!s) return LINE;
    return s.state === 'ring' ? OK : s.state === 'dead' ? BAD : s.state === 'extra' ? WARN : LINE;
  };
  return (
    <svg viewBox={`0 0 ${W} ${y0 + fh * rows + (result ? 34 : 14)}`} className={big ? 'cd big' : 'cd'} role="img" aria-label={`${chord.name} chord diagram`}>
      <text x={W / 2} y="24" textAnchor="middle" fontWeight="800" fontSize="22" fill={INK} className="cond">{chord.name}</text>
      {chord.sub && <text x={W / 2} y="40" textAnchor="middle" fontSize="11" fill={SOFT}>{chord.sub}</text>}
      {Array.from({ length: rows + 1 }, (_, r) => (
        <line key={r} x1={x0} x2={x0 + sw * 5} y1={y0 + r * fh} y2={y0 + r * fh} stroke={LINE} strokeWidth="1.4" />
      ))}
      {chord.frets.map((_, i) => (
        <line key={i} x1={x0 + i * sw} x2={x0 + i * sw} y1={y0} y2={y0 + rows * fh} stroke={color(i)} strokeWidth={result ? 3.2 : 1.4} />
      ))}
      {base === 1 ? (
        <rect x={x0 - 1} y={y0 - 5} width={sw * 5 + 2} height="6" rx="2" fill={WOOD} />
      ) : (
        <text x={x0 - 6} y={y0 + fh / 2 + 4} textAnchor="end" fontSize="11" fontWeight="600" fill={SOFT}>{base}fr</text>
      )}
      {chord.barre && (() => {
        const cy = y0 + (chord.barre.fret - base + 0.5) * fh;
        return (
          <g>
            <rect x={x0 + chord.barre.from * sw - 10} y={cy - 10} width={(chord.barre.to - chord.barre.from) * sw + 20} height="20" rx="10" fill={WOOD} />
            <text x={x0 + ((chord.barre.from + chord.barre.to) / 2) * sw} y={cy + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff">1</text>
          </g>
        );
      })()}
      {chord.frets.map((f, i) => {
        const x = x0 + i * sw;
        if (f < 0) return <path key={i} d={`M${x - 4} ${y0 - 17}l8 8m0 -8l-8 8`} stroke={result?.[i]?.state === 'extra' ? WARN : SOFT} strokeWidth="1.8" />;
        if (f === 0) return <circle key={i} cx={x} cy={y0 - 12} r="5" fill="none" stroke={result ? color(i) : INK} strokeWidth="1.8" />;
        if (chord.barre && f === chord.barre.fret && i >= chord.barre.from && i <= chord.barre.to) return null;
        const cy = y0 + (f - base + 0.5) * fh;
        return (
          <g key={i}>
            <circle cx={x} cy={cy} r="10" fill={result?.[i]?.state === 'dead' ? BAD : WOOD} />
            <text x={x} y={cy + 4} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#fff">{chord.fing[i] || ''}</text>
          </g>
        );
      })}
      {result && chord.frets.map((_, i) => {
        const s = result[i];
        const lab = s.state === 'ring' ? '✓' : s.state === 'dead' ? '✕' : s.state === 'extra' ? '!' : '';
        return <text key={i} x={x0 + i * sw} y={y0 + rows * fh + 22} textAnchor="middle" fontSize="15" fontWeight="800" fill={color(i)}>{lab}</text>;
      })}
    </svg>
  );
}
