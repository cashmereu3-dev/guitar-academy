# Guitar Academy

guitaracademy.online · A 12-month electric guitar program plus a practice coach that listens through the mic.

## Pages
- `index.html` — landing page
- `program.html` — the 12-month program (6 phases, lessons, tap-to-hear charts, metronome, checkpoints)
- `app.html` — the practice app
  - **Today**: a 15-minute session built from your weakest skills
  - **Coach**: exercises graded note by note (clean / sharp / flat / wrong fret / wrong string), timing mode, auto tempo (+5 BPM after 3 runs at 90%+)
  - **Songs**: 120 practice songs placed with the lesson they train (Phases 1–5). Play along and the coach grades every note and strum: *Follow me* waits for each note, *With click* runs at 50/75/100% speed, *With band* plays the backing track (use headphones). Bends and slides count when they reach the target; chords are graded from the ringing pitch classes. Data: `public/songs/library.json`, audio: `public/songs/audio/`
  - **Chords**: strum once, see which strings rang, which were dead, and which should have been silent
  - **Tuner**: needle tuner + reference tones
  - **Progress**: streak, weekly minutes, skill tree, accuracy chart, before/after recordings
  - **Sound check**: learns the room's noise level
- `privacy.html` — privacy policy (audio and progress stay on the device)

Installable from the browser (manifest + service worker) and works offline.

## Run
```
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
```
The mic needs `https://` or `localhost`.

## Code map
- `src/audio/` — YIN pitch detection, mic listener + note tracker, guitar synth
- `src/lib/store.ts` — local progress store (localStorage + IndexedDB recordings)
- `src/lib/chords.ts` — chord shapes and the per-string ring/dead analysis
- `src/app/` — screens
- `src/app/songData.ts` — song library types, target building, note/bend/slide grading, chord (chroma) grading
- `src/app/Songs.tsx`, `SongTab.tsx` — song browser, play-along coach, live tab with per-note results
