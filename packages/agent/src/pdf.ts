/**
 * Reading PDFs on our own server (Phase 5, step 5.2): the text of a payslip, or a picture of a
 * scanned page for OCR.
 *
 * Uses pdfjs-dist (Mozilla's PDF reader, the one in Firefox), which is built for PDFs from
 * anyone. Since version 6 it never evaluates code from a PDF, and JavaScript in a PDF only runs
 * in pdfjs's own viewer, which we don't use. A page is drawn with @napi-rs/canvas, using pdfjs's own copies of the standard fonts (Helvetica, Times
 * and so on), so it looks the same on every machine.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import {
  getDocument,
  InvalidPDFException,
  PasswordException,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api";

/** The largest PDF we read. A payslip is usually under 500 KB. */
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

/** Only the first pages are read: a payslip is one or two. */
export const MAX_PDF_PAGES = 5;

/** A scanned page is drawn this wide in pixels for OCR (Tesseract reads best at about 2,000). */
const RENDER_WIDTH = 2_000;

const require = createRequire(import.meta.url);
const pdfjsRoot = dirname(require.resolve("pdfjs-dist/package.json"));
const STANDARD_FONTS = join(pdfjsRoot, "standard_fonts") + "/";

/** What a PDF says, page by page. */
export interface PdfText {
  /** How many pages the PDF has (only the first MAX_PDF_PAGES are read). */
  pageCount: number;
  /** The text of each page read, one string per page, lines in reading order. */
  pages: string[];
}

/** Open a PDF, run `use`, and always close it. Throws RangeError for a file we can't read. */
async function withPdf<T>(bytes: Uint8Array, use: (pdf: PDFDocumentProxy) => Promise<T>) {
  if (bytes.byteLength === 0) throw new RangeError("The PDF is empty.");
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new RangeError(
      `The PDF is ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB; the limit is 10 MB.`,
    );
  }
  const task = getDocument({
    // pdfjs takes the bytes over, so give it a copy and the caller keeps theirs.
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS,
    verbosity: 0,
  });
  try {
    let pdf: PDFDocumentProxy;
    try {
      pdf = await task.promise;
    } catch (err) {
      if (err instanceof PasswordException) {
        throw new RangeError("This PDF has a password. Save a copy without one and upload that.", {
          cause: err,
        });
      }
      if (err instanceof InvalidPDFException) {
        throw new RangeError("This file isn't a PDF we can read.", { cause: err });
      }
      throw err;
    }
    return await use(pdf);
  } finally {
    await task.destroy();
  }
}

/**
 * One page's text, line by line. PDFs store text as pieces placed on the page, not as lines, so
 * pieces at the same height are joined into one line, left to right, with two spaces where
 * there's a gap (so table columns stay apart: "Net pay  2,830.60").
 */
function pageText(items: TextItem[]): string {
  const pieces = items
    .filter((item) => item.str.trim() !== "")
    .map((item) => ({
      text: item.str,
      x: item.transform[4] as number,
      y: item.transform[5] as number,
      width: item.width,
      height: Math.abs(item.transform[3] as number) || 10,
    }))
    // Top of the page first (PDF y grows upwards), then left to right.
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const lines: (typeof pieces)[] = [];
  for (const piece of pieces) {
    const line = lines.at(-1);
    // Same line if it's within half a letter's height of the line's first piece.
    if (line && Math.abs(line[0]!.y - piece.y) <= line[0]!.height / 2) line.push(piece);
    else lines.push([piece]);
  }

  return lines
    .map((line) => {
      line.sort((a, b) => a.x - b.x);
      let text = "";
      let end = -Infinity;
      for (const piece of line) {
        const gap = piece.x - end;
        text +=
          text === "" ? "" : gap > piece.height * 0.8 ? "  " : gap > piece.height * 0.15 ? " " : "";
        text += piece.text.trim();
        end = piece.x + piece.width;
      }
      return text;
    })
    .join("\n");
}

/**
 * The text of a PDF's first pages (up to MAX_PDF_PAGES). A scanned PDF has little or no text:
 * draw its first page with `renderPdfPage` and read that with OCR.
 * Throws RangeError for an empty, too big, password-protected or broken PDF.
 */
export async function readPdfText(bytes: Uint8Array): Promise<PdfText> {
  return withPdf(bytes, async (pdf) => {
    const pages: string[] = [];
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PDF_PAGES); n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      pages.push(pageText(content.items.filter((item): item is TextItem => "str" in item)));
      page.cleanup();
    }
    return { pageCount: pdf.numPages, pages };
  });
}

/** Draw one page of a PDF (1 = the first) as a PNG about 2,000 pixels wide, for OCR. */
export async function renderPdfPage(bytes: Uint8Array, pageNumber = 1): Promise<Buffer> {
  return withPdf(bytes, async (pdf) => {
    if (pageNumber < 1 || pageNumber > pdf.numPages) {
      throw new RangeError(`The PDF has no page ${pageNumber}.`);
    }
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({
      scale: RENDER_WIDTH / page.getViewport({ scale: 1 }).width,
    });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    // pdfjs's types expect a browser canvas; @napi-rs/canvas is the Node one pdfjs supports.
    type BrowserCanvas = Parameters<PDFPageProxy["render"]>[0]["canvas"];
    await page.render({
      canvas: canvas as unknown as BrowserCanvas,
      viewport,
      background: "#ffffff",
    }).promise;
    page.cleanup();
    return canvas.toBuffer("image/png");
  });
}
