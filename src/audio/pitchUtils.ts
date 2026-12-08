/**
 * Pitch and Note Utilities
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export type NoteName = typeof NOTE_NAMES[number];

export interface PitchInfo {
  frequency: number;
  midi: number;
  noteName: NoteName;
  octave: number;
  cents: number;        // -50 to +50 cents relative to nearest semitone
  isInTune: boolean;    // Within +/- 5 cents
  confidence: number;
}

export interface GuitarStringInfo {
  stringNumber: number; // 1 to 6 (1 = high E, 6 = low E)
  noteName: NoteName;
  octave: number;
  frequency: number;
  midi: number;
  label: string;
}

export const STANDARD_GUITAR_TUNING: GuitarStringInfo[] = [
  { stringNumber: 6, noteName: 'E', octave: 2, frequency: 82.41, midi: 40, label: '6th (Low E)' },
  { stringNumber: 5, noteName: 'A', octave: 2, frequency: 110.00, midi: 45, label: '5th (A)' },
  { stringNumber: 4, noteName: 'D', octave: 3, frequency: 146.83, midi: 50, label: '4th (D)' },
  { stringNumber: 3, noteName: 'G', octave: 3, frequency: 196.00, midi: 55, label: '3rd (G)' },
  { stringNumber: 2, noteName: 'B', octave: 3, frequency: 246.94, midi: 59, label: '2nd (B)' },
  { stringNumber: 1, noteName: 'E', octave: 4, frequency: 329.63, midi: 64, label: '1st (High E)' },
];

/**
 * Converts frequency in Hz to musical pitch representation.
 * Standard A4 = 440 Hz (MIDI 69).
 */
export function frequencyToPitch(frequency: number, confidence: number = 1): PitchInfo | null {
  if (frequency <= 0 || isNaN(frequency) || !isFinite(frequency)) {
    return null;
  }

  // MIDI number calculation: 69 + 12 * log2(f / 440)
  const midiFloat = 69 + 12 * (Math.log(frequency / 440) / Math.LN2);
  const roundedMidi = Math.round(midiFloat);
  
  // Cents offset is fractional MIDI difference * 100
  const cents = Math.round((midiFloat - roundedMidi) * 100);

  // Note index from MIDI note number
  const noteIndex = ((roundedMidi % 12) + 12) % 12;
  const noteName = NOTE_NAMES[noteIndex];
  const octave = Math.floor(roundedMidi / 12) - 1;

  return {
    frequency: Math.round(frequency * 10) / 10,
    midi: roundedMidi,
    noteName,
    octave,
    cents,
    isInTune: Math.abs(cents) <= 5,
    confidence,
  };
}

/**
 * Converts a note name and octave into exact frequency (Hz).
 */
export function pitchToFrequency(noteName: string, octave: number): number {
  const cleanName = noteName.toUpperCase().trim();
  const noteIndex = NOTE_NAMES.indexOf(cleanName as NoteName);
  if (noteIndex === -1) return 440;
  
  const midi = (octave + 1) * 12 + noteIndex;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Given a detected frequency, finds the closest guitar string in standard tuning.
 */
export function getClosestGuitarString(frequency: number): {
  targetString: GuitarStringInfo;
  centsDiff: number;
} | null {
  if (frequency <= 0) return null;

  let closestString = STANDARD_GUITAR_TUNING[0];
  let minCentsAbs = Infinity;
  let bestCentsDiff = 0;

  for (const str of STANDARD_GUITAR_TUNING) {
    // Calculate cents difference from this specific target string frequency
    // cents = 1200 * log2(detected / target)
    const centsDiff = 1200 * (Math.log(frequency / str.frequency) / Math.LN2);
    if (Math.abs(centsDiff) < minCentsAbs) {
      minCentsAbs = Math.abs(centsDiff);
      closestString = str;
      bestCentsDiff = Math.round(centsDiff);
    }
  }

  return {
    targetString: closestString,
    centsDiff: bestCentsDiff,
  };
}
