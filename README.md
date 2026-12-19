# Pomodoro

A calm, full-screen Pomodoro timer meant to run on a second monitor while you study — with Spotify playlists for focus and break time.

**Live:** https://linoking09.github.io/pomodoro-premium/

## Features

- Modes (focus/break/long break): **Classic** 25/5/15, **Deep Work** 50/10/30, **Flow State** 90/20/40, plus **your own modes**: the **Custom** button folds out a bar with them — name and times per mode, ✎ to change or delete one later, **+** at the end to make a new one; when they don't fit in one row they continue below. Keys 1–9 pick a mode
- Long break after every N sessions (default 4), shown as dots under the phase label
- Two themes: **Midnight** (dark blue, default) and **Pomodoro** (red); the colors shift subtly during breaks
- Spotify: one playlist for focus, one for breaks, each with **Shuffle** or **Continue where I left off**. Any playlist or album works: search, paste a share link, or use what is currently playing. Music fades out/in between phases (on devices that allow volume control). Playback runs on any device of your account (e.g. your phone on a Bluetooth speaker)
- Chime + optional desktop notification when a phase ends, auto-start options
- Controls fade out while the timer runs, screen wake lock, fullscreen
- Keeps switching phases while the tab is in the background; if the browser put the tab to sleep, it catches up the moment it wakes (music included)
- Current song with its playback time in the corner
- “What are you working on?” line and a daily session counter
- **Schedule** (calendar icon, bottom left): plan your sessions like a timetable. Each entry is a session plus its break, with start and end times, its own topic and its own preset (Classic, Deep Work, Flow State or one of your own modes). The timer follows the plan; the active entry is highlighted and finished ones slide out after 5 seconds. Every session can get its own start time (e.g. one at 16:00 after a free afternoon — the gap shows as "Free"): the big timer counts down to it, then the session and its music start by themselves (can be turned off in Settings). The last session has no break after it
- **Now playing**, as **Simple Player** (one line) or **Advanced Player** (Settings → Appearance): album cover, song progress, play/pause, previous/next, save to Liked Songs and a fold-out “Up next” queue (`N` = next song)
- **Background colour from the album cover** (Settings → Appearance, optional); background colours fade softly into each other
- **Background animations** (Settings → Appearance → + Animation): Aurora, Starry sky, Rain, Snow, Bokeh lights, Fireflies, Waves, Constellations, Ripples — combine up to three, with a strength slider. Colours follow the theme, the break colours and the album cover
- **Separate volume for focus and breaks** (optional; not on Apple devices — Spotify doesn't allow volume control there)
- **Music per planned session** (optional): each session in the schedule can have its own playlist, e.g. classical for chemistry
- Two minutes before a planned start the app checks that Spotify is open on a device and warns you if not; if your chosen device is offline, the music plays on another one that is online
- **Ambient sound** without Spotify (Settings): rain, ocean waves, fireplace, brown/pink/white noise — generated in the browser, fades in and out with the timer, optionally also during breaks
- **Installable app** (PWA): add it to your home screen / install it in Chrome or Edge — opens in its own window and works offline
- **Mini timer** (Chrome/Edge on a computer, `M`): a small window that floats above all other windows — timer, topic, pause, +5 and skip
- Drag sessions by their handle to reorder them (or focus the handle and use ↑ ↓)
- **Templates** (bookmark icon in the schedule): save a schedule you repeat often — topics, presets and clock start times — and load it again with one click
- **+5 min** button under the controls makes the current phase longer; the schedule moves along
- **Weekly statistics** (chart icon, bottom left): focus time per day, total, daily average, best day and streak, with previous weeks
- Optionally hide the schedule/statistics panels and the music player together with the controls while the timer runs
- Keyboard: `Space` start/pause · `R` reset · `S` skip · `E` +5 min · `1`–`4` modes · `P` schedule · `W` weekly statistics · `T` theme · `F` fullscreen · `M` mini timer · `N` next song

## Spotify setup (one time)

Spotify playback control requires **Spotify Premium**.

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) → **Create app**.
2. Redirect URI: `https://linoking09.github.io/pomodoro-premium/` (exactly as shown in the app's settings). Select **Web API**.
3. Copy the **Client ID** into the app's settings → **Connect Spotify**.

Everything (token, settings, playlist positions) is stored in your browser's localStorage only — there is no backend.

## Deployment

Pushes are deployed by `.github/workflows/deploy.yml`. In the repository go to
**Settings → Pages → Build and deployment → Source: GitHub Actions** once.

Tip for testing: `?speed=60` makes the timer run 60× faster.

## Tests

End-to-end tests (Playwright) cover the timer, the schedule (gaps, reordering, templates), Spotify control with a faked API, statistics, the phone layout, the mini timer and offline mode. They run on every push; the site is only deployed when they pass.

```sh
npm ci
npx playwright install chromium
npm test
```
