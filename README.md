# Dipper

An open source meditation and neurofeedback app for the Muse 2 headband. Every feature is available to everyone: no account, no subscription, no server. It's a web page that talks to the headband over Bluetooth and keeps your sessions on your own device.

When your mind is busy, the river runs rough. As it settles, the water goes quiet, and a small round bird called a dipper lands on its stone and sings.

> **Early days.** Dipper has been used with one real Muse 2 so far. The Bluetooth code is tested against an emulated Muse 2 and checked against two established open source projects (see [Tests](#tests)). If yours won't connect, Settings has a connection log to copy into a bug report.

## Use it

1. Open <https://afgonczol.github.io/dipper/> in Chrome or Edge.
2. Turn the headband on and close the official Muse app, because the headband only talks to one app at a time.
3. Select **Connect headband** and choose your Muse from the browser's list. Don't pair it in your system's Bluetooth settings first.

No headband to hand? **Use a simulated one** runs everything on made-up signals.

| Where | Works? |
| --- | --- |
| Chrome or Edge on Windows, macOS, ChromeOS | Yes |
| Chrome on Linux | After turning on `chrome://flags/#enable-experimental-web-platform-features` |
| Brave | After turning on `brave://flags/#brave-web-bluetooth-api` |
| Chrome on Android | Yes |
| iPhone and iPad | Safari has no Web Bluetooth. The [Bluefy](https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055) browser adds it |
| Firefox, Safari on Mac | No Web Bluetooth |

After the first visit, the website also opens without a connection. To give it its own icon and window, choose **Install** in Chrome's or Edge's menu (**Add to Home screen** on Android). Each recorded voice is kept the first time you play it. For a guided session you haven't played before, your browser's voice reads instead when you're offline.

The app itself is one HTML file, so on a computer you can also save the page as "HTML only", or build it yourself and take `dist/index.html`. A copy like that always loads the recorded voices from this website.

Sessions stay in the browser you recorded them in, so the page and a saved copy each have their own journal. A backup from Settings moves sessions between them.

## What's in it

- **Mind**: live neurofeedback. Choose what the water follows (calm, alpha, BrainFlow's restfulness model, or focus) and how hard it is.
- **Heart**: hear your own pulse as a drum, with heart rate and variability.
- **Breath**: a visual and audible pacer with five rhythms, and a score for how closely your breathing kept time.
- **Body**: the water reacts to movement.
- **Guided**: eight sessions, recorded in a choice of three voices from the open source [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) speech model. You can write your own too, which your browser's voice reads.
- **Timer**: silence with optional interval bells.
- **Sound**: six soundscapes made in the browser as you listen, or your own audio files.
- **Journal**: a full report for every session, streaks, a daily goal, trends, notes and mood.
- **Lab**: live EEG, spectrum, bands, pulse, posture and electrode contact.
- **Your data**: every session as CSV, the raw EEG, optical and motion signals too, and a backup file of all your sessions and the guided sessions you've written. Raw signals and your own audio aren't in the backup.

### What the official app has that this doesn't

- The library of recorded guided meditations and courses. Those belong to Interaxon and their teachers.
- Sleep tracking and sleep staging.
- Interaxon's own algorithms. Dipper's score is a different calculation, so its numbers won't match theirs.
- Firmware updates. Keep the official app for those.

Only the Muse 2 is supported. The Muse S Athena uses a different data format, and Dipper says so if you connect one.

## How the calm score works

It's a heuristic. Nobody can read calm directly from four electrodes, and a relaxed jaw matters as much as a quiet mind.

1. Four times a second, each electrode's last two seconds are turned into a power spectrum, then into delta, theta, alpha, beta and gamma power. Moments with no contact, lost packets or a big jump, such as a blink, are left out.
2. The **Calm** signal is log alpha, minus 0.6 of log beta, minus 0.4 of log gamma. The weights add up to zero, so overall signal strength cancels out.
3. A 45-second calibration learns what's normal for each electrode today, while you let your mind wander as usual. Everything after that is measured against it. If you calibrate while already very calm, calm gets harder to reach.
4. The result is smoothed and mapped to 0–100, where 50 is your calibration on medium difficulty. From 65 up counts as calm, and below 35 as active.
5. The soundscape's loudness follows the score in even steps, from close to silent when you're calm to about 24 to 34 dB louder when you're busy.
6. A bird means at least eight seconds of steady calm. A recovery means you came back from active.

The formulas are in [`src/session/protocols.ts`](src/session/protocols.ts) and [`src/session/score.ts`](src/session/score.ts). They're short, and meant to be changed.

## Develop

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # type-checks, then writes dist/
```

Every push to `main` is tested, built and published to GitHub Pages. Pull requests run the same tests, browser ones included. In a fork, first set **Settings > Pages > Source** to **GitHub Actions**.

| Folder | What it does |
| --- | --- |
| `src/device` | The Muse's Bluetooth protocol, connecting and reconnecting, the simulator |
| `src/dsp` | Filters, spectra, contact quality, heartbeats, breathing, stillness |
| `src/session` | Feedback signals, calibration, scoring, the session itself |
| `src/audio` | Soundscapes, birds and bells, all synthesised |
| `src/guided` | Guided scripts and the narrator |
| `public/voice` | The recorded guided sessions, made by `tools/record.py` |
| `src/store` | Sessions in IndexedDB, exports, backups, settings |
| `src/ui` | Screens, charts and the river |
| `public/sw.js` | Opens the website without a connection |

## Tests

```sh
npm test           # units, and cross-checks against other projects
npm run build && npm run e2e
```

- **Decoding** is compared with [muse-js](https://github.com/urish/muse-js) on the same packets.
- **Spectra, band powers, restfulness and heart rate** are compared with [BrainFlow](https://github.com/brainflow-dev/brainflow)'s output. `tests/brainflow/make_reference.py` regenerates the reference.
- **Bluetooth** runs the built app in Chrome against an emulated Muse 2: choosing it, subscribing, start-up commands, a dropped link and the reconnect. The emulator can't send notifications, so the sensor packets are handed to the page directly.
- **Loudness** renders the whole audio chain and checks that each quarter of the score's range sounds clearly different from the next.
- **Offline** visits the built app as a website, shuts the website down, and opens it again.
- **Walkthrough** uses the built app from start to saved report, at computer and phone sizes.

`npm run e2e` needs Playwright with Chromium: `npm install --no-save playwright && npx playwright install chromium`.

## Thanks

BrainFlow is a native library that can't run in a web page, so Dipper borrows its restfulness model and uses it as a yardstick. muse-js and [muselsl](https://github.com/alexandrebarachant/muse-lsl) worked out the headband's protocol in the open; raw EEG exports use muselsl's column layout.

Dipper is [MIT licensed](LICENSE). [THIRD-PARTY.md](THIRD-PARTY.md) covers the parts that came from elsewhere.

Dipper isn't made by or connected with Interaxon, who make the Muse. It isn't a medical device, and it can't diagnose or treat anything.
