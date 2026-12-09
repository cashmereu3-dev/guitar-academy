import { detectPitchYin } from './yin';
import { freqToMidiFloat } from './guitar';
import { audioCtx } from './guitar';

export interface Frame {
  t: number; // seconds, AudioContext clock
  rms: number;
  freq: number; // -1 when no pitch
  conf: number;
}

export interface NoteEvent {
  t: number; // onset time (AudioContext seconds)
  midi: number;
  cents: number;
  freq: number;
}

/**
 * Turns a stream of analysis frames into discrete played notes.
 * A note is registered when a pitch is stable for a few frames after an attack,
 * or when a stable pitch changes without a new attack (hammer-ons, slides).
 */
export class NoteTracker {
  floor = 0.004;
  private smooth = 0;
  private lastOnset = -1;
  private pendingOnset = -1;
  private run: { midi: number; n: number; freqs: number[]; start: number } | null = null;
  private lastMidi = -1;
  private lastEmit = -1;
  private quietSince = -1;
  private emit: (e: NoteEvent) => void;
  constructor(emit: (e: NoteEvent) => void) {
    this.emit = emit;
  }

  reset(): void {
    this.smooth = 0;
    this.lastOnset = -1;
    this.pendingOnset = -1;
    this.run = null;
    this.lastMidi = -1;
    this.lastEmit = -1;
  }

  push(f: Frame): void {
    // attack detection on the RMS envelope
    // a noisy sound check can set a high floor; cap it so a normal pick stroke always counts
    const floor = Math.min(this.floor, 0.008);
    const attack = f.rms > Math.max(0.01, floor * 3, this.smooth * 1.6) && f.t - this.lastOnset > 0.12;
    if (attack) {
      this.lastOnset = f.t;
      this.pendingOnset = f.t;
      this.run = null;
    }
    this.smooth = this.smooth * 0.8 + f.rms * 0.2;

    if (f.rms < floor) {
      if (this.quietSince < 0) this.quietSince = f.t;
      if (f.t - this.quietSince > 0.25) this.lastMidi = -1; // silence ends the previous note
      this.run = null;
      return;
    }
    this.quietSince = -1;

    if (f.freq <= 0 || f.conf < 0.72) return;
    const mf = freqToMidiFloat(f.freq);
    const midi = Math.round(mf);
    if (this.run && this.run.midi === midi) {
      this.run.n++;
      this.run.freqs.push(f.freq);
    } else {
      this.run = { midi, n: 1, freqs: [f.freq], start: f.t };
    }
    if (this.run.n < 2) return;

    const isNewAttack = this.pendingOnset >= 0;
    const isPitchChange = midi !== this.lastMidi && f.t - this.lastEmit > 0.09;
    if (!isNewAttack && !isPitchChange) return;

    const fr = [...this.run.freqs].sort((a, b) => a - b);
    const freq = fr[Math.floor(fr.length / 2)];
    const cents = Math.round((freqToMidiFloat(freq) - midi) * 100);
    const t = isNewAttack ? this.pendingOnset : this.run.start;
    this.pendingOnset = -1;
    this.lastMidi = midi;
    this.lastEmit = f.t;
    this.emit({ t, midi, cents, freq });
  }
}

/** Microphone capture + YIN analysis every ~20 ms. */
export class Listener {
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  /** High-resolution spectrum analyser (for chord checks). */
  spectrum: AnalyserNode | null = null;
  /** Short-window spectrum for strum (chord) detection. */
  chroma: AnalyserNode | null = null;
  private timer: number | null = null;
  private wake: { release: () => Promise<void> } | null = null;
  private buf = new Float32Array(2048);
  onFrame: ((f: Frame) => void) | null = null;

  get running(): boolean {
    return this.timer !== null;
  }

  async start(): Promise<void> {
    const c = audioCtx();
    if (!c) throw new Error('Audio is not available in this browser.');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the microphone.');
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const src = c.createMediaStreamSource(this.stream);
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 2048;
    src.connect(this.analyser);
    this.spectrum = c.createAnalyser();
    this.spectrum.fftSize = 32768;
    this.spectrum.smoothingTimeConstant = 0;
    src.connect(this.spectrum);
    this.chroma = c.createAnalyser();
    this.chroma.fftSize = 8192;
    this.chroma.smoothingTimeConstant = 0;
    src.connect(this.chroma);
    this.timer = window.setInterval(() => this.tick(), 20);
    await this.lockScreen();
    document.addEventListener('visibilitychange', this.onVisible);
  }

  private onVisible = () => {
    if (document.visibilityState === 'visible' && this.stream) void this.lockScreen();
  };

  private async lockScreen(): Promise<void> {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
      this.wake = (await nav.wakeLock?.request('screen')) ?? null;
    } catch {
      /* wake lock not available */
    }
  }

  private tick(): void {
    const c = audioCtx();
    if (!this.analyser || !c) return;
    this.analyser.getFloatTimeDomainData(this.buf);
    let s = 0;
    for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
    const rms = Math.sqrt(s / this.buf.length);
    const r = detectPitchYin(this.buf, c.sampleRate, { minFreq: 70, maxFreq: 1100 });
    this.onFrame?.({ t: c.currentTime, rms, freq: r.frequency, conf: r.confidence });
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    this.analyser = null;
    this.spectrum = null;
    this.chroma = null;
    document.removeEventListener('visibilitychange', this.onVisible);
    void this.wake?.release().catch(() => undefined);
    this.wake = null;
  }
}
