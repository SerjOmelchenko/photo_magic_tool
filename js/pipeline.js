/* Photo Magic Tool — image processing pipeline.
   Pure processing shared by the Web Worker and the main-thread fallback.
   Works with OffscreenCanvas (worker) or HTMLCanvasElement (fallback). */

export const ASPECTS = {
  original: null,
  "1:1": 1,
  "4:5": 4 / 5,
  "3:2": 3 / 2,
  "16:9": 16 / 9,
};

// Canvas limits that hold across Chrome, Firefox and Safari. Images beyond
// these are scaled down instead of silently producing a blank canvas.
export const MAX_SIDE = 16384;
export const MAX_AREA = 64 * 1024 * 1024; // 64 MP

function createCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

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

export function encode(canvas, type, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Encoding failed"))),
      type,
      quality
    );
  });
}

/**
 * Binary-search the highest quality whose output fits in targetBytes.
 * Falls back to the lowest quality when even that misses the budget.
 */
export async function encodeToTarget(canvas, type, targetBytes) {
  const HI = 0.95;
  const LO = 0.35;
  let blob = await encode(canvas, type, HI);
  if (blob.size <= targetBytes) return { blob, quality: HI, hitTarget: true };

  let lo = LO;
  let hi = HI;
  let best = null;
  for (let i = 0; i < 6; i++) {
    const q = (lo + hi) / 2;
    const b = await encode(canvas, type, q);
    if (b.size <= targetBytes) {
      best = { blob: b, quality: q };
      lo = q;
    } else {
      hi = q;
    }
  }
  if (best) return { ...best, hitTarget: true };
  blob = await encode(canvas, type, LO);
  return { blob, quality: LO, hitTarget: blob.size <= targetBytes };
}

/**
 * Full pipeline: pad to aspect, add border, resize, flatten, encode.
 * `source` is an ImageBitmap or HTMLImageElement; the caller owns its lifetime.
 */
export async function processImage(source, srcType, opts) {
  const { w: srcW, h: srcH } = sourceSize(source);
  if (!srcW || !srcH) throw new Error("Image has no pixels");

  const mime = resolveMime(srcType, opts.format, opts.webpOk);
  const plan = planGeometry(srcW, srcH, opts);
  const canvas = createCanvas(plan.outW, plan.outH);
  const ctx = canvas.getContext("2d");

  // Fill with the border color when padding, and always under JPEG (no alpha).
  if (plan.padded || mime === "image/jpeg") {
    ctx.fillStyle = opts.background || "#ffffff";
    ctx.fillRect(0, 0, plan.outW, plan.outH);
  }
  drawImageScaled(ctx, source, plan.dx, plan.dy, plan.drawW, plan.drawH);

  let blob;
  let quality = null;
  let hitTarget = true;
  if (mime === "image/png") {
    blob = await encode(canvas, "image/png");
  } else if (opts.compress && opts.mode === "target") {
    ({ blob, quality, hitTarget } = await encodeToTarget(
      canvas,
      mime,
      Math.max(1, opts.targetKB) * 1024
    ));
  } else {
    quality = opts.compress ? opts.quality : 0.95;
    blob = await encode(canvas, mime, quality);
  }

  return {
    blob,
    mime,
    width: plan.outW,
    height: plan.outH,
    srcW,
    srcH,
    geometryChanged: plan.changed,
    quality,
    hitTarget,
  };
}
