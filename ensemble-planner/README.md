# Ensemble Planner

An offline-first web app (PWA) for writing the performance script of a chamber music evening: slides, narration and music cues in one place, printable for everyone involved.

## Features

- **Cue-based script.** Each cue can have a slide image, narration, music (piece, composer, instruction, audio, score pages), stage and tech notes, credits and a duration.
- **Production details.** Title, date, venue, performers and general notes.
- **Media.** Large images are downscaled automatically. Audio files are kept as they are. Score PDFs are converted to page images so they can be printed.
- **Undo and redo**, plus reordering cues by drag-and-drop on desktop or with the arrow buttons on touch devices.
- **Autosave** to the browser's IndexedDB. Nothing is uploaded anywhere.
- **Collapsible sections.** Slide, narration, music and stage notes fold away in the editor when you don't need them (the state is remembered; a one-line preview stays visible). This only affects the editor, never the printouts.
- **Role-specific printouts.** *Print / PDF* opens an options dialog (layout, A4 or Letter, text size, what to include); choose "Save as PDF" as the printer destination to get a file:
  - Full script, as a storyboard (slide on the left, narration on the right)
  - Narrator script (large type, chapter headings, music callouts placed in the text)
  - Technician cue sheet
  - Musician run sheet (with score pages)

### Narration conventions

- A paragraph written as `[Chapter title]` becomes a chapter heading in print.
- `(Text in round brackets)` is a performance direction and prints in a lighter style; it is not read out.
- To place a music cue inside the narrator script, quote the trigger words in the music instruction, e.g. `Starts after “Let's buy a stroller!”`. The cue appears right after that phrase. If no phrase is quoted, it appears at the top of the cue.
- **Works offline** and can be installed as an app.

## File formats

| File | Contents | Use it for |
|------|----------|------------|
| `.ensemble` | A ZIP containing `script.json` and a `media/` folder | Saving, sharing and continuing work, with everything included |
| `.json` | Only `script.json` (text and structure, without media) | Diffs, version control, quick review |

A `.ensemble` file can be opened with any unzip tool. `script.json` has a `formatVersion` field, so future versions of the app can migrate older files.

```json
{
  "formatVersion": 1,
  "meta": { "title": "", "date": "", "venue": "", "performers": [{ "name": "", "role": "" }], "notes": "" },
  "cues": [{
    "id": "c1", "number": "1", "title": "",
    "slide":     { "mediaId": "m1", "caption": "" },
    "narration": { "text": "", "speaker": "" },
    "music":     { "piece": "", "composer": "", "audioId": null, "scoreIds": [], "instruction": "" },
    "techNotes": "", "durationSec": 180, "credits": ""
  }],
  "media": { "m1": { "file": "media/m1.jpg", "type": "image/jpeg", "name": "river.jpg" } }
}
```

## Running locally

The service worker needs HTTPS or `localhost`:

```bash
cd ensemble-planner
python3 -m http.server 8080
# open http://localhost:8080
```

## Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| Ctrl/Cmd + Z | Undo |
| Ctrl/Cmd + Shift + Z, Ctrl/Cmd + Y | Redo |
| Ctrl/Cmd + S | Save `.ensemble` |
| Ctrl/Cmd + P | Open the print options |
| Alt + Up/Down (in the cue list) | Move the focused cue |

## Notes

- Browser storage is limited. The app warns when a project's media goes over 200 MB. Save an `.ensemble` file regularly.
- On iOS and iPadOS, open files through **Open a file**, because opening `.ensemble` files directly with the installed app is not supported there. The file picker there is deliberately unfiltered, since iPadOS greys out file types it does not know.
- Saved files are named `<title>_<YYYY-MM-DD>_<HHmm>.ensemble` (local time), so each save is a separate, sortable version.
- Bump `CACHE` in `sw.js` when you deploy changes, so installed apps pick them up.

## Third-party libraries (vendored for offline use)

- [JSZip](https://stuk.github.io/jszip/) 3.10.1 (MIT)
- [pdf.js](https://mozilla.github.io/pdf.js/) 4.10.38 (Apache-2.0)
