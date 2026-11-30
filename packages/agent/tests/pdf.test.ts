import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { closeOcr, ocrReceiptImage } from "../src/ocr";
import { MAX_PDF_BYTES, MAX_PDF_PAGES, readPdfText, renderPdfPage } from "../src/pdf";
import { makeScannedPdf, makeTextPdf, PAYSLIP_LINES } from "./helpers/make-pdf";

// Real pdfjs (and real Tesseract for the scanned page), on this machine with no network.
// The PDFs are made up by ./helpers/make-pdf.ts.

afterAll(closeOcr);

describe("readPdfText", { timeout: 30_000 }, () => {
  it("reads a text PDF line by line, keeping the amount column apart", async () => {
    const { pageCount, pages } = await readPdfText(await makeTextPdf(PAYSLIP_LINES));
    expect(pageCount).toBe(1);
    const lines = pages[0]!.split("\n");
    expect(lines[0]).toBe("NORTHSIDE HOSPITAL PTY LTD");
    expect(lines).toContain("Pay date: 19/11/2026");
    // Two spaces or more between the label and its amount, never run together.
    expect(pages[0]).toMatch(/GROSS PAY {2,}3,642\.60/);
    expect(pages[0]).toMatch(/NET PAY {2,}2,805\.60/);
    expect(pages[0]).toMatch(/Ordinary hours 76\.00 @ \$42\.50 {2,}3,230\.00/);
  });

  it("reads each page, but only the first five", async () => {
    const pdf = await makeTextPdf(...Array.from({ length: 7 }, (_, i) => [`Page ${i + 1}`]));
    const { pageCount, pages } = await readPdfText(pdf);
    expect(pageCount).toBe(7);
    expect(pages).toEqual(["Page 1", "Page 2", "Page 3", "Page 4", "Page 5"]);
    expect(pages).toHaveLength(MAX_PDF_PAGES);
  });

  it("finds no text in a scanned PDF", async () => {
    const scanned = await makeScannedPdf(await makeTextPdf(PAYSLIP_LINES));
    const { pages } = await readPdfText(scanned);
    expect(pages[0]!.trim()).toBe("");
  });

  it("refuses an empty file, one over 10 MB, and one that isn't a PDF", async () => {
    await expect(readPdfText(new Uint8Array())).rejects.toThrow(/empty/);
    await expect(readPdfText(new Uint8Array(MAX_PDF_BYTES + 1))).rejects.toThrow(/10 MB/);
    await expect(readPdfText(new TextEncoder().encode("not a pdf at all"))).rejects.toThrow(
      /isn't a PDF we can read/,
    );
  });

  it("leaves the caller's bytes as they were", async () => {
    const pdf = await makeTextPdf(["Hello"]);
    const copy = new Uint8Array(pdf);
    await readPdfText(pdf);
    expect(pdf).toEqual(copy);
  });
});

describe("renderPdfPage", { timeout: 30_000 }, () => {
  it("draws a page about 2,000 pixels wide, which OCR can read", async () => {
    const scanned = await makeScannedPdf(await makeTextPdf(PAYSLIP_LINES));
    const png = await renderPdfPage(scanned);
    expect(await sharp(png).metadata()).toMatchObject({ format: "png", width: 2000 });
    const { text, confidence } = await ocrReceiptImage(png);
    expect(text).toContain("NORTHSIDE HOSPITAL");
    expect(text).toMatch(/NET PAY\s+2,805\.60/);
    expect(confidence).toBeGreaterThan(80);
  });

  it("refuses a page that isn't there", async () => {
    await expect(renderPdfPage(await makeTextPdf(["One page"]), 2)).rejects.toThrow(/no page 2/);
  });
});
