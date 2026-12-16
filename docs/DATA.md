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
    "text": "",                        // typed main content, if any
    "margin": "river, slowness",       // side note: tags, focus, processing hints (text only)
    "retranscribe": false,             // person asked for a better transcription later
    "recordings": [{
      "id": "mxqr96vinho2yn",
      "mime": "audio/webm;codecs=opus", // iPhone gives audio/mp4
      "startedAt": 1797463323680,       // epoch ms when this recording began
      "duration": 2526,                 // ms of audio, pauses excluded
      "marks": [1695],                  // ms offsets where the person tapped "mark"
      "data": "data:audio/webm;base64,…" // raw audio, untouched (export only)
    }],
    "transcript": {
      "live":   [{ "rec": "mxqr96vinho2yn", "t": 0, "text": "so I was thinking about", "source": "browser-speech" }],
      "edited": null,                   // same shape as live once the person fixes words
      "tidy":   null                    // { text, model, at, from } optional AI tidy layer
    }
  }]
}
```

Layers never replace each other: `live` is what the recognizer heard, `edited` is the person's own fixes, `tidy` is an optional cleaned copy. `t` is the approximate ms offset into the recording where the phrase began (used to jump the audio to that phrase).
