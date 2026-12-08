import { useEffect, useRef, useState } from 'react';
import type { SEvent, Song } from './songData';

interface Props {
  song: Song;
  marks: Map<number, 'ok' | 'warn' | 'bad'>; // event index -> result
  cursor: number | null; // beat position (unswung)
  current: number | null; // event index being waited for (follow mode)
}

const STR = ['e', 'B', 'G', 'D', 'A', 'E'];
const COL = { ok: '#2fbf71', warn: '#e0a43a', bad: '#d8332a' };

function noteText(e: SEvent, fret: number): string {
  if (e.mute) return 'x';
  switch (e.tech) {
    case 'b': return `${fret}b(${fret + (e.bend ?? 2)})`;
    case 'v': return `${fret}~`;
    case 'sl': return `${(e.slide ?? -1) < 0 ? '/' : '\\'}${fret}`;
    case 'h': return `h${fret}`;
    case 'p': return `p${fret}`;
  }
  return String(fret);
}

export default function SongTab({ song, marks, cursor, current }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 900));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const bpb = song.beats_per_bar;
  const nb = song.chords.length;
  const dens = song.events.length / nb;
  const per = W < 480 ? 1 : W < 760 ? 2 : W < 1000 || dens > 10 ? 3 : 4;
  const rows = Math.ceil(nb / per);
  const lh = 16, top = 26, rowH = top + lh * 5 + 46, L = W < 560 ? 18 : 24, bw = (W - L - 4) / per;
  const pos = (b: number) => {
    const bar = Math.floor(b / bpb + 1e-9), r = Math.floor(bar / per), k = bar % per;
    return { x: L + k * bw + 12 + ((b - bar * bpb) / bpb) * (bw - 20), y0: r * rowH + top };
  };
  const small = bw / (bpb * 4) < 16;
  const fs = small ? 11 : 13;
  const H = rows * rowH;

  // keep the cursor's row in view while playing
  const curRow = cursor !== null ? Math.floor(Math.floor(cursor / bpb) / per) : current !== null ? Math.floor(Math.floor(song.events[current].start / bpb) / per) : -1;
  const lastRow = useRef(-1);
  useEffect(() => {
    if (curRow < 0 || curRow === lastRow.current || !ref.current) return;
    lastRow.current = curRow;
    const r = ref.current.getBoundingClientRect();
    const y = r.top + window.scrollY + curRow * rowH;
    if (y < window.scrollY + 80 || y + rowH > window.scrollY + window.innerHeight - 90) window.scrollTo({ top: y - 140, behavior: 'smooth' });
  }, [curRow, rowH]);

  const cp = cursor !== null && cursor >= 0 && cursor < nb * bpb ? pos(cursor) : current !== null ? pos(song.events[current].start) : null;

  return (
    <div ref={ref} className="song-tab">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="img" aria-label={`Tab for ${song.title}`}>
        {Array.from({ length: rows }, (_, r) => {
          const y0 = r * rowH + top, xe = L + Math.min(per, nb - r * per) * bw;
          return (
            <g key={r}>
              {STR.map((s, i) => (
                <g key={s + i}>
                  <line x1={L} y1={y0 + i * lh} x2={xe} y2={y0 + i * lh} stroke="var(--line)" />
                  <text x={2} y={y0 + i * lh + 4} fontSize={11} fill="var(--soft)">{s}</text>
                </g>
              ))}
              {Array.from({ length: per + 1 }, (_, k) => {
                const bi = r * per + k;
                if (bi > nb) return null;
                const x = L + k * bw;
                return (
                  <g key={k}>
                    <line x1={x} y1={y0} x2={x} y2={y0 + 5 * lh} stroke="var(--ink)" strokeWidth={bi === nb ? 3 : 1} />
                    {bi < nb && k < per && (
                      <>
                        <text x={x + 6} y={y0 - 9} fontSize={14} fontWeight={700} fill="var(--red2)">{song.chords[bi]}</text>
                        <text x={x + bw - 4} y={y0 - 9} textAnchor="end" fontSize={11} fill="var(--soft)">{bi + 1}</text>
                      </>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
        {cp && <rect x={cp.x - 13} y={cp.y0 - 8} width={26} height={5 * lh + 16} rx={6} fill="var(--red)" opacity={0.12} />}
        {song.events.map((e, i) => {
          const p = pos(e.start);
          const m = marks.get(i);
          const col = m ? COL[m] : e.mute ? 'var(--soft)' : 'var(--ink)';
          const lab = e.label ?? [...new Set(e.notes.map((n) => n.finger))].join('/');
          return (
            <g key={i}>
              {e.notes.map((n, j) => {
                const y = p.y0 + (n.string - 1) * lh, t = noteText(e, n.fret), w = t.length * fs * 0.56 + 4;
                return (
                  <g key={j}>
                    <rect x={p.x - w / 2} y={y - 8} width={w} height={16} rx={3} fill={m ? col : 'var(--bg)'} opacity={m ? 0.18 : 1} />
                    <text x={p.x} y={y + 4.5} textAnchor="middle" fontSize={fs} fontWeight={700} fill={col}>{t}</text>
                  </g>
                );
              })}
              {!(small && e.mute) && (
                <text x={p.x} y={p.y0 + 5 * lh + 16} textAnchor="middle" fontSize={small ? 9 : 11} fill={lab === '>' ? 'var(--red2)' : 'var(--soft)'} fontWeight={lab === '>' ? 700 : 400}>{lab}</text>
              )}
            </g>
          );
        })}
        {cursor !== null && cp && <line x1={cp.x} x2={cp.x} y1={cp.y0 - 6} y2={cp.y0 + 5 * lh + 6} stroke="var(--red)" strokeWidth={2.5} />}
      </svg>
    </div>
  );
}
