# Nowness
A calm, audio-first place to think out loud on a phone (Android and iPhone), at https://nowness.montellebay.com.
Cards live on the phone and, after Google sign-in, in the person's own Google Drive. It may go public. README.md says what
it does; docs/ holds the data formats. Sign-in, shared vibes and bug reports are in montellebay/backend (`apps/nowness`).

# Phase: steady
People's cards are in it, sometimes as the only copy. So: work on a branch, checks pass before merge, and anything
phone-only is tried on a phone. Wording and looks can still move fast. In `myomi/` and `omi-lab/` (only I use them): explore,
so try things freely, but they publish together with the app and the same checks run.

# How to take an ask
- If the purpose is not clear, ask one question, then build.
- An open ask ("try something", or loosely worded on purpose): use your own judgement and go past what I described.
  Afterwards list the choices you made, so I can keep or drop each.
- An exact ask: build only that.
- A new screen or flow: sketch it and show me first. Names, wording and looks: give me a few to react to.
- Any guess in how it works (timing, "the phone probably does…", a silent fallback): show me the guess and the certain
  alternative before building. Never guess where cards, sign-in or Drive are touched.
- A phone bug: search known iOS, Android and browser bugs before experimenting. Say when a fix is only a theory.

# Commands
- Logic tests: `node --test tests/*.test.mjs` (needs ffmpeg), and `python3 -m unittest discover myomi/mac` (needs numpy)
- Browser check: `node tools/check.mjs` (needs Playwright). Makes a card, then opens it again with no network.
- GitHub runs all of them on every pull request and on main.
- Preview: each pull request gets a link in a comment (Cloudflare Pages), a separate empty copy without sign-in or sync.
- Publish: merge to main, never by hand. GitHub numbers and publishes it once the checks pass. Never edit the version:
  it says "preview" everywhere except on the live app.
- Roll back: "Revert" on the merged pull request, then merge the new one it makes.
  Never revert a change that raised `VERSION` in js/db.js: older code cannot open the newer card store. Fix forward instead.

# Done means
- The checks pass on GitHub. A bug fix brings a test that fails without it, or says why it can't have one.
- The pull request ends with 1 to 3 steps to try on my phone, on the preview where it can be tried there. README is updated with it.
- A new file the app loads is added to `SHELL` in sw.js, or the app will not open offline.

# House rules
- Plain HTML, CSS and JS, no build step, no framework. Libraries are copied into `js/vendor/`.
- The interface is in English, lowercase, few and plain words. Button words are the same in every vibe and never flip meaning.
- What people say and write can be English and 中文 in one sentence. Chinese that we make ourselves is Traditional.
- Card data: old cards must keep opening. Change the format only with docs/DATA.md.
- This repository is public: no keys, emails, recordings or cards in it.
- New or redrawn pictures cost money: ask before making any, with how many and about what they cost. Make as few as you can.
- My messages are often dictated: match an odd name to the nearest real one and say which.

# Gotchas
- iPhone: live words need iOS 27.3.1, and a home-screen app that reopens the microphone can get silence (js/session.js).
- The browser check is Chrome only. It says nothing about iPhone, a real voice, Google sign-in or looks.
