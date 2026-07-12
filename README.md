# »« PixSqueeze

Compress photos to the smallest good-looking size — entirely in your
browser. Drop in JPEG, PNG or WebP images (files, folders, or straight from
the clipboard), squeeze them with best-in-class codecs, compare before and
after down to the pixel, and export everything as a `.zip`.

**100% private.** No uploads, no server, no third-party requests. Every
byte stays on your machine. (The optional Google Drive integration talks
to Google's API directly from your browser — see below.)

## Compression

- **Smart mode** *(default)* — measures each photo with SSIM (a perceptual
  similarity metric) and binary-searches the strongest compression that
  still looks identical. Three levels: *Max savings*, *Balanced*,
  *Pristine*. Every photo gets its own optimal quality.
- **Best-in-class codecs** — JPEG is encoded with **MozJPEG** and PNG is
  optimized with **oxipng**, both running as WebAssembly (vendored from
  [jSquash](https://github.com/jamsinclair/jSquash) / Google's Squoosh).
  Typical results: PNGs shrink ~50–60% more than with the browser's built-in
  encoder. Falls back to canvas encoders automatically if WASM is
  unavailable.
- **Manual mode** — one quality slider, live-previewable per photo.
- **Target size mode** — set a per-photo budget (e.g. 200 KB); the highest
  quality that fits is found automatically, and photos that can't fit are
  flagged.
- **Never-enlarge guard** — if recompressing would make a file *bigger*
  (common with already-optimized files), the original bytes are kept and
  the card says *"kept original"*. Output is never worse than input.
- **Resize** — cap the longest side (2560/1920/1280 px) with high-quality
  stepped downscaling; the biggest single lever for large photos.
- **Formats** — Auto (keep each photo's format), **Smallest** (encodes both
  WebP and JPEG, keeps the smaller), WebP, JPEG, or lossless PNG.

## Google Drive integration

Compress photos that live in Google Drive without ever routing them
through a server:

- **Add from Google Drive** (in the dropzone) — one click opens the
  normal Google sign-in popup, then a picker lists every JPEG/PNG/WebP
  in your Drive with thumbnails, dimensions and file sizes. Search by
  name, select any subset (running total shown), and they're downloaded
  straight into the browser for compression.
- Compressed results can be **downloaded**, **saved back to Drive as
  copies** (`photo-squeezed.jpg` next to each original) or used to
  **replace the originals** (previous content stays in Drive's version
  history, typically 30 days). Per photo via the card's *Drive* button,
  or in bulk via *Save to Drive* in the top bar.
- **No secrets, nothing stored server-side.** There is no PixSqueeze
  backend: the OAuth access token lives in memory only, so every visit
  starts with a fresh Google sign-in, and all Drive bytes flow
  browser ↔ `googleapis.com` directly. Nothing about your Drive is
  persisted anywhere.

**Setup — once per deployment, by the site owner** (end users never see
this): Google requires apps that access Drive to identify themselves
with an OAuth **Client ID** — a public identifier, not a secret, so it's
safe to commit. Create a Google Cloud project → enable the **Google
Drive API** → configure & publish the OAuth consent screen → create an
*OAuth client ID* of type *Web application* with your site's origin
(e.g. `https://<user>.github.io`, plus `http://localhost:8000` for local
dev) in *Authorized JavaScript origins* → paste it into
[`js/drive-config.js`](js/drive-config.js). From then on visitors just
click *add from Google Drive* and sign in. (If no Client ID is
configured, the picker falls back to letting each user paste their own,
kept in their browser's `localStorage`.)

## Guided, transparent UX

- The main **Compression** panel reads in plain language: pick Smart /
  Manual / Target size and you're done. Advanced borders & layout options
  are tucked away in a collapsed panel (with an "on" badge when active).
- Every card shows before → after sizes, percent saved, output dimensions,
  and the quality that was chosen for that specific photo.
- **Evolved before/after comparison** — click any photo for a full-screen
  overlay with a draggable divider (original on the left, compressed on the
  right), size labels on both sides, *Fit* and *100%* zoom for
  pixel-level inspection, and keyboard support.
- **Live "Try quality"** — inside the comparison, scrub a quality slider to
  re-encode that photo on the fly and see exactly what any setting would
  look like and weigh, then *Apply to all*.
- Bulk everything: drag-and-drop files or whole folders, browse, or paste.
  Settings are remembered between visits (locally).

## Engineering notes

- **No build step, no framework, no server** — plain HTML/CSS/JS modules.
  JSZip, MozJPEG, oxipng and the Inter font are all vendored, so the app
  works fully offline once loaded.
- **Web Worker pipeline** — decode, SSIM search and encoding run off the
  main thread (OffscreenCanvas + `createImageBitmap`); the UI stays
  responsive during bulk jobs. Falls back to the main thread automatically.
- **Bounded memory** — images are decoded per job and released immediately.
- **EXIF orientation** is applied explicitly; phone photos keep their
  rotation.
- **Canvas limits** — oversized images are scaled to safe canvas bounds
  instead of silently producing blank output.
- Race-free reprocessing: every settings change bumps a generation counter;
  stale results are discarded and re-run.
- oxipng's multithreaded build needs COOP/COEP headers that GitHub Pages
  can't serve, so the single-threaded build is used (see
  `js/vendor/jsquash/README.md`).

## Running it locally

The app uses ES modules, so serve it over HTTP (opening `index.html` via
`file://` won't work in most browsers):

```bash
python3 -m http.server 8000
# or: npx http-server -p 8000
# then visit http://localhost:8000
```

## Deploying to GitHub Pages

Pure static files — GitHub Pages hosts it for free:

1. Push these files to the repository (a `.nojekyll` file is included).
2. Go to **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **Deploy from a branch**.
4. Pick the branch and the **`/ (root)`** folder, then **Save**.
5. After a minute the site is live at `https://<user>.github.io/<repo>/`.

All asset paths are relative, so it works from a project subpath out of
the box.

## How it works

| Step | Technique |
|------|-----------|
| Decode | `createImageBitmap(file, { imageOrientation: "from-image" })` in a Web Worker |
| Smart quality | Binary search over quality; each candidate is decoded and scored with windowed SSIM against the original (on a ≤768px proxy for speed) |
| Encode | MozJPEG / oxipng WASM (canvas encoders as fallback); target-size mode binary-searches the quality; a guard keeps the original file whenever re-encoding would be larger |
| Layout (advanced) | The image is drawn centered onto a canvas padded to the target aspect ratio plus the extra border, filled with the border color |
| Resize | Iterative halving + `imageSmoothingQuality: "high"` for crisp downscales |
| Export | Object URLs for single downloads; [JSZip](https://stuk.github.io/jszip/) for "Export all" |

## Project structure

```
index.html               # markup / layout
css/styles.css           # styling (dark, minimal UI)
js/app.js                # UI, state, queue & orchestration
js/pipeline.js           # compression pipeline: SSIM smart mode, codecs, geometry
js/worker.js             # Web Worker wrapper around the pipeline
js/drive.js              # Google Drive REST client (browser-only OAuth, no server)
js/drive-ui.js           # Drive photo picker & save-back dialogs
js/drive-config.js       # site owner's OAuth Client ID (public, set once)
js/vendor/jszip.min.js   # vendored JSZip 3.10.1 (zip export)
js/vendor/jsquash/       # vendored MozJPEG + oxipng WASM codecs (Apache-2.0)
fonts/                   # self-hosted Inter (OFL)
favicon.svg, .nojekyll   # static bits for GitHub Pages
```

---

Created by [serhiiomelchenko.com](https://serhiiomelchenko.com).
