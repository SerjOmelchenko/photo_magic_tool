/* Photo Magic Tool — processing worker.
   Decodes and re-encodes off the main thread so the UI never janks.
   Bitmaps are decoded per job and closed right after: memory stays bounded
   no matter how many photos are loaded. */

import { processImage } from "./pipeline.js";

async function decode(file) {
  try {
    // Explicit EXIF handling: photos from phones/cameras keep their rotation.
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return await createImageBitmap(file);
  }
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (!msg || msg.type !== "job") return;
  let bitmap = null;
  try {
    bitmap = await decode(msg.file);
    const result = await processImage(bitmap, msg.srcType, msg.opts);
    self.postMessage({ type: "done", id: msg.id, gen: msg.gen, ...result });
  } catch (err) {
    self.postMessage({
      type: "error",
      id: msg.id,
      gen: msg.gen,
      message: (err && err.message) || "Processing failed",
    });
  } finally {
    if (bitmap && bitmap.close) bitmap.close();
  }
};
