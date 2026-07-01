# ✦ Photo Magic Tool

A fast, private, browser-based tool to batch-prepare photos. Drop in JPEG,
PNG or WebP images (files, folders, or straight from the clipboard), square
them to 1:1 with clean borders — or pad to any aspect ratio — resize, and
compress them to the smallest good-looking size. Then export everything as
a `.zip`.

Everything runs **100% in your browser**. No photos are ever uploaded.

## Features

### Layout & borders
- **Square to 1:1** *(default)* — equal borders (top/bottom for landscape,
  left/right for portrait) until the image is perfectly square. Never crops.
- **More aspect ratios** — pad to 4:5, 3:2 or 16:9, or keep the original.
- **Border color** — white (default), black, or any custom color.
- **Extra border** — add 0–25% breathing room around the photo.

### Compression
- **Quality mode** — one slider; the default 82% is typically visually
  lossless while dramatically shrinking files.
- **Target-size mode** — set a per-image budget (e.g. 200 KB); the tool
  binary-searches for the highest quality that fits it.
- **Never-enlarge guard** — if re-encoding would make a file *bigger*
  (common with already-optimized JPEGs and PNGs), the original bytes are
  kept and the card shows *"kept original"*. Output is never worse than
  the input.
- **Resize** — optionally cap the longest side (2560/1920/1280 px) with
  high-quality stepped downscaling. This is by far the biggest size win
  for web use.
- **Formats** — JPEG, PNG (lossless) and WebP (~30% smaller than JPEG at
  equal quality). "Auto" matches the input format.

### Workflow
- **Presets** — one click for "1:1 white border", "Web optimized",
  "Smallest file" or "Lossless PNG".
- **Bulk everything** — drag-and-drop many files or whole folders, browse,
  or paste from the clipboard.
- **Before → after** — per-image and total size deltas, and a full-size
  before/after comparison on click.
- **Export** — download images individually or all at once as a `.zip`.
- Settings are remembered between visits (locally, in your browser).

## Engineering notes

- **No build step, no framework, no server** — plain HTML/CSS/JS modules.
  The only dependency, [JSZip](https://stuk.github.io/jszip/), is vendored
  locally, so the app works fully offline once loaded.
- **Web Worker pipeline** — decoding and encoding run off the main thread
  (OffscreenCanvas + `createImageBitmap`), so the UI stays responsive during
  bulk jobs. Browsers without worker support fall back to the same pipeline
  on the main thread automatically.
- **Bounded memory** — images are decoded per job and released immediately;
  hundreds of photos won't pin gigabytes of decoded pixels.
- **EXIF orientation** is applied explicitly, so phone photos keep their
  rotation.
- **Canvas limits** — very large images are scaled down to safe canvas
  bounds instead of silently producing blank output.
- Race-free reprocessing: every settings change bumps a generation counter;
  stale results are discarded and re-run.

## Running it locally

The app uses ES modules, so serve it over HTTP (opening `index.html` via
`file://` won't work in most browsers):

```bash
python3 -m http.server 8000
# or: npx http-server -p 8000
# then visit http://localhost:8000
```

## Deploying to GitHub Pages

This app is pure static files — GitHub Pages hosts it for free:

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
| Layout | The image is drawn centered onto a canvas padded to the target aspect ratio plus the extra border, filled with the border color |
| Resize | Iterative halving + `imageSmoothingQuality: "high"` for crisp downscales |
| Compress | `OffscreenCanvas.convertToBlob()`; target-size mode binary-searches the quality; a guard keeps the original file whenever re-encoding would be larger |
| Export | Object URLs for single downloads; [JSZip](https://stuk.github.io/jszip/) for "Export all" |

## Project structure

```
index.html               # markup / layout
css/styles.css           # styling (dark, minimal UI)
js/app.js                # UI, state, queue & orchestration
js/pipeline.js           # pure image pipeline (shared by worker & fallback)
js/worker.js             # Web Worker wrapper around the pipeline
js/vendor/jszip.min.js   # vendored JSZip 3.10.1 (zip export)
favicon.svg, .nojekyll   # static bits for GitHub Pages
```
