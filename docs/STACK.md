# Stack

| Layer | Choice |
| ----- | ------ |
| Bundler | Vite 6 |
| Sheet music | OpenSheetMusicDisplay (MusicXML → SVG) |
| Audio | WaveSurfer.js 7 |
| Cursor sync (v0) | OSMD cursor position vs. audio time using a linear mapping over the cursor step count |

## Possible next steps

- Beat- or time-stamp ↔ measure mapping (JSON or in-app editor).
- Richer collaboration and server-side project storage (beyond the current SQLite API).
