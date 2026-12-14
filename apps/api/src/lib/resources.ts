import sharp from "sharp";

/**
 * Keeps image processing gentle on small servers (the school's NAS has 2 cores shared with other apps):
 * one libvips thread per operation and a small operation cache. Tunable with SHARP_CONCURRENCY.
 */
export function limitImageProcessing() {
  sharp.concurrency(Math.max(1, Number(process.env.SHARP_CONCURRENCY) || 1));
  sharp.cache({ memory: 32, files: 0, items: 50 });
}
