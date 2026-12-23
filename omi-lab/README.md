# Omi lab

A test page for the Omi pendant, kept apart from the Nowness app. Open it in Chrome on Android:
https://nowness.montellebay.com/omi-lab/ (once merged to main)

- **Connect**: Web Bluetooth to the pendant (close the Omi app first; the pendant talks to one app at a time).
- **Live recording**: a session runs from connect to disconnect (pendant off or out of range). Double tap pauses and
  resumes (audio while paused is thrown away); the pendant buzzes short on pause, long on resume. Sessions play in the
  page and download as `.ogg` (Opus, no re-encoding).
- **Pendant storage** (firmware 3.0.20+ ring buffer): how much audio is waiting to sync, and a sync speed test that copies
  the oldest waiting audio, times it, and splits it into stretches by gaps in the pendant clock.
- **Clear pendant storage**: the only command that changes the pendant. It sends CLEAR (0x13) after an in-page "Yes, delete it"
  and deletes everything waiting to sync. Apart from that the page never sends advance or delete commands.

Protocol details come from BasedHardware/omi (`app/lib/services/devices/ring_protocol.dart`, `models.dart`,
`connectors/omi_connection.dart`, firmware `button.c`). Pure helpers are in `protocol.js`; tests:
`node --test tests/omi-lab.test.mjs` (needs ffmpeg).
