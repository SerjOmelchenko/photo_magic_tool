---
name: verify
description: Build/launch/drive recipe for verifying PixSqueeze changes in a real browser.
---

# Verifying PixSqueeze

Pure static app (no build step). Serve it, then drive it with Playwright
against the pre-installed Chromium.

## Launch

```bash
python3 -m http.server 8642   # from the repo root (ES modules need HTTP)
```

## Drive

- `npm install playwright-core` in a scratch dir, launch with
  `chromium.launch({ executablePath: "/opt/pw-browsers/chromium" })`.
- Compression runs in a Web Worker with vendored WASM codecs — it works
  headless; wait for each card's `.badge` to become visible (up to 60s).
- Add photos without a real file picker by generating PNG bytes in Node
  (minimal encoder with level-0 deflate so recompression always shrinks
  them, avoiding the "kept original" path when you need real re-encodes).

## Google Drive integration

Fully testable offline by mocking Google with `page.route`:

- `https://accounts.google.com/gsi/client` → stub
  `google.accounts.oauth2.initTokenClient` that calls `cfg.callback({
  access_token, expires_in })`.
- `https://www.googleapis.com/drive/v3/files` (list),
  `.../files/<id>?alt=media` (download),
  `https://www.googleapis.com/upload/drive/v3/files*` (POST copy /
  PATCH replace) → fulfill with JSON / PNG bytes; capture the multipart
  meta part to assert names and parents.
- The Client ID normally comes from `js/drive-config.js` (set by the
  site owner). To test the one-click flow, intercept `**/js/drive-config.js`
  and fulfill with `export const DRIVE_CLIENT_ID = "x.apps.googleusercontent.com";`.
  Without it, the picker falls back to a bring-your-own-ID setup view
  (per-browser override in `localStorage` key `pixsqueeze-gdrive-client-id`).
  The token is memory-only, so after a reload one click must re-trigger
  sign-in.
- Native `confirm()` guards "Replace originals" — handle `page.once("dialog", d => d.accept())`.

Flows worth driving: setup → sign-in → list/search/select → add;
per-card "Drive" save-as-copy; topbar "Save to Drive" replace; Escape
closes the modals.
