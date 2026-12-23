# MyOmi's transcriber on the Mac

`server.py` runs Whisper large-v3 with [faster-whisper](https://github.com/SYSTRAN/faster-whisper).
It listens on `127.0.0.1:8766`; Tailscale gives it a private https address. Only MyOmi's page may use it (it checks the page's
origin and a header), only devices signed in to the owner's Tailscale can reach it, and audio and words stay in memory.
Never use `tailscale funnel` for it: that would open it to the internet.

Setup, in `~/myomi-mac` with its own Python environment (`.venv`, `pip install faster-whisper 'av<16'`):

1. Copy `server.py` there.
2. Try it: `~/myomi-mac/.venv/bin/python ~/myomi-mac/server.py`
3. Private address: `tailscale serve --bg 8766`. It prints the `https://….ts.net` address; that goes into MyOmi, Settings, Your Mac.
4. Start it at login: a LaunchAgent that runs the command in step 2.

The model (3 GB) downloads the first time. It gives its memory back after 2 minutes without work. The Mac has to be awake.
Tests: `python3 -m unittest discover myomi/mac`.
