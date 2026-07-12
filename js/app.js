/* PixSqueeze — UI, state and orchestration.
   Compression runs in js/worker.js (Web Worker + OffscreenCanvas + WASM
   codecs) when available, otherwise on the main thread through the same
   pipeline module. */

import { processImage, loadCodecs } from "./pipeline.js";
import { initDriveUI } from "./drive-ui.js";

// ---- Feature detection ------------------------------------------------------
const WEBP_OK = (() => {
  try {
    return document
      .createElement("canvas")
      .toDataURL("image/webp")
      .startsWith("data:image/webp");
  } catch {
    return false;
  }
})();

// ---- Settings ---------------------------------------------------------------
const SETTINGS_KEY = "pixsqueeze-settings-v1";
const ASPECT_KEYS = ["original", "1:1", "4:5", "3:2", "16:9"];
const MAX_DIMS = [0, 2560, 1920, 1280];
const FORMATS = ["auto", "smallest", "jpeg", "webp", "png"];
const MODES = ["smart", "quality", "target"];
const SMART_KEYS = ["max", "balanced", "pristine"];

const DEFAULTS = {
  mode: "smart", // smart | quality | target
  smart: "balanced", // max | balanced | pristine
  quality: 0.82,
  targetKB: 500,
  maxDim: 0, // 0 = keep resolution
  format: "auto", // auto | smallest | jpeg | webp | png
  // Borders & layout (advanced, off by default)
  aspect: "original",
  background: "#ffffff",
  borderPct: 0,
};

const opts = { ...DEFAULTS, ...loadSettings() };
sanitizeOpts();

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (!raw || typeof raw !== "object") return {};
    const out = {};
    for (const k of Object.keys(DEFAULTS)) {
      if (k in raw && typeof raw[k] === typeof DEFAULTS[k]) out[k] = raw[k];
    }
    return out;
  } catch {
    return {};
  }
}

function sanitizeOpts() {
  if (!MODES.includes(opts.mode)) opts.mode = DEFAULTS.mode;
  if (!SMART_KEYS.includes(opts.smart)) opts.smart = DEFAULTS.smart;
  opts.quality = Math.min(1, Math.max(0.4, opts.quality));
  opts.targetKB = Math.min(20000, Math.max(20, Math.round(opts.targetKB)));
  if (!MAX_DIMS.includes(opts.maxDim)) opts.maxDim = 0;
  if (!FORMATS.includes(opts.format)) opts.format = "auto";
  if ((opts.format === "webp" || opts.format === "smallest") && !WEBP_OK) opts.format = "auto";
  if (!ASPECT_KEYS.includes(opts.aspect)) opts.aspect = DEFAULTS.aspect;
  if (!/^#[0-9a-f]{6}$/i.test(opts.background)) opts.background = DEFAULTS.background;
  opts.borderPct = Math.min(0.25, Math.max(0, opts.borderPct));
}

let saveTimer;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(opts));
    } catch {
      /* private mode etc. — settings just won't persist */
    }
  }, 200);
}

// ---- DOM ----------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const el = {
  dropzone: $("dropzone"),
  fileInput: $("fileInput"),
  browseBtn: $("browseBtn"),
  grid: $("grid"),
  modeSeg: $("modeSeg"),
  smartWrap: $("smartWrap"),
  smartSeg: $("smartSeg"),
  smartHint: $("smartHint"),
  qualityWrap: $("qualityWrap"),
  quality: $("quality"),
  qualityVal: $("qualityVal"),
  targetWrap: $("targetWrap"),
  targetKB: $("targetKB"),
  pngHint: $("pngHint"),
  engineHint: $("engineHint"),
  resizeSeg: $("resizeSeg"),
  formatSeg: $("formatSeg"),
  formatHint: $("formatHint"),
  advPanel: $("advPanel"),
  advBadge: $("advBadge"),
  aspectSeg: $("aspectSeg"),
  swatches: $("swatches"),
  customSwatch: $("customSwatch"),
  customColor: $("customColor"),
  border: $("border"),
  borderVal: $("borderVal"),
  exportBtn: $("exportBtn"),
  clearBtn: $("clearBtn"),
  driveOpenBtn: $("driveOpenBtn"),
  driveSaveBtn: $("driveSaveBtn"),
  statsPanel: $("statsPanel"),
  statCount: $("statCount"),
  statBefore: $("statBefore"),
  statAfter: $("statAfter"),
  statSaved: $("statSaved"),
  progress: $("progress"),
  progressLabel: $("progressLabel"),
  progressFill: $("progressFill"),
  // comparison dialog
  lightbox: $("lightbox"),
  lbClose: $("lbClose"),
  cmpName: $("cmpName"),
  cmpStage: $("cmpStage"),
  cmpFrame: $("cmpFrame"),
  cmpAfter: $("cmpAfter"),
  cmpBefore: $("cmpBefore"),
  cmpClip: $("cmpClip"),
  cmpDivider: $("cmpDivider"),
  cmpTagBefore: $("cmpTagBefore"),
  cmpTagAfter: $("cmpTagAfter"),
  cmpSbs: $("cmpSbs"),
  sbsBefore: $("sbsBefore"),
  sbsAfter: $("sbsAfter"),
  sbsBeforeCap: $("sbsBeforeCap"),
  sbsAfterCap: $("sbsAfterCap"),
  zoomSeg: $("zoomSeg"),
  cmpTry: $("cmpTry"),
  cmpQuality: $("cmpQuality"),
  cmpQualityVal: $("cmpQualityVal"),
  cmpTrySize: $("cmpTrySize"),
  cmpApply: $("cmpApply"),
  cmpHint: $("cmpHint"),
  toast: $("toast"),
};

// ---- Helpers ------------------------------------------------------------
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];
const EXT_RE = /\.(jpe?g|png|webp)$/i;

function isSupported(file) {
  if (ACCEPTED.includes(file.type)) return true;
  return !file.type && EXT_RE.test(file.name);
}

function srcTypeOf(file) {
  if (file.type) return file.type;
  const m = EXT_RE.exec(file.name);
  if (!m) return "image/jpeg";
  const ext = m[1].toLowerCase();
  return ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
}

function fmtBytes(n) {
  if (n == null) return "—";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + " KB";
  return (n / (1024 * 1024)).toFixed(2) + " MB";
}

function extFor(mime) {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

function outName(originalName, mime) {
  const base = originalName.replace(/\.[^.]+$/, "") || "image";
  return `${base}.${extFor(mime)}`;
}

let toastTimer;
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.toast.hidden = true), 2800);
}

function paintRange(input) {
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 100;
  const pct = ((Number(input.value) - min) / (max - min)) * 100;
  input.style.background = `linear-gradient(90deg, var(--accent-strong) 0%, var(--accent-strong) ${pct}%, var(--surface-2) ${pct}%)`;
}

function setActive(container, dataKey, value) {
  container.querySelectorAll("button").forEach((b) => {
    const on = b.dataset[dataKey] === value;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
}

// ---- Items & processing queue --------------------------------------------
const items = new Map();
let seq = 0;

const queue = [];
let inFlight = 0;
const MAX_INFLIGHT = Math.min(4, Math.max(2, (navigator.hardwareConcurrency || 4) - 1));

function jobOpts() {
  return { ...opts, webpOk: WEBP_OK };
}

function requestProcess(item) {
  item.gen++;
  item.status = "queued";
  if (!item.inFlight && !item.queued) {
    queue.push(item.id);
    item.queued = true;
  }
  updateCard(item);
  pump();
}

function pump() {
  while (inFlight < MAX_INFLIGHT && queue.length) {
    const id = queue.shift();
    const item = items.get(id);
    if (!item) continue;
    item.queued = false;
    item.inFlight = true;
    item.status = "working";
    inFlight++;
    updateCard(item);
    engine.job(item, jobOpts(), item.gen);
  }
  updateProgress();
}

function onResult(msg) {
  if (msg.preview) {
    onPreviewResult(msg);
    return;
  }
  const item = items.get(msg.id);
  inFlight = Math.max(0, inFlight - 1);
  if (!item) {
    // Removed while processing — nothing to apply.
    pump();
    return;
  }
  item.inFlight = false;
  if (msg.gen !== item.gen) {
    // Settings changed while this ran; run again with the current ones.
    if (!item.queued) {
      queue.push(item.id);
      item.queued = true;
    }
    pump();
    return;
  }
  if (msg.type === "error") {
    item.status = "error";
    item.errorMsg = msg.message;
  } else {
    applyResult(item, msg);
  }
  updateCard(item);
  updateStats();
  pump();
}

function applyResult(item, msg) {
  // Never-enlarge guard: when nothing changed geometrically and the format is
  // the same, a bigger re-encode is pure loss — keep the original bytes.
  const sameType = msg.mime === srcTypeOf(item.file);
  if (sameType && !msg.geometryChanged && msg.blob.size >= item.file.size) {
    item.outBlob = item.file;
    item.keptOriginal = true;
  } else {
    item.outBlob = msg.blob;
    item.keptOriginal = false;
  }
  item.outMime = msg.mime;
  item.afterSize = item.outBlob.size;
  item.outW = msg.width;
  item.outH = msg.height;
  item.srcW = msg.srcW;
  item.srcH = msg.srcH;
  item.hitTarget = msg.hitTarget;
  item.usedQuality = msg.quality;
  if (item.outUrl) URL.revokeObjectURL(item.outUrl);
  item.outUrl = URL.createObjectURL(item.outBlob);
  item.status = "done";
  item.errorMsg = null;
  item.driveSaved = null; // new bytes — any previous Drive save no longer reflects them
}

function reprocessAll() {
  saveSettings();
  for (const item of items.values()) requestProcess(item);
}

// ---- Engine: worker with main-thread fallback -----------------------------
let engine;
let workerFailed = false;

function reportCodecs(status) {
  document.body.dataset.codecs = `${status.mozjpeg ? "mozjpeg" : "canvas-jpeg"}+${status.oxipng ? "oxipng" : "canvas-png"}`;
  const parts = [
    status.mozjpeg ? "MozJPEG" : "canvas JPEG",
    status.oxipng ? "oxipng" : "canvas PNG",
  ];
  if (WEBP_OK) parts.push("WebP");
  el.engineHint.textContent = `Engines: ${parts.join(" · ")}`;
  el.engineHint.hidden = false;
}

async function decodeLocal(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      /* try without options, then <img> */
    }
    try {
      return await createImageBitmap(file);
    } catch {
      /* fall through */
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not decode image"));
    };
    img.src = url;
  });
}

function makeLocalEngine() {
  loadCodecs().then(reportCodecs);
  const run = (item, o, gen, preview) => {
    decodeLocal(item.file)
      .then((src) =>
        processImage(src, srcTypeOf(item.file), o).finally(() => {
          if (src.close) src.close();
        })
      )
      .then((res) => onResult({ type: "done", id: item.id, gen, preview, ...res }))
      .catch((err) =>
        onResult({
          type: "error",
          id: item.id,
          gen,
          preview,
          message: (err && err.message) || "Processing failed",
        })
      );
  };
  return {
    job: (item, o, gen) => run(item, o, gen, false),
    preview: (item, o, gen) => run(item, o, gen, true),
  };
}

function initEngine() {
  const canWorker =
    typeof Worker === "function" &&
    typeof OffscreenCanvas === "function" &&
    typeof createImageBitmap === "function";
  if (!canWorker) {
    engine = makeLocalEngine();
    return;
  }
  let worker;
  try {
    worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  } catch {
    engine = makeLocalEngine();
    return;
  }
  worker.onmessage = (e) => {
    const msg = e.data;
    if (!msg) return;
    if (msg.type === "codecs") reportCodecs(msg);
    else if (msg.type === "done" || msg.type === "error") onResult(msg);
  };
  worker.onerror = () => {
    // Worker failed to load or crashed — fall back and restart pending work.
    if (workerFailed) return;
    workerFailed = true;
    worker.terminate();
    engine = makeLocalEngine();
    inFlight = 0;
    queue.length = 0;
    for (const item of items.values()) {
      if (item.status === "queued" || item.status === "working") {
        item.inFlight = false;
        item.queued = false;
        requestProcess(item);
      }
    }
  };
  const post = (item, o, gen, preview) => {
    worker.postMessage({
      type: "job",
      id: item.id,
      gen,
      preview,
      file: item.file,
      srcType: srcTypeOf(item.file),
      opts: o,
    });
  };
  engine = {
    job: (item, o, gen) => post(item, o, gen, false),
    preview: (item, o, gen) => post(item, o, gen, true),
  };
}

// ---- Adding files ---------------------------------------------------------
function addFiles(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  const good = files.filter(isSupported);
  const rejected = files.length - good.length;
  if (rejected > 0) {
    toast(`Skipped ${rejected} unsupported file${rejected > 1 ? "s" : ""} — JPEG, PNG & WebP only`);
  }
  if (!good.length) return;

  for (const file of good) {
    const id = `img-${++seq}`;
    const item = {
      id,
      file,
      drive: file._drive || null, // Drive origin (id, name, parents) if picked from Drive
      beforeSize: file.size,
      gen: 0,
      queued: false,
      inFlight: false,
      status: "queued",
    };
    items.set(id, item);
    buildCard(item);
    requestProcess(item);
  }
  updateChrome();
  updateStats();
}

// Recursively collect files from a drop, including dropped folders.
async function filesFromDataTransfer(dt) {
  const out = [];
  if (dt.items && dt.items.length) {
    const walkers = [];
    for (const it of dt.items) {
      const entry = it.webkitGetAsEntry && it.webkitGetAsEntry();
      if (entry) walkers.push(walkEntry(entry, out));
    }
    if (walkers.length) {
      await Promise.all(walkers);
      return out;
    }
  }
  return Array.from(dt.files || []);
}

async function walkEntry(entry, out) {
  if (entry.isFile) {
    const file = await new Promise((res) => entry.file(res, () => res(null)));
    if (file) out.push(file);
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((res) => reader.readEntries(res, () => res([])));
      if (!batch.length) break;
      await Promise.all(batch.map((e) => walkEntry(e, out)));
    }
  }
}

// ---- Removing -------------------------------------------------------------
function removeItem(id) {
  const item = items.get(id);
  if (!item) return;
  if (item.outUrl) URL.revokeObjectURL(item.outUrl);
  if (item.ui) item.ui.card.remove();
  items.delete(id);
  updateChrome();
  updateStats();
  updateProgress();
}

function clearAll() {
  for (const id of Array.from(items.keys())) removeItem(id);
  queue.length = 0;
}

// ---- Cards ------------------------------------------------------------------
function buildCard(item) {
  const card = document.createElement("article");
  card.className = "card";

  const preview = document.createElement("button");
  preview.type = "button";
  preview.className = "card-preview";
  preview.setAttribute("aria-label", `Compare before and after: ${item.file.name}`);

  const img = document.createElement("img");
  img.alt = "";
  img.decoding = "async";
  img.loading = "lazy";
  img.hidden = true;

  const spinner = document.createElement("span");
  spinner.className = "spinner";

  const errBox = document.createElement("span");
  errBox.className = "card-error";
  errBox.hidden = true;

  const zoomHint = document.createElement("span");
  zoomHint.className = "zoom-hint";
  zoomHint.textContent = "compare";

  preview.append(img, spinner, errBox, zoomHint);
  preview.addEventListener("click", () => openCompare(item));

  const body = document.createElement("div");
  body.className = "card-body";

  const name = document.createElement("div");
  name.className = "card-name";
  name.textContent = item.file.name;
  name.title = item.file.name;

  const meta = document.createElement("div");
  meta.className = "card-meta";
  const before = document.createElement("span");
  before.className = "size-before";
  before.textContent = fmtBytes(item.beforeSize);
  const arrow = document.createElement("span");
  arrow.className = "arrow";
  arrow.textContent = "→";
  const after = document.createElement("span");
  after.className = "size-after";
  after.textContent = "…";
  const badge = document.createElement("span");
  badge.className = "badge";
  badge.hidden = true;
  meta.append(before, arrow, after, badge);

  const dims = document.createElement("div");
  dims.className = "card-dims";
  dims.textContent = "reading…";

  const actions = document.createElement("div");
  actions.className = "card-actions";
  const dl = document.createElement("button");
  dl.textContent = "Download";
  dl.disabled = true;
  dl.addEventListener("click", () => downloadItem(item));
  let drv = null;
  if (item.drive) {
    drv = document.createElement("button");
    drv.textContent = "Drive";
    drv.disabled = true;
    drv.title = "Save the compressed photo back to Google Drive";
    drv.addEventListener("click", () => driveUI.openSave([item]));
  }
  const rm = document.createElement("button");
  rm.className = "remove";
  rm.textContent = "Remove";
  rm.addEventListener("click", () => removeItem(item.id));
  actions.append(dl, ...(drv ? [drv] : []), rm);

  body.append(name, meta, dims, actions);
  card.append(preview, body);
  el.grid.appendChild(card);

  item.ui = { card, img, spinner, errBox, after, badge, dims, dl, drv };
}

function updateCard(item) {
  const ui = item.ui;
  if (!ui) return;
  const busy = item.status === "queued" || item.status === "working";

  ui.card.classList.toggle("is-busy", busy);
  ui.spinner.hidden = !busy;
  ui.errBox.hidden = item.status !== "error";
  if (item.status === "error") {
    ui.errBox.textContent = `⚠ ${item.errorMsg || "Could not process this image"}`;
  }

  if (item.outUrl) {
    if (ui.img.getAttribute("src") !== item.outUrl) ui.img.src = item.outUrl;
    ui.img.hidden = false;
  } else {
    ui.img.hidden = true;
  }

  ui.after.textContent = item.status === "done" ? fmtBytes(item.afterSize) : busy ? "…" : "—";

  if (item.status === "done" && item.beforeSize > 0) {
    const pct = Math.round((1 - item.afterSize / item.beforeSize) * 100);
    ui.badge.hidden = false;
    ui.badge.classList.toggle("up", !item.keptOriginal && (pct < 0 || item.hitTarget === false));
    if (item.keptOriginal) {
      ui.badge.textContent = "kept original";
      ui.badge.title = "Re-encoding would have made this file bigger, so the original was kept";
    } else if (item.hitTarget === false) {
      ui.badge.textContent = `${pct >= 0 ? "-" + pct : "+" + -pct}% · over target`;
      ui.badge.title = "Couldn't reach the target size even at minimum quality — try enabling Resize";
    } else {
      ui.badge.textContent = pct >= 0 ? `-${pct}%` : `+${-pct}%`;
      ui.badge.title = "";
    }
  } else {
    ui.badge.hidden = true;
  }

  if (item.outW) {
    const q =
      item.usedQuality != null && !item.keptOriginal
        ? ` · q${Math.round(item.usedQuality * 100)}`
        : "";
    ui.dims.textContent = `${item.srcW}×${item.srcH} → ${item.outW}×${item.outH}${q}`;
  } else {
    ui.dims.textContent = busy ? "compressing…" : "—";
  }

  ui.dl.disabled = !item.outBlob;
  if (ui.drv) {
    ui.drv.disabled = !item.outBlob;
    ui.drv.textContent = item.driveSaved ? "Drive ✓" : "Drive";
    ui.drv.title = item.driveSaved
      ? item.driveSaved === "replace"
        ? "Original on Google Drive was replaced with this version"
        : "Saved to Google Drive as a copy"
      : "Save the compressed photo back to Google Drive";
  }
}

// ---- Stats / chrome / progress ----------------------------------------------
function updateChrome() {
  const hasItems = items.size > 0;
  el.exportBtn.hidden = !hasItems;
  el.clearBtn.hidden = !hasItems;
  el.statsPanel.hidden = !hasItems;
  el.dropzone.classList.toggle("compact", hasItems);
  const anyDrive = Array.from(items.values()).some((it) => it.drive);
  el.driveSaveBtn.hidden = !anyDrive;
}

function updateStats() {
  let before = 0;
  let after = 0;
  let ready = 0;
  for (const it of items.values()) {
    before += it.beforeSize;
    if (it.status === "done") {
      after += it.afterSize;
      ready++;
    }
  }
  el.statCount.textContent = String(items.size);
  el.statBefore.textContent = items.size ? fmtBytes(before) : "—";
  el.statAfter.textContent = ready ? fmtBytes(after) : "…";
  if (ready && before > 0) {
    const savedPct = Math.round((1 - after / before) * 100);
    el.statSaved.textContent = savedPct >= 0 ? `${savedPct}% smaller` : `${-savedPct}% larger`;
    el.statSaved.classList.toggle("accent", savedPct >= 0);
  } else {
    el.statSaved.textContent = "…";
  }
}

let batchPeak = 0;
function pendingCount() {
  let n = 0;
  for (const it of items.values()) {
    if (it.status === "queued" || it.status === "working") n++;
  }
  return n;
}

function updateProgress() {
  const pending = pendingCount();
  batchPeak = pending === 0 ? 0 : Math.max(batchPeak, pending);
  el.progress.hidden = pending === 0;
  if (pending > 0) {
    const done = batchPeak - pending;
    el.progressLabel.textContent = `Compressing… ${pending} left`;
    el.progressFill.style.width = `${Math.round((done / batchPeak) * 100)}%`;
  }
  const anyDone = Array.from(items.values()).some((it) => it.status === "done");
  el.exportBtn.disabled = !(anyDone && pending === 0);
  const anyDriveDone = Array.from(items.values()).some(
    (it) => it.drive && it.status === "done"
  );
  el.driveSaveBtn.disabled = !(anyDriveDone && pending === 0);
}

// ---- Export -------------------------------------------------------------------
function downloadItem(item) {
  if (!item.outBlob || !item.outUrl) return;
  const a = document.createElement("a");
  a.href = item.outUrl;
  a.download = outName(item.file.name, item.outMime);
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function exportZip() {
  const ready = Array.from(items.values()).filter((it) => it.outBlob);
  if (!ready.length) return;
  if (typeof JSZip === "undefined") {
    toast("ZIP library failed to load — use the per-image Download buttons");
    return;
  }

  el.exportBtn.disabled = true;
  const original = el.exportBtn.textContent;
  el.exportBtn.textContent = "Zipping…";

  try {
    const zip = new JSZip();
    const used = new Map();
    for (const it of ready) {
      let name = outName(it.file.name, it.outMime);
      if (used.has(name)) {
        const n = used.get(name) + 1;
        used.set(name, n);
        name = name.replace(/(\.[^.]+)$/, `-${n}$1`);
      } else {
        used.set(name, 1);
      }
      zip.file(name, it.outBlob);
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const stamp = new Date().toISOString().slice(0, 10);
    a.download = `pixsqueeze-${stamp}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast(`Exported ${ready.length} photo${ready.length > 1 ? "s" : ""}`);
  } catch (e) {
    toast("Export failed");
    console.error(e);
  } finally {
    el.exportBtn.textContent = original;
    el.exportBtn.disabled = false;
  }
}

// ---- Comparison dialog ------------------------------------------------------
const cmp = {
  item: null,
  beforeUrl: null,
  previewUrl: null,
  previewPending: false,
  gen: 0,
  zoom: "fit",
  pos: 50,
  overlay: true,
  lastFocus: null,
};

const SMART_LABELS = { max: "Max savings", balanced: "Balanced", pristine: "Pristine" };

function lossyPreviewMime() {
  if (opts.format === "png") return null;
  if (opts.format === "jpeg") return "image/jpeg";
  if (opts.format === "webp" || opts.format === "smallest")
    return WEBP_OK ? "image/webp" : "image/jpeg";
  return null; // auto — depends on the item
}

function openCompare(item) {
  if (!item.outUrl || item.status !== "done") return;
  cmp.item = item;
  cmp.gen++;
  cmp.pos = 50;
  cmp.zoom = "fit";
  cmp.beforeUrl = URL.createObjectURL(item.file);

  const ratioBefore = item.srcW / item.srcH;
  const ratioAfter = item.outW / item.outH;
  cmp.overlay = Math.abs(ratioBefore - ratioAfter) < 0.01;

  el.cmpName.textContent = item.file.name;
  const beforeLabel = `Original · ${item.srcW}×${item.srcH} · ${fmtBytes(item.beforeSize)}`;
  const pct = Math.round((1 - item.afterSize / item.beforeSize) * 100);
  const savings = pct >= 0 ? `−${pct}%` : `+${-pct}%`;
  const afterLabel = `Compressed · ${item.outW}×${item.outH} · ${fmtBytes(item.afterSize)} · ${savings}`;

  el.cmpFrame.hidden = !cmp.overlay;
  el.cmpSbs.hidden = cmp.overlay;
  if (cmp.overlay) {
    el.cmpBefore.src = cmp.beforeUrl;
    el.cmpAfter.src = item.outUrl;
    el.cmpTagBefore.textContent = beforeLabel;
    el.cmpTagAfter.textContent = afterLabel;
    setCmpPos(50);
  } else {
    el.sbsBefore.src = cmp.beforeUrl;
    el.sbsAfter.src = item.outUrl;
    el.sbsBeforeCap.textContent = beforeLabel;
    el.sbsAfterCap.textContent = afterLabel;
  }

  // "Try quality" applies when this photo's output is (or can be) lossy.
  const lossy = item.outMime === "image/jpeg" || item.outMime === "image/webp";
  el.cmpTry.hidden = !lossy;
  if (lossy) {
    const q = Math.round((item.usedQuality ?? opts.quality) * 100);
    el.cmpQuality.value = String(q);
    el.cmpQualityVal.textContent = `${q}%`;
    paintRange(el.cmpQuality);
    el.cmpTrySize.textContent = `→ ${fmtBytes(item.afterSize)}`;
  }

  el.cmpHint.textContent = cmpHintText(item);
  setZoom("fit");
  el.lightbox.hidden = false;
  layoutFrame();
  cmp.lastFocus = document.activeElement;
  el.lbClose.focus();
}

function cmpHintText(item) {
  if (item.keptOriginal) {
    return "Original kept — recompressing would have made this file bigger. Drag the divider to compare; try a lower quality below.";
  }
  const q = item.usedQuality != null ? Math.round(item.usedQuality * 100) : null;
  if (opts.mode === "smart" && q != null) {
    return `Smart (${SMART_LABELS[opts.smart]}) measured this photo and picked quality ${q}%. Drag the divider to compare.`;
  }
  if (opts.mode === "target" && q != null) {
    return `To fit ${opts.targetKB} KB this photo was encoded at quality ${q}%. Drag the divider to compare.`;
  }
  return "Drag the divider (or use arrow keys) to compare original and compressed pixels.";
}

function setCmpPos(pct) {
  cmp.pos = Math.max(0, Math.min(100, pct));
  el.cmpFrame.style.setProperty("--pos", `${cmp.pos}%`);
  el.cmpDivider.setAttribute("aria-valuenow", String(Math.round(cmp.pos)));
}

function setZoom(zoom) {
  cmp.zoom = zoom;
  el.cmpStage.dataset.zoom = zoom;
  setActive(el.zoomSeg, "zoom", zoom);
  layoutFrame();
}

function layoutFrame() {
  if (!cmp.item || !cmp.overlay) return;
  const ratio = cmp.item.outW / cmp.item.outH;
  el.cmpFrame.style.aspectRatio = `${cmp.item.outW} / ${cmp.item.outH}`;
  if (cmp.zoom === "100") {
    el.cmpFrame.style.width = `${cmp.item.outW}px`;
    el.cmpFrame.style.maxWidth = "none";
  } else {
    const rect = el.cmpStage.getBoundingClientRect();
    const w = Math.min(rect.width - 4, (rect.height - 4) * ratio);
    el.cmpFrame.style.width = `${Math.max(140, Math.floor(w))}px`;
    el.cmpFrame.style.maxWidth = "100%";
  }
}

function closeCompare() {
  el.lightbox.hidden = true;
  el.cmpBefore.removeAttribute("src");
  el.cmpAfter.removeAttribute("src");
  el.sbsBefore.removeAttribute("src");
  el.sbsAfter.removeAttribute("src");
  if (cmp.beforeUrl) URL.revokeObjectURL(cmp.beforeUrl);
  if (cmp.previewUrl) URL.revokeObjectURL(cmp.previewUrl);
  cmp.beforeUrl = null;
  cmp.previewUrl = null;
  cmp.item = null;
  cmp.gen++;
  if (cmp.lastFocus && cmp.lastFocus.isConnected) cmp.lastFocus.focus();
}

// Live "what would quality X look like" preview inside the comparison.
let cmpQualityTimer;
function requestCmpPreview() {
  if (!cmp.item) return;
  const v = parseInt(el.cmpQuality.value, 10);
  cmp.gen++;
  cmp.previewPending = true;
  el.cmpTrySize.textContent = "…";
  const single =
    lossyPreviewMime() ||
    (cmp.item.outMime === "image/webp" ? "webp" : "jpeg");
  const previewOpts = {
    ...jobOpts(),
    mode: "quality",
    quality: v / 100,
    format: typeof single === "string" && single.startsWith("image/")
      ? single === "image/webp" ? "webp" : "jpeg"
      : single,
  };
  engine.preview(cmp.item, previewOpts, cmp.gen);
}

function onPreviewResult(msg) {
  if (!cmp.item || msg.id !== cmp.item.id || msg.gen !== cmp.gen) return;
  cmp.previewPending = false;
  if (msg.type === "error") {
    el.cmpTrySize.textContent = "failed";
    return;
  }
  if (cmp.previewUrl) URL.revokeObjectURL(cmp.previewUrl);
  cmp.previewUrl = URL.createObjectURL(msg.blob);
  if (cmp.overlay) el.cmpAfter.src = cmp.previewUrl;
  else el.sbsAfter.src = cmp.previewUrl;
  const q = Math.round((msg.quality ?? 0) * 100);
  const pct = Math.round((1 - msg.blob.size / cmp.item.beforeSize) * 100);
  el.cmpTrySize.textContent = `→ ${fmtBytes(msg.blob.size)} (${pct >= 0 ? "−" : "+"}${Math.abs(pct)}%)`;
  const label = cmp.overlay ? el.cmpTagAfter : el.sbsAfterCap;
  label.textContent = `Preview @ quality ${q}% · ${cmp.item.outW}×${cmp.item.outH} · ${fmtBytes(msg.blob.size)}`;
  el.cmpHint.textContent = "Previewing — press Apply to use this quality for every photo.";
}

// ---- UI sync -----------------------------------------------------------------
const SMART_HINTS = {
  max: "Squeezes hardest. Small trade-offs possible in very detailed photos.",
  balanced: "Measures each photo and picks the strongest compression that still looks identical.",
  pristine: "Extra-cautious: keeps quality virtually indistinguishable from the original.",
};

const FORMAT_HINTS = {
  auto: "Auto keeps each photo's own format.",
  smallest: "Tries WebP and JPEG per photo and keeps the smaller file. Transparency is flattened.",
  webp: "WebP is ~30% smaller than JPEG at the same quality.",
  jpeg: "JPEG — universal compatibility.",
  png: "PNG stays pixel-perfect lossless (optimized with oxipng).",
};

function syncUI() {
  setActive(el.modeSeg, "mode", opts.mode);
  el.smartWrap.hidden = opts.mode !== "smart";
  el.qualityWrap.hidden = opts.mode !== "quality";
  el.targetWrap.hidden = opts.mode !== "target";

  setActive(el.smartSeg, "smart", opts.smart);
  el.smartHint.textContent = SMART_HINTS[opts.smart];

  el.quality.value = String(Math.round(opts.quality * 100));
  el.qualityVal.textContent = `${Math.round(opts.quality * 100)}%`;
  paintRange(el.quality);
  el.targetKB.value = String(opts.targetKB);

  setActive(el.resizeSeg, "max", String(opts.maxDim));

  setActive(el.formatSeg, "fmt", opts.format);
  el.formatHint.textContent = FORMAT_HINTS[opts.format];
  el.pngHint.hidden = opts.format !== "png";

  // Advanced (borders & layout)
  setActive(el.aspectSeg, "aspect", opts.aspect);
  const isCustom = !["#ffffff", "#000000"].includes(opts.background.toLowerCase());
  el.swatches.querySelectorAll(".swatch[data-color]").forEach((b) => {
    b.classList.toggle("active", !isCustom && b.dataset.color === opts.background.toLowerCase());
  });
  el.customSwatch.classList.toggle("active", isCustom);
  if (isCustom) el.customColor.value = opts.background;
  el.border.value = String(Math.round(opts.borderPct * 100));
  el.borderVal.textContent = `${Math.round(opts.borderPct * 100)}%`;
  paintRange(el.border);
  const advOn = opts.aspect !== "original" || opts.borderPct > 0;
  el.advBadge.hidden = !advOn;
}

// ---- Wiring --------------------------------------------------------------------
el.browseBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  el.fileInput.click();
});
el.dropzone.addEventListener("click", () => el.fileInput.click());
el.dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    el.fileInput.click();
  }
});
el.fileInput.addEventListener("change", () => {
  addFiles(el.fileInput.files);
  el.fileInput.value = "";
});

// Drag & drop anywhere on the page (files and whole folders).
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth++;
  el.dropzone.classList.add("dragover");
});
window.addEventListener("dragleave", (e) => {
  e.preventDefault();
  if (--dragDepth <= 0) {
    dragDepth = 0;
    el.dropzone.classList.remove("dragover");
  }
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  el.dropzone.classList.remove("dragover");
  if (!e.dataTransfer) return;
  const files = await filesFromDataTransfer(e.dataTransfer);
  if (files.length) addFiles(files);
});

// Paste images straight from the clipboard.
document.addEventListener("paste", (e) => {
  const files = e.clipboardData && e.clipboardData.files;
  if (files && files.length) addFiles(files);
});

el.modeSeg.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-mode]");
  if (!btn) return;
  opts.mode = btn.dataset.mode;
  syncUI();
  reprocessAll();
});

el.smartSeg.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-smart]");
  if (!btn) return;
  opts.smart = btn.dataset.smart;
  syncUI();
  reprocessAll();
});

let qualityTimer;
el.quality.addEventListener("input", () => {
  const v = parseInt(el.quality.value, 10);
  opts.quality = v / 100;
  el.qualityVal.textContent = `${v}%`;
  paintRange(el.quality);
  clearTimeout(qualityTimer);
  qualityTimer = setTimeout(reprocessAll, 180);
});

let targetTimer;
el.targetKB.addEventListener("input", () => {
  const v = parseInt(el.targetKB.value, 10);
  if (!Number.isFinite(v)) return;
  opts.targetKB = Math.min(20000, Math.max(20, v));
  clearTimeout(targetTimer);
  targetTimer = setTimeout(reprocessAll, 350);
});

el.resizeSeg.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-max]");
  if (!btn) return;
  opts.maxDim = parseInt(btn.dataset.max, 10) || 0;
  syncUI();
  reprocessAll();
});

el.formatSeg.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-fmt]");
  if (!btn) return;
  opts.format = btn.dataset.fmt;
  syncUI();
  reprocessAll();
});

el.aspectSeg.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-aspect]");
  if (!btn) return;
  opts.aspect = btn.dataset.aspect;
  syncUI();
  reprocessAll();
});

el.swatches.addEventListener("click", (e) => {
  const btn = e.target.closest(".swatch[data-color]");
  if (!btn) return;
  opts.background = btn.dataset.color;
  syncUI();
  reprocessAll();
});

let colorTimer;
el.customColor.addEventListener("input", () => {
  opts.background = el.customColor.value;
  el.swatches.querySelectorAll(".swatch[data-color]").forEach((b) => b.classList.remove("active"));
  el.customSwatch.classList.add("active");
  clearTimeout(colorTimer);
  colorTimer = setTimeout(reprocessAll, 200);
});

let borderTimer;
el.border.addEventListener("input", () => {
  const v = parseInt(el.border.value, 10) || 0;
  opts.borderPct = v / 100;
  el.borderVal.textContent = `${v}%`;
  paintRange(el.border);
  clearTimeout(borderTimer);
  borderTimer = setTimeout(reprocessAll, 180);
});

el.exportBtn.addEventListener("click", exportZip);
el.clearBtn.addEventListener("click", clearAll);

// --- Google Drive ---
const driveUI = initDriveUI({
  toast,
  fmtBytes,
  outName,
  onPicked: addFiles,
  onItemSaved: updateCard,
});
el.driveOpenBtn.addEventListener("click", (e) => {
  e.stopPropagation(); // the surrounding dropzone opens the file picker on click
  driveUI.openPicker();
});
el.driveSaveBtn.addEventListener("click", () => {
  driveUI.openSave(Array.from(items.values()).filter((it) => it.drive && it.outBlob));
});

// --- comparison dialog wiring ---
el.lbClose.addEventListener("click", closeCompare);
el.lightbox.addEventListener("click", (e) => {
  if (e.target === el.lightbox) closeCompare();
});
document.addEventListener("keydown", (e) => {
  if (el.lightbox.hidden) return;
  if (e.key === "Escape") closeCompare();
  else if (e.key === "ArrowLeft") setCmpPos(cmp.pos - 3);
  else if (e.key === "ArrowRight") setCmpPos(cmp.pos + 3);
});

el.zoomSeg.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-zoom]");
  if (btn) setZoom(btn.dataset.zoom);
});

function posFromPointer(e) {
  const rect = el.cmpFrame.getBoundingClientRect();
  return ((e.clientX - rect.left) / rect.width) * 100;
}
let dragging = false;
el.cmpFrame.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  dragging = true;
  el.cmpFrame.setPointerCapture(e.pointerId);
  setCmpPos(posFromPointer(e));
});
el.cmpFrame.addEventListener("pointermove", (e) => {
  if (dragging) setCmpPos(posFromPointer(e));
});
el.cmpFrame.addEventListener("pointerup", () => (dragging = false));
el.cmpFrame.addEventListener("pointercancel", () => (dragging = false));
el.cmpDivider.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    setCmpPos(cmp.pos - 3);
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    setCmpPos(cmp.pos + 3);
  }
});
window.addEventListener("resize", () => {
  if (!el.lightbox.hidden) layoutFrame();
});

el.cmpQuality.addEventListener("input", () => {
  const v = parseInt(el.cmpQuality.value, 10);
  el.cmpQualityVal.textContent = `${v}%`;
  paintRange(el.cmpQuality);
  clearTimeout(cmpQualityTimer);
  cmpQualityTimer = setTimeout(requestCmpPreview, 250);
});

el.cmpApply.addEventListener("click", () => {
  const v = parseInt(el.cmpQuality.value, 10);
  opts.mode = "quality";
  opts.quality = v / 100;
  syncUI();
  reprocessAll();
  toast(`Quality ${v}% applied to all photos`);
  el.cmpHint.textContent = `Quality ${v}% is now applied to every photo.`;
});

// ---- Init ----------------------------------------------------------------------
if (!WEBP_OK) {
  el.formatSeg.querySelector('[data-fmt="webp"]')?.remove();
  el.formatSeg.querySelector('[data-fmt="smallest"]')?.remove();
}

initEngine();
syncUI();
