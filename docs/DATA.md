# Nowness data format (v1)

Everything lives on the phone in IndexedDB (`nowness` database). **Settings → export everything** writes one JSON file that other apps and AI agents can read.

```jsonc
{
  "format": "nowness/1",
  "exportedAt": "2026-12-16T23:40:00.000Z",
  "cards": [{
    "id": "mxqr93x3brql14",
    "kind": "moment",
    "createdAt": 1797463322391,      // when the card opened (epoch ms)
    "updatedAt": 1797463328964,
    "settledAt": 1797463400000,       // when the person said "let it settle"; absent while the card is still open
    "text": "",                        // typed main content, if any
    "margin": "#river slowness",       // shown in the app as "afterglow": free text for #tags, focus and notes, written by the person or by an AI agent
    "retranscribe": false,             // person asked for a better transcription later
    "recordings": [{
      "id": "mxqr96vinho2yn",
      "mime": "audio/webm;codecs=opus", // iPhone gives audio/mp4
      "startedAt": 1797463323680,       // epoch ms when this recording began
      "duration": 2526,                 // ms of audio, pauses excluded
      "marks": [1695],                  // ms offsets where the person tapped "mark"
      "lang": "en-US",                  // live-words language when the recording started
      "data": "data:audio/webm;base64,…" // raw audio, untouched (export only)
    }],
    "photos": [{
      "id": "mxqr97ab12cd34",
      "mime": "image/jpeg",
      "takenAt": 1797463325000,         // epoch ms
      "rec": "mxqr96vinho2yn",          // recording it was taken during, or null
      "t": 1200,                        // ms into that recording, or null
      "width": 1920, "height": 1440,
      "seen": { "text": "…", "model": "claude-opus-5-5", "at": 1797463500000 }, // words read from the photo on request; absent until asked
      "data": "data:image/jpeg;base64,…" // export only
    }],
    "transcript": {
      "live":   [{ "rec": "mxqr96vinho2yn", "t": 0, "text": "so I was thinking about", "lang": "en-US", "source": "browser-speech" }],
      "edited": null,                   // same shape as live once the person fixes words
      "tidy":   null                    // reserved for an optional cleaned-up layer (not used now)
    }
  }]
}
```

Layers never replace each other: `live` is what the recognizer heard, `edited` is the person's own fixes, `tidy` is reserved for a cleaned copy later. `t` is the approximate ms offset into the recording where the phrase began (used to jump the audio to that phrase).
