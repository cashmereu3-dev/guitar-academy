/** Local-first progress store. Everything lives on the device (localStorage + IndexedDB for recordings). */

export interface SessionRecord {
  at: number; // epoch ms
  kind: 'exercise' | 'chord' | 'song';
  id: string; // exercise id or chord name
  title: string;
  mode: 'follow' | 'tempo' | 'chord' | 'band';
  accuracy: number; // 0-100
  bpm: number | null;
  timing: number | null; // avg abs ms
  seconds: number; // time spent
}

export interface Settings {
  noiseFloor: number; // RMS below this is silence
  soundChecked: boolean;
}

interface Data {
  sessions: SessionRecord[];
  tempo: Record<string, { bpm: number; goodRuns: number }>;
  practiceSeconds: Record<string, number>; // yyyy-mm-dd -> seconds
  settings: Settings;
}

const KEY = 'ga-data-v1';
const empty = (): Data => ({ sessions: [], tempo: {}, practiceSeconds: {}, settings: { noiseFloor: 0.004, soundChecked: false } });

let cache: Data | null = null;
const subs = new Set<() => void>();

export function load(): Data {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = raw ? { ...empty(), ...(JSON.parse(raw) as Partial<Data>) } : empty();
  } catch {
    cache = empty();
  }
  return cache!;
}

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* storage full or blocked: keep in memory */
  }
  subs.forEach((f) => f());
}

export function subscribe(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

export const dayKey = (d: Date = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function addSession(s: SessionRecord): void {
  const d = load();
  d.sessions = [s, ...d.sessions].slice(0, 500);
  save();
}

export function addPracticeSeconds(sec: number): void {
  if (sec <= 0) return;
  const d = load();
  const k = dayKey();
  d.practiceSeconds[k] = (d.practiceSeconds[k] ?? 0) + sec;
  save();
}

export function getSettings(): Settings {
  return load().settings;
}

export function setSettings(p: Partial<Settings>): void {
  const d = load();
  d.settings = { ...d.settings, ...p };
  save();
}

export function getTempo(id: string, fallback: number): number {
  return load().tempo[id]?.bpm ?? fallback;
}

export function setTempo(id: string, bpm: number): void {
  const d = load();
  d.tempo[id] = { bpm, goodRuns: 0 };
  save();
}

/** Records a tempo-mode run. Returns the new BPM if it went up (3 runs at 90%+ in a row → +5 BPM). */
export function recordTempoRun(id: string, bpm: number, accuracy: number): number | null {
  const d = load();
  const cur = d.tempo[id] ?? { bpm, goodRuns: 0 };
  if (cur.bpm !== bpm) {
    cur.bpm = bpm;
    cur.goodRuns = 0;
  }
  cur.goodRuns = accuracy >= 90 ? cur.goodRuns + 1 : 0;
  let raised: number | null = null;
  if (cur.goodRuns >= 3 && cur.bpm < 200) {
    cur.bpm += 5;
    cur.goodRuns = 0;
    raised = cur.bpm;
  }
  d.tempo[id] = cur;
  save();
  return raised;
}

export function goodRuns(id: string): number {
  return load().tempo[id]?.goodRuns ?? 0;
}

export function streak(): number {
  const d = load();
  let n = 0;
  const day = new Date();
  // today counts if practiced; if not yet today, the streak can still be alive from yesterday
  if (!(d.practiceSeconds[dayKey(day)] > 0)) day.setDate(day.getDate() - 1);
  while ((d.practiceSeconds[dayKey(day)] ?? 0) > 0) {
    n++;
    day.setDate(day.getDate() - 1);
  }
  return n;
}

export function lastNDays(n: number): { key: string; label: string; minutes: number }[] {
  const d = load();
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const day = new Date();
    day.setDate(day.getDate() - i);
    const k = dayKey(day);
    out.push({ key: k, label: day.toLocaleDateString([], { weekday: 'short' }).slice(0, 2), minutes: Math.round((d.practiceSeconds[k] ?? 0) / 60) });
  }
  return out;
}

export function best(id: string): SessionRecord | null {
  const ss = load().sessions.filter((s) => s.id === id);
  if (!ss.length) return null;
  return ss.reduce((a, b) => (b.accuracy > a.accuracy || (b.accuracy === a.accuracy && (b.bpm ?? 0) > (a.bpm ?? 0)) ? b : a));
}

export function bestAt(id: string, minAcc: number, minBpm = 0): boolean {
  return load().sessions.some((s) => s.id === id && s.accuracy >= minAcc && (minBpm === 0 || (s.bpm ?? 0) >= minBpm));
}

export function practicedToday(): number {
  return Math.round((load().practiceSeconds[dayKey()] ?? 0) / 60);
}

/* ---------------- recordings (IndexedDB) ---------------- */
export interface Recording {
  id: number;
  at: number;
  seconds: number;
  label: string;
  blob: Blob;
}

function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open('ga-recordings', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('rec', { keyPath: 'id', autoIncrement: true });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function saveRecording(rec: Omit<Recording, 'id'>): Promise<void> {
  const d = await db();
  await new Promise<void>((res, rej) => {
    const tx = d.transaction('rec', 'readwrite');
    tx.objectStore('rec').add(rec);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  subs.forEach((f) => f());
}

export async function listRecordings(): Promise<Recording[]> {
  try {
    const d = await db();
    return await new Promise((res, rej) => {
      const r = d.transaction('rec').objectStore('rec').getAll();
      r.onsuccess = () => res((r.result as Recording[]).sort((a, b) => a.at - b.at));
      r.onerror = () => rej(r.error);
    });
  } catch {
    return [];
  }
}

export async function deleteRecording(id: number): Promise<void> {
  const d = await db();
  await new Promise<void>((res) => {
    const tx = d.transaction('rec', 'readwrite');
    tx.objectStore('rec').delete(id);
    tx.oncomplete = () => res();
  });
  subs.forEach((f) => f());
}
