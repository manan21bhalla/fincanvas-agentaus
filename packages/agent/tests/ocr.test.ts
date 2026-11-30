import { readFileSync } from "node:fs";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import {
  closeOcr,
  MAX_RECEIPT_IMAGE_BYTES,
  ocrReceiptImage,
  prepareReceiptImage,
} from "../src/ocr";

// Real Tesseract, on this machine: no network, no Agentaus. The receipt in the fixture is made
// up (FRESHWAY GROCER, $45.20), rendered by a script, so no real receipt is in the repo.
const receipt = readFileSync(new URL("./fixtures/made-up-receipt.jpg", import.meta.url));

afterAll(closeOcr);

// Tesseract takes about a second a photo, but much longer when every package's tests run at
// once (pnpm check), so these get more than the default 5 seconds.
describe("ocrReceiptImage", { timeout: 30_000 }, () => {
  it("reads a receipt photo's text, with a high confidence for a clean one", async () => {
    const { text, confidence } = await ocrReceiptImage(receipt);
    expect(text).toContain("FRESHWAY GROCER");
    expect(text).toContain("ABN 51 824 753 556");
    expect(text).toContain("26/11/2026");
    expect(text).toMatch(/TOTAL \$45\.20/);
    expect(text).toMatch(/GST INCLUDED \$1\.68/);
    expect(confidence).toBeGreaterThan(80);
  });

  it("turns a photo the right way up first, from the camera's EXIF data", async () => {
    // Pixels stored sideways, with an EXIF tag saying "turn 90°", as phones do.
    const sideways = await sharp(receipt)
      .rotate(-90)
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const { text } = await ocrReceiptImage(sideways);
    expect(text).toMatch(/TOTAL \$45\.20/);
  });

  it("finds next to no text in a photo with no receipt", async () => {
    const blank = await sharp({
      create: { width: 800, height: 600, channels: 3, background: "#d8d2c4" },
    })
      .jpeg()
      .toBuffer();
    const { text } = await ocrReceiptImage(blank);
    expect(text.replace(/[^\p{L}\p{N}]/gu, "").length).toBeLessThan(10);
  });
});

describe("prepareReceiptImage", { timeout: 30_000 }, () => {
  it("makes a grey PNG about 2,000 pixels wide at most, and at least 1,200", async () => {
    const small = await sharp(await prepareReceiptImage(receipt)).metadata();
    expect(small).toMatchObject({ format: "png", width: 1200 });
    const big = await sharp({
      create: { width: 4000, height: 3000, channels: 3, background: "#fff" },
    })
      .jpeg()
      .toBuffer();
    expect(await sharp(await prepareReceiptImage(big)).metadata()).toMatchObject({ width: 2000 });
  });

  it("refuses an empty file, one over 10 MB, and one that isn't a photo", async () => {
    await expect(prepareReceiptImage(new Uint8Array())).rejects.toThrow(/empty/);
    await expect(prepareReceiptImage(new Uint8Array(MAX_RECEIPT_IMAGE_BYTES + 1))).rejects.toThrow(
      /10 MB/,
    );
    await expect(
      prepareReceiptImage(new TextEncoder().encode("%PDF-1.7 not a photo")),
    ).rejects.toThrow(/can't read this file as a photo/);
  });
});
