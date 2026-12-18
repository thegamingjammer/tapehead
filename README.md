# Tapehead

A VHS deck and a CRT television for your PC. Load any video or image and watch it the way it looked on a worn rental tape and a tube TV in 1994. You can then export the result as a new video with the tape sound baked in.

Every stage of the old signal chain is simulated and every effect has its own switch and slider: 118 controls across 11 sections, plus 13 ready-made looks to start from.

![Tapehead](docs/screenshot.jpg)

![Worn out rental, Late night static and Arcade monitor](docs/looks.jpg)

## Download

Grab the latest build from the [Releases](../../releases) page:

- `Tapehead-Setup-1.0.0.exe` installs Tapehead with a Start menu shortcut.
- `Tapehead-Portable-1.0.0.exe` runs from anywhere, nothing to install.

The builds are not code signed, so Windows SmartScreen may warn the first time. Choose "More info", then "Run anyway".

## What it does

The picture goes through the same steps a real signal did, in order, and each section of the rack can be switched on and off.

| Section | What you get |
| --- | --- |
| Input | Frame shape (4:3 or 16:9), fill, fit or stretch, zoom, input gain, line count (240 for consoles and arcades, 480 NTSC, 576 PAL), export frame rate |
| Tape playback | SP, LP and EP tape speeds, luma and chroma bandwidth, color shift and delay, vertical color smear, edge enhancement halos, highlight streaking, saturation, color phase, black lift, white crush, dub generations (each one runs the tape stage again) |
| Tape noise | Luma noise, grain, chroma noise and blotch size, snow, dropouts with length and dark bias, noise on pause |
| Tracking | Tracking error band with height, speed and count, head switching noise, horizontal jitter, line wave and its frequency, skew, vertical jitter, vertical roll |
| Tape damage | Overall wear, creases that travel down the picture, wrinkled tape, clogged heads, color flicker |
| Static and reception | Weak signal, analog static with grain size, ghosting with delay, RF interference patterns, hum bars, composite dot crawl and rainbowing, what a lost signal looks like (static, blue screen or black) |
| Glitch events | Random tracking slips, tape chews, dropout bursts, signal loss, picture roll, head clogs, color drops and jitter bursts, with rate, intensity and a seed so the same glitches land in the same places every time |
| VCR deck and OSD | PLAY, PAUSE, FF and REW text, tape counter or time remaining, camcorder date and time stamp, blinking REC, channel number, your own text, OSD size and shadow, the look of pause and search |
| TV picture | Brightness, contrast, color, tint, sharpness, color temperature, gamma |
| CRT tube | Screen curvature, overscan, rounded corners, scanlines, beam width and bloom, aperture grille, slot mask and shadow mask, mask strength and size, convergence error, halation, glass diffusion, phosphor persistence, interlace combing, flicker, vignette, glass reflection, plastic bezel |
| Audio | Tape hiss, wow, flutter, treble loss, bass cut, mains hum at 50 or 60 Hz, tape saturation, mono, dropout dips, static on glitches |

### Looks

Bypass, Rental copy, Taped off TV, Worn out rental, Fifth-gen dub, Home camcorder, Chewed tape, Bad tracking, Late night static, Arcade monitor, Studio monitor, Found footage and Broken TV. Change anything and save it as your own look. Looks can be exported and shared as small JSON files.

### Hit the tape

The eight pads under the transport fire a glitch right now, on top of the random ones. Every hit is remembered at its place in the video, so it shows up again in the exported file exactly where you played it.

### Export

MP4 (H.264), MOV (ProRes 422 HQ) or WebM (VP9), from 480 lines up to 2160 lines (2880 × 2160 for 4:3, 3840 × 2160 for 16:9), at three quality levels, with any start and end point. Still images export as a clip of the length you pick. The tape audio is processed in the export too. ffmpeg is built in, so nothing else needs installing.

### Everything else

- A compare split, so you can drag between the clean source and the processed picture
- TV mode, which fills the screen with just the picture
- A power button with the CRT switch-on and switch-off animation
- Snapshots saved as PNG at full size
- Undo and redo for every change
- Drag and drop to open files
- Formats Chromium can't play (AVI, MKV with odd codecs, old MPEG) are converted on open

## Keyboard

| Key | Action |
| --- | --- |
| Space | Play or pause |
| J, K, L | Rewind, pause, fast forward |
| , and . | Step one frame back or forward |
| Left, Right | Seek 5 seconds (hold Shift for 30) |
| Home | Stop and go back to the start |
| 1 to 8 | Hit the tape with a glitch |
| C | Compare split |
| F | TV mode (Esc leaves it) |
| S | Snapshot |
| M | Mute |
| P | TV power |
| Ctrl+O | Open a file |
| Ctrl+E | Export video |
| Ctrl+S | Save the current look |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+F | Find a control |

On any slider: drag, Shift+drag for fine steps, double-click to reset, or click the number to type a value.

## Build from source

You need Node.js 20 or newer.

```
npm install
npm start
```

To build the Windows installer and portable exe into `dist/`:

```
npm run dist
```

## How it works

Tapehead is an Electron app. The picture runs through a chain of WebGL2 shader passes in floating point:

1. **Encode.** The source is converted to YIQ at the tape's line count.
2. **Composite.** The NTSC color subcarrier is modulated and decoded again, which gives the dot crawl and rainbow artifacts.
3. **Tape.** This pass handles timebase errors per line, luma and chroma bandwidth, edge enhancement and highlight smear. It runs once per dub generation.
4. **Damage.** Noise, snow, dropouts, tracking errors, ghosting, interference, static, head clogs, signal loss, the TV controls and the deck OSD are added here.
5. **Temporal.** This pass covers phosphor persistence and interlace combing.
6. **CRT.** Beam-shaped scanlines, the phosphor mask, curvature, convergence, halation, reflection and the bezel come last.

Random glitches come from a seed and the video's own clock, so the preview and the export always match. Audio runs through a Web Audio chain live and through the same chain offline when exporting. ffmpeg decodes and encodes the video frames.

## Licence

Tapehead is released under the MIT licence, see [LICENSE](LICENSE).

The app includes an unmodified ffmpeg binary from the [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) package, built by gyan.dev. ffmpeg is a separate program licensed under the GPL v3, and its licence ships next to the binary inside the app. Its source code is available from [ffmpeg.org](https://ffmpeg.org/download.html).
