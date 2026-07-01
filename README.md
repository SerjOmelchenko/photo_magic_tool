# ✦ Photo Magic Tool

A minimal, browser-based tool to batch-prepare photos. Upload one or many
JPEG/PNG images, square them to a 1:1 format with clean white borders, and
compress them to the smallest possible size while keeping great quality —
then export everything back to your laptop.

Everything runs **100% in your browser**. No photos are uploaded to any server.

## Features

- **Square to 1:1** — adds equal white borders (top/bottom for landscape,
  left/right for portrait) until the image is perfectly square.
- **Smart compression** — re-encodes to a minimal file size at a quality you
  control. Defaults to a high-quality 82%, which is typically visually lossless.
- **Bulk upload** — drag-and-drop or browse many files at once.
- **Before → after sizing** — every image shows its original size, new size,
  and the percentage saved, plus running totals in the sidebar.
- **Before/after preview** — click any thumbnail to compare full-size.
- **Export** — download a single image, or grab everything as one `.zip`.
- **Formats** — JPEG and PNG in, JPEG or PNG out (or match the input).

## Running it

No build step, no dependencies to install. Just open the app:

```bash
# Option A — open directly
open index.html          # macOS
xdg-open index.html      # Linux

# Option B — serve locally (recommended, avoids any file:// quirks)
python3 -m http.server 8000
# then visit http://localhost:8000
```

> The app is fully self-contained — JSZip (used for the ZIP export) is
> vendored in `vendor/`, so everything works offline with no CDN or install.

## How it works

| Action        | Technique |
|---------------|-----------|
| Square to 1:1 | The image is drawn centered onto a square canvas (`side = max(width, height)`) filled with white. |
| Compress      | The canvas is re-encoded with `canvas.toBlob(...)`. For JPEG the quality slider maps directly to the encoder quality; PNG output stays lossless. |
| Export        | Individual downloads use an object URL; "Export all" bundles the results with [JSZip](https://stuk.github.io/jszip/). |

Because JPEG is a lossy format, choosing JPEG output (or "Match input" on a
JPEG source) gives by far the smallest files. PNG output is kept lossless, so
its savings come mainly from re-encoding and squaring.

## Project structure

```
index.html          # markup / layout
css/styles.css      # styling (dark, minimal UI)
js/app.js           # all logic: load, process, preview, export
vendor/jszip.min.js # bundled ZIP library (offline)
```
