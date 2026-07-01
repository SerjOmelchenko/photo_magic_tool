/* PixSqueeze — image compression pipeline.
   Pure processing shared by the Web Worker and the main-thread fallback.
   Encoding prefers vendored WASM codecs (MozJPEG for JPEG, oxipng for PNG)
   and falls back to the built-in canvas encoders when they are unavailable. */

export const ASPECTS = {
  original: null,
  "1:1": 1,
  "4:5": 4 / 5,
  "3:2": 3 / 2,
  "16:9": 16 / 9,
};

// Smart mode tuning. A fixed SSIM threshold fails across content types:
// grainy photos never score high (JPEG can't reproduce noise, and the noise
// visually masks artifacts anyway) while smooth gradients score high even at
// terrible qualities. So the target is *relative*: measure the best
// achievable SSIM (at q95) for this photo, then allow `k−1` times that
// inherent degradation on top, clamped to [minD, maxD] absolute slack.
export const SMART_TUNING = {
  max: { k: 3.5, minD: 0.006, maxD: 0.06 },
  balanced: { k: 2.2, minD: 0.0025, maxD: 0.03 },
  pristine: { k: 1.5, minD: 0.0008, maxD: 0.012 },
};

// Canvas limits that hold across Chrome, Firefox and Safari. Images beyond
// these are scaled down instead of silently producing a blank canvas.
export const MAX_SIDE = 16384;
export const MAX_AREA = 64 * 1024 * 1024; // 64 MP

// ---- WASM codecs -------------------------------------------------------------
export const codecs = { mozjpeg: null, oxipng: null };
let codecsPromise = null;

/** Load the vendored WASM encoders; each is verified with a 1×1 encode so a
    broken load degrades to the canvas encoder instead of failing jobs. */
export function loadCodecs() {
  if (!codecsPromise) {
    codecsPromise = (async () => {
      try {
        const m = await import("./vendor/jsquash/jpeg/encode.js");
        await m.default(new ImageData(1, 1), { quality: 50 });
        codecs.mozjpeg = m.default;
      } catch {
        codecs.mozjpeg = null;
      }
      try {
        const m = await import("./vendor/jsquash/oxipng/optimise.js");
        await m.default(new ImageData(1, 1), { level: 1 });
        codecs.oxipng = m.default;
      } catch {
        codecs.oxipng = null;
      }
      return { mozjpeg: !!codecs.mozjpeg, oxipng: !!codecs.oxipng };
    })();
  }
  return codecsPromise;
}

// ---- Canvas helpers ------------------------------------------------------------
function createCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function canvasEncode(canvas, type, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Encoding failed"))),
      type,
      quality
    );
  });
}

/** Encode with the best available encoder for the mime type.
    `getData` lazily produces (and caches) the canvas ImageData. */
async function rawEncode(canvas, getData, mime, quality) {
  if (mime === "image/jpeg" && codecs.mozjpeg) {
    try {
      const q = Math.max(1, Math.min(100, Math.round((quality ?? 0.82) * 100)));
      const buf = await codecs.mozjpeg(getData(), { quality: q });
      return new Blob([buf], { type: mime });
    } catch {
      codecs.mozjpeg = null; // degrade to canvas for the rest of the session
    }
  }
  if (mime === "image/png" && codecs.oxipng) {
    try {
      const d = getData();
      const mp = d.width * d.height;
      // oxipng effort scales badly with size; drop levels for big images.
      const level = mp > 6e6 ? 0 : mp > 1.5e6 ? 1 : 2;
      const buf = await codecs.oxipng(d, { level });
      return new Blob([buf], { type: mime });
    } catch {
      codecs.oxipng = null;
    }
  }
  return canvasEncode(canvas, mime, quality);
}

async function blobToImageData(blob) {
  const bmp = await createImageBitmap(blob);
  const c = createCanvas(bmp.width, bmp.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close();
  return d;
}

// ---- Geometry -----------------------------------------------------------------
/**
 * Compute output geometry: aspect-ratio padding (never crops), extra border,
 * and downscaling for the max-dimension option and canvas limits.
 */
export function planGeometry(inW, inH, opts) {
  const ratio = ASPECTS[opts.aspect] ?? null;
  let boxW = inW;
  let boxH = inH;
  if (ratio) {
    if (boxW / boxH < ratio) boxW = boxH * ratio;
    else if (boxW / boxH > ratio) boxH = boxW / ratio;
  }
  const border = (opts.borderPct || 0) * Math.max(boxW, boxH);
  let outW = boxW + border * 2;
  let outH = boxH + border * 2;

  let scale = 1;
  const longSide = Math.max(outW, outH);
  const capSide = Math.min(opts.maxDim || Infinity, MAX_SIDE);
  if (longSide > capSide) scale = capSide / longSide;
  const area = outW * scale * (outH * scale);
  if (area > MAX_AREA) scale *= Math.sqrt(MAX_AREA / area);

  outW = Math.max(1, Math.round(outW * scale));
  outH = Math.max(1, Math.round(outH * scale));
  const drawW = Math.max(1, Math.round(inW * scale));
  const drawH = Math.max(1, Math.round(inH * scale));
  const dx = Math.round((outW - drawW) / 2);
  const dy = Math.round((outH - drawH) / 2);

  return {
    outW,
    outH,
    drawW,
    drawH,
    dx,
    dy,
    padded: outW > drawW || outH > drawH,
    changed: outW !== inW || outH !== inH,
  };
}

export function resolveMime(sourceType, format, webpOk) {
  if (format === "jpeg") return "image/jpeg";
  if (format === "png") return "image/png";
  if (format === "webp") return webpOk ? "image/webp" : "image/jpeg";
  // auto: keep lossless/alpha-capable sources in their format
  if (sourceType === "image/png") return "image/png";
  if (sourceType === "image/webp" && webpOk) return "image/webp";
  return "image/jpeg";
}

function sourceSize(source) {
  return {
    w: source.naturalWidth || source.width,
    h: source.naturalHeight || source.height,
  };
}

// Repeated halving preserves detail far better than one big downscale.
function drawImageScaled(ctx, source, dx, dy, dw, dh) {
  let { w: sw, h: sh } = sourceSize(source);
  let src = source;
  while (sw >= dw * 2 && sh >= dh * 2) {
    const w = Math.max(dw, Math.floor(sw / 2));
    const h = Math.max(dh, Math.floor(sh / 2));
    const step = createCanvas(w, h);
    const sctx = step.getContext("2d");
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(src, 0, 0, w, h);
    src = step;
    sw = w;
    sh = h;
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, sw, sh, dx, dy, dw, dh);
}

// ---- Perceptual quality (SSIM) ---------------------------------------------------
function lumaOf(imageData) {
  const px = imageData.data;
  const n = imageData.width * imageData.height;
  const out = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
  }
  return out;
}

/** Mean SSIM over non-overlapping 8×8 luma windows. */
export function ssim(a, b, w, h) {
  const C1 = 6.5025; // (0.01 * 255)^2
  const C2 = 58.5225; // (0.03 * 255)^2
  const W = 8;
  let total = 0;
  let count = 0;
  for (let by = 0; by + W <= h; by += W) {
    for (let bx = 0; bx + W <= w; bx += W) {
      let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
      for (let y = by; y < by + W; y++) {
        let idx = y * w + bx;
        for (let x = 0; x < W; x++, idx++) {
          const va = a[idx];
          const vb = b[idx];
          sa += va;
          sb += vb;
          saa += va * va;
          sbb += vb * vb;
          sab += va * vb;
        }
      }
      const n = W * W;
      const ma = sa / n;
      const mb = sb / n;
      const va = saa / n - ma * ma;
      const vb = sbb / n - mb * mb;
      const cov = sab / n - ma * mb;
      total +=
        ((2 * ma * mb + C1) * (2 * cov + C2)) /
        ((ma * ma + mb * mb + C1) * (va + vb + C2));
      count++;
    }
  }
  return count ? total / count : 1;
}

/**
 * Smart mode: binary-search the lowest quality whose decoded result stays
 * within the level's allowed SSIM degradation, measured relative to the best
 * this photo can achieve (its q95 score). Runs on a ≤768px proxy of the
 * composed image so the search stays fast; the chosen quality is then
 * applied to the full image.
 */
export async function findSmartQuality(canvas, getData, mime, level) {
  if (typeof createImageBitmap !== "function") return 0.82;

  const w = canvas.width;
  const h = canvas.height;
  const scale = Math.min(1, 768 / Math.max(w, h));
  let proxyCanvas = canvas;
  let proxyData;
  if (scale < 1) {
    proxyCanvas = createCanvas(
      Math.max(1, Math.round(w * scale)),
      Math.max(1, Math.round(h * scale))
    );
    const pctx = proxyCanvas.getContext("2d");
    pctx.imageSmoothingEnabled = true;
    pctx.imageSmoothingQuality = "high";
    pctx.drawImage(canvas, 0, 0, proxyCanvas.width, proxyCanvas.height);
    proxyData = pctx.getImageData(0, 0, proxyCanvas.width, proxyCanvas.height);
  } else {
    proxyData = getData();
  }
  const pget = () => proxyData;
  const ref = lumaOf(proxyData);

  const scoreAt = async (q) => {
    const blob = await rawEncode(proxyCanvas, pget, mime, q);
    const dec = await blobToImageData(blob);
    return ssim(ref, lumaOf(dec), proxyData.width, proxyData.height);
  };

  const t = SMART_TUNING[level] ?? SMART_TUNING.balanced;
  const s95 = await scoreAt(0.95);
  const allow = Math.min(Math.max((1 - s95) * (t.k - 1), t.minD), t.maxD);
  const target = s95 - allow;

  let lo = 0.4;
  let hi = 0.95;
  let best = hi;
  for (let i = 0; i < 5; i++) {
    const q = (lo + hi) / 2;
    const s = await scoreAt(q);
    if (s >= target) {
      best = q;
      hi = q;
    } else {
      lo = q;
    }
  }
  return best;
}

/**
 * Target mode: binary-search the highest quality whose output fits in
 * targetBytes. Falls back to the lowest quality when even that misses.
 */
async function encodeToTarget(canvas, getData, mime, targetBytes) {
  const HI = 0.95;
  const LO = 0.35;
  let blob = await rawEncode(canvas, getData, mime, HI);
  if (blob.size <= targetBytes) return { blob, quality: HI, hitTarget: true };

  let lo = LO;
  let hi = HI;
  let best = null;
  for (let i = 0; i < 6; i++) {
    const q = (lo + hi) / 2;
    const b = await rawEncode(canvas, getData, mime, q);
    if (b.size <= targetBytes) {
      best = { blob: b, quality: q };
      lo = q;
    } else {
      hi = q;
    }
  }
  if (best) return { ...best, hitTarget: true };
  blob = await rawEncode(canvas, getData, mime, LO);
  return { blob, quality: LO, hitTarget: blob.size <= targetBytes };
}

// ---- Full pipeline -----------------------------------------------------------------
/**
 * Pad to aspect, add border, resize, flatten, then compress.
 * opts: { aspect, background, borderPct, maxDim, format, webpOk,
 *         mode: "smart"|"quality"|"target", smart, quality, targetKB }
 * `source` is an ImageBitmap or HTMLImageElement; the caller owns its lifetime.
 */
export async function processImage(source, srcType, opts) {
  const { w: srcW, h: srcH } = sourceSize(source);
  if (!srcW || !srcH) throw new Error("Image has no pixels");

  // Candidate output formats: "smallest" races JPEG against WebP.
  let mimes;
  if (opts.format === "smallest") {
    mimes = opts.webpOk ? ["image/webp", "image/jpeg"] : ["image/jpeg"];
  } else {
    mimes = [resolveMime(srcType, opts.format, opts.webpOk)];
  }

  const plan = planGeometry(srcW, srcH, opts);
  const canvas = createCanvas(plan.outW, plan.outH);
  const ctx = canvas.getContext("2d");

  // Fill with the border color when padding, and whenever a JPEG candidate
  // exists (JPEG has no alpha; unflattened transparency would turn black).
  if (plan.padded || mimes.includes("image/jpeg")) {
    ctx.fillStyle = opts.background || "#ffffff";
    ctx.fillRect(0, 0, plan.outW, plan.outH);
  }
  drawImageScaled(ctx, source, plan.dx, plan.dy, plan.drawW, plan.drawH);

  let cachedData = null;
  const getData = () =>
    cachedData || (cachedData = ctx.getImageData(0, 0, plan.outW, plan.outH));

  async function encodeFor(mime) {
    if (mime === "image/png") {
      return { blob: await rawEncode(canvas, getData, mime), quality: null, hitTarget: true };
    }
    if (opts.mode === "target") {
      return encodeToTarget(canvas, getData, mime, Math.max(1, opts.targetKB) * 1024);
    }
    let q = opts.quality ?? 0.82;
    if (opts.mode === "smart") {
      try {
        q = await findSmartQuality(canvas, getData, mime, opts.smart);
      } catch {
        q = 0.82;
      }
    }
    return { blob: await rawEncode(canvas, getData, mime, q), quality: q, hitTarget: true };
  }

  let best = null;
  let bestMime = null;
  for (const mime of mimes) {
    const r = await encodeFor(mime);
    if (!best || r.blob.size < best.blob.size) {
      best = r;
      bestMime = mime;
    }
  }

  return {
    blob: best.blob,
    mime: bestMime,
    width: plan.outW,
    height: plan.outH,
    srcW,
    srcH,
    geometryChanged: plan.changed,
    quality: best.quality,
    hitTarget: best.hitTarget,
  };
}
