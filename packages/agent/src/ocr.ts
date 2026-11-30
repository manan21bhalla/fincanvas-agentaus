/**
 * Reading the text off a receipt photo, on our own server (Phase 5, step 5.1).
 *
 * Agentaus's image tool doesn't receive images (docs/shortcomings.md), so photos are read here
 * with Tesseract, a free, open-source OCR engine, and the text then goes to Agentaus like a
 * typed-out receipt. The photo never leaves our server.
 *
 * Before reading, the photo is cleaned up with sharp: turned the right way up (from the
 * camera's EXIF data), made grey, resized to about 2,000 pixels wide, and its contrast
 * stretched. Measured on a real receipt photo, that found 8 of 9 key values, against 6 of 9
 * for the photo as it was (docs/internals/receipts.md).
 *
 * The English data ships in the @tesseract.js-data/eng package, so nothing is downloaded when
 * it runs, and nothing is cached to disk.
 */
import { createRequire } from "node:module";
import sharp from "sharp";
import { createWorker, type Worker } from "tesseract.js";

/** The largest photo we read. Phone photos are usually 2 to 6 MB. */
export const MAX_RECEIPT_IMAGE_BYTES = 10 * 1024 * 1024;

/** Tesseract reads best at about this width; smaller photos are enlarged, bigger ones shrunk. */
const OCR_MIN_WIDTH = 1_200;
const OCR_MAX_WIDTH = 2_000;

/** What OCR read from one photo. */
export interface OcrResult {
  text: string;
  /** Tesseract's own confidence, 0 to 100. A clean receipt scores about 90; a blurry one under 50. */
  confidence: number;
  durationMs: number;
}

/** Reads a receipt photo's text. `readReceipt` takes one, so tests can pass a fake. */
export type ReceiptOcr = (image: Uint8Array) => Promise<OcrResult>;

const require = createRequire(import.meta.url);
const englishData = require("@tesseract.js-data/eng") as { langPath: string; gzip: boolean };

/**
 * Clean the photo up for OCR, as a PNG. Throws RangeError if it's too big, or not an image
 * sharp can read (JPEG, PNG, WebP, GIF, TIFF and AVIF are fine; HEIC isn't: see shortcomings).
 */
export async function prepareReceiptImage(image: Uint8Array): Promise<Buffer> {
  if (image.byteLength === 0) throw new RangeError("The receipt photo is empty.");
  if (image.byteLength > MAX_RECEIPT_IMAGE_BYTES) {
    throw new RangeError(
      `The receipt photo is ${(image.byteLength / 1024 / 1024).toFixed(1)} MB; the limit is 10 MB.`,
    );
  }
  try {
    const photo = sharp(image).rotate();
    const { width } = await photo.metadata();
    const target = Math.min(Math.max(width ?? OCR_MAX_WIDTH, OCR_MIN_WIDTH), OCR_MAX_WIDTH);
    return await photo.greyscale().resize({ width: target }).normalise().png().toBuffer();
  } catch (err) {
    throw new RangeError(
      "We can't read this file as a photo. Use a JPEG, PNG or WebP (on an iPhone, " +
        "Settings › Camera › Formats › Most Compatible).",
      { cause: err },
    );
  }
}

let worker: Promise<Worker> | null = null;

/** One Tesseract worker for the whole process, started on first use. It reads one photo at a time. */
function ocrWorker(): Promise<Worker> {
  worker ??= createWorker("eng", 1, {
    langPath: englishData.langPath,
    gzip: englishData.gzip,
    cacheMethod: "none",
  }).catch((err: unknown) => {
    worker = null; // so the next photo tries again
    throw err;
  });
  return worker;
}

/** Read a receipt photo's text with Tesseract. About 1 to 2 seconds for a phone photo. */
export const ocrReceiptImage: ReceiptOcr = async (image) => {
  const started = Date.now();
  const prepared = await prepareReceiptImage(image);
  const { data } = await (await ocrWorker()).recognize(prepared);
  return { text: data.text.trim(), confidence: data.confidence, durationMs: Date.now() - started };
};

/** Stop the Tesseract worker, so a script or test can exit. It starts again on the next photo. */
export async function closeOcr(): Promise<void> {
  const current = worker;
  worker = null;
  if (current) await (await current.catch(() => null))?.terminate();
}
