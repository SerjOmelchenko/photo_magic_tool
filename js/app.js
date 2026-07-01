/* Photo Magic Tool — client-side image squaring & compression.
   Everything runs in the browser via the Canvas API; no upload leaves the machine. */

(() => {
  "use strict";

  // ---- State ----------------------------------------------------------------
  /** @type {Map<string, Item>} */
  const items = new Map();
  let seq = 0;
  let renderQueued = false;

  const opts = {
    square: true,
    compress: true,
    quality: 0.82,
    format: "auto", // auto | jpeg | png
  };

  // ---- DOM ------------------------------------------------------------------
  const el = {
    dropzone: document.getElementById("dropzone"),
    fileInput: document.getElementById("fileInput"),
    browseBtn: document.getElementById("browseBtn"),
    grid: document.getElementById("grid"),
    optSquare: document.getElementById("optSquare"),
    optCompress: document.getElementById("optCompress"),
    quality: document.getElementById("quality"),
    qualityVal: document.getElementById("qualityVal"),
    qualityWrap: document.getElementById("qualityWrap"),
    formatSeg: document.getElementById("formatSeg"),
    exportBtn: document.getElementById("exportBtn"),
    clearBtn: document.getElementById("clearBtn"),
    statsPanel: document.getElementById("statsPanel"),
    statCount: document.getElementById("statCount"),
    statBefore: document.getElementById("statBefore"),
    statAfter: document.getElementById("statAfter"),
    statSaved: document.getElementById("statSaved"),
    lightbox: document.getElementById("lightbox"),
    lbBefore: document.getElementById("lbBefore"),
    lbAfter: document.getElementById("lbAfter"),
    lbClose: document.getElementById("lbClose"),
    toast: document.getElementById("toast"),
  };

  // ---- Helpers --------------------------------------------------------------
  const ACCEPTED = ["image/jpeg", "image/png"];

  function fmtBytes(n) {
    if (n == null) return "—";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + " KB";
    return (n / (1024 * 1024)).toFixed(2) + " MB";
  }

  let toastTimer;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.toast.hidden = true), 2600);
  }

  function outputMime(sourceType) {
    if (opts.format === "jpeg") return "image/jpeg";
    if (opts.format === "png") return "image/png";
    return sourceType === "image/png" ? "image/png" : "image/jpeg";
  }

  function extFor(mime) {
    return mime === "image/png" ? "png" : "jpg";
  }

  function outName(originalName, mime) {
    const base = originalName.replace(/\.[^.]+$/, "");
    return `${base}.${extFor(mime)}`;
  }

  // ---- Item model -----------------------------------------------------------
  /**
   * @typedef {Object} Item
   * @property {string} id
   * @property {File} file
   * @property {HTMLImageElement} img
   * @property {number} beforeSize
   * @property {number} [afterSize]
   * @property {Blob} [outBlob]
   * @property {string} [outUrl]
   * @property {string} [outMime]
   * @property {number} [outW]
   * @property {number} [outH]
   * @property {boolean} processing
   */

  async function addFiles(fileList) {
    const files = Array.from(fileList).filter((f) => ACCEPTED.includes(f.type));
    const rejected = fileList.length - files.length;
    if (rejected > 0) toast(`Skipped ${rejected} unsupported file${rejected > 1 ? "s" : ""} (JPEG/PNG only)`);
    if (!files.length) return;

    for (const file of files) {
      const id = `img-${++seq}`;
      const item = { id, file, beforeSize: file.size, processing: true };
      items.set(id, item);
      loadImage(file)
        .then((img) => {
          item.img = img;
          return processItem(item);
        })
        .catch(() => {
          item.processing = false;
          item.error = true;
          toast(`Could not read "${file.name}"`);
          scheduleRender();
        });
    }
    scheduleRender();
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        img._srcUrl = url; // keep for lightbox "before"
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("decode failed"));
      };
      img.src = url;
    });
  }

  // Render the item to a canvas honoring current options, then encode.
  function processItem(item) {
    if (!item.img) return Promise.resolve();
    item.processing = true;
    scheduleRender();

    const { img } = item;
    const w = img.naturalWidth;
    const h = img.naturalHeight;

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");

    if (opts.square && w !== h) {
      const side = Math.max(w, h);
      canvas.width = side;
      canvas.height = side;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, side, side);
      ctx.drawImage(img, Math.round((side - w) / 2), Math.round((side - h) / 2), w, h);
    } else {
      canvas.width = w;
      canvas.height = h;
      // Flatten transparency onto white when exporting to JPEG.
      const mimePeek = outputMime(item.file.type);
      if (mimePeek === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(img, 0, 0, w, h);
    }

    const mime = outputMime(item.file.type);
    const quality = mime === "image/jpeg" ? (opts.compress ? opts.quality : 0.95) : undefined;

    item.outW = canvas.width;
    item.outH = canvas.height;
    item.outMime = mime;

    return new Promise((resolve) => {
      canvas.toBlob(
        (blob) => {
          if (item.outUrl) URL.revokeObjectURL(item.outUrl);
          if (blob) {
            item.outBlob = blob;
            item.afterSize = blob.size;
            item.outUrl = URL.createObjectURL(blob);
          }
          item.processing = false;
          scheduleRender();
          resolve();
        },
        mime,
        quality
      );
    });
  }

  function reprocessAll() {
    for (const item of items.values()) {
      if (item.img) processItem(item);
    }
    scheduleRender();
  }

  function removeItem(id) {
    const item = items.get(id);
    if (!item) return;
    if (item.outUrl) URL.revokeObjectURL(item.outUrl);
    if (item.img && item.img._srcUrl) URL.revokeObjectURL(item.img._srcUrl);
    items.delete(id);
    scheduleRender();
  }

  function clearAll() {
    for (const id of Array.from(items.keys())) removeItem(id);
  }

  // ---- Rendering ------------------------------------------------------------
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      render();
    });
  }

  function render() {
    const list = Array.from(items.values());
    const hasItems = list.length > 0;

    el.exportBtn.hidden = !hasItems;
    el.clearBtn.hidden = !hasItems;
    el.statsPanel.hidden = !hasItems;
    el.dropzone.classList.toggle("compact", hasItems);

    // Cards
    el.grid.innerHTML = "";
    for (const item of list) {
      el.grid.appendChild(buildCard(item));
    }

    // Totals
    let before = 0,
      after = 0,
      ready = 0;
    for (const it of list) {
      before += it.beforeSize;
      if (it.afterSize != null) {
        after += it.afterSize;
        ready++;
      }
    }
    el.statCount.textContent = String(list.length);
    el.statBefore.textContent = fmtBytes(before);
    el.statAfter.textContent = ready ? fmtBytes(after) : "…";
    if (ready && before > 0) {
      const savedPct = Math.round((1 - after / before) * 100);
      el.statSaved.textContent = savedPct >= 0 ? `${savedPct}% smaller` : `${-savedPct}% larger`;
      el.statSaved.classList.toggle("accent", savedPct >= 0);
    } else {
      el.statSaved.textContent = "…";
    }

    const allReady = hasItems && list.every((it) => it.afterSize != null || it.error);
    el.exportBtn.disabled = !allReady;
  }

  function buildCard(item) {
    const card = document.createElement("div");
    card.className = "card";

    const preview = document.createElement("div");
    preview.className = "card-preview";
    if (item.processing || !item.outUrl) {
      const sp = document.createElement("div");
      sp.className = "spinner";
      preview.appendChild(sp);
    }
    if (item.outUrl) {
      const im = document.createElement("img");
      im.src = item.outUrl;
      im.alt = item.file.name;
      preview.appendChild(im);
      const hint = document.createElement("span");
      hint.className = "zoom-hint";
      hint.textContent = "before / after";
      preview.appendChild(hint);
      preview.addEventListener("click", () => openLightbox(item));
    }
    card.appendChild(preview);

    const body = document.createElement("div");
    body.className = "card-body";

    const name = document.createElement("div");
    name.className = "card-name";
    name.textContent = item.file.name;
    name.title = item.file.name;
    body.appendChild(name);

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
    after.textContent = item.afterSize != null ? fmtBytes(item.afterSize) : "…";
    meta.append(before, arrow, after);

    if (item.afterSize != null && item.beforeSize > 0) {
      const pct = Math.round((1 - item.afterSize / item.beforeSize) * 100);
      const badge = document.createElement("span");
      badge.className = "badge" + (pct < 0 ? " up" : "");
      badge.textContent = pct >= 0 ? `-${pct}%` : `+${-pct}%`;
      meta.appendChild(badge);
    }
    body.appendChild(meta);

    const dims = document.createElement("div");
    dims.className = "card-dims";
    if (item.outW) {
      const inW = item.img ? item.img.naturalWidth : "?";
      const inH = item.img ? item.img.naturalHeight : "?";
      dims.textContent = `${inW}×${inH}  →  ${item.outW}×${item.outH}${item.outW === item.outH ? " (1:1)" : ""}`;
    } else {
      dims.textContent = "reading…";
    }
    body.appendChild(dims);

    const actions = document.createElement("div");
    actions.className = "card-actions";
    const dl = document.createElement("button");
    dl.textContent = "Download";
    dl.disabled = !item.outBlob;
    dl.addEventListener("click", () => downloadItem(item));
    const rm = document.createElement("button");
    rm.className = "remove";
    rm.textContent = "Remove";
    rm.addEventListener("click", () => removeItem(item.id));
    actions.append(dl, rm);
    body.appendChild(actions);

    card.appendChild(body);
    return card;
  }

  // ---- Export ---------------------------------------------------------------
  function downloadItem(item) {
    if (!item.outBlob) return;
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

    el.exportBtn.disabled = true;
    const original = el.exportBtn.textContent;
    el.exportBtn.textContent = "Zipping…";

    try {
      const zip = new JSZip();
      const used = new Map();
      for (const it of ready) {
        let name = outName(it.file.name, it.outMime);
        // Avoid collisions when names repeat.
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
      a.download = `photo-magic-${stamp}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast(`Exported ${ready.length} image${ready.length > 1 ? "s" : ""}`);
    } catch (e) {
      toast("Export failed");
      console.error(e);
    } finally {
      el.exportBtn.textContent = original;
      el.exportBtn.disabled = false;
    }
  }

  // ---- Lightbox -------------------------------------------------------------
  function openLightbox(item) {
    if (!item.outUrl) return;
    el.lbBefore.src = item.img ? item.img._srcUrl : item.outUrl;
    el.lbAfter.src = item.outUrl;
    el.lightbox.hidden = false;
  }
  function closeLightbox() {
    el.lightbox.hidden = true;
    el.lbBefore.src = "";
    el.lbAfter.src = "";
  }

  // ---- Wiring ---------------------------------------------------------------
  el.browseBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    el.fileInput.click();
  });
  el.dropzone.addEventListener("click", () => el.fileInput.click());
  el.fileInput.addEventListener("change", () => {
    addFiles(el.fileInput.files);
    el.fileInput.value = "";
  });

  ["dragenter", "dragover"].forEach((ev) =>
    el.dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      el.dropzone.classList.add("dragover");
    })
  );
  ["dragleave", "drop"].forEach((ev) =>
    el.dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      if (ev === "dragleave" && el.dropzone.contains(e.relatedTarget)) return;
      el.dropzone.classList.remove("dragover");
    })
  );
  el.dropzone.addEventListener("drop", (e) => {
    if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
  });
  // Allow dropping anywhere on the window without navigating away.
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => e.preventDefault());

  el.optSquare.addEventListener("change", () => {
    opts.square = el.optSquare.checked;
    reprocessAll();
  });
  el.optCompress.addEventListener("change", () => {
    opts.compress = el.optCompress.checked;
    syncQualityState();
    reprocessAll();
  });

  let qualityTimer;
  el.quality.addEventListener("input", () => {
    const v = parseInt(el.quality.value, 10);
    opts.quality = v / 100;
    el.qualityVal.textContent = v + "%";
    el.quality.style.background = `linear-gradient(90deg, var(--accent-strong) 0%, var(--accent-strong) ${v}%, var(--surface-2) ${v}%)`;
    clearTimeout(qualityTimer);
    qualityTimer = setTimeout(reprocessAll, 180);
  });

  el.formatSeg.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    opts.format = btn.dataset.fmt;
    el.formatSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
    reprocessAll();
  });

  function syncQualityState() {
    el.qualityWrap.classList.toggle("disabled", !opts.compress);
  }

  el.exportBtn.addEventListener("click", exportZip);
  el.clearBtn.addEventListener("click", clearAll);
  el.lbClose.addEventListener("click", closeLightbox);
  el.lightbox.addEventListener("click", (e) => {
    if (e.target === el.lightbox) closeLightbox();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !el.lightbox.hidden) closeLightbox();
  });

  // Init slider fill + quality state.
  el.quality.dispatchEvent(new Event("input"));
  syncQualityState();
})();
