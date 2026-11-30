/**
 * Made-up PDFs for tests, built with pdf-lib: no real payslip is ever in the repo.
 * Uses PDF's built-in Helvetica, so no fonts are needed on the machine.
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { renderPdfPage } from "../../src/pdf";

/** One line of a page: text on the left, and optionally an amount in a column on the right. */
export type PdfLine = string | [label: string, amount: string];

/** A text PDF (like one exported from payroll software), one page per array of lines. */
export async function makeTextPdf(...pages: PdfLine[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([595, 842]); // A4
    lines.forEach((line, i) => {
      const y = 790 - i * 22;
      const [label, amount] = typeof line === "string" ? [line, null] : line;
      page.drawText(label, { x: 50, y, size: 11, font });
      if (amount) {
        // Right-aligned at x = 480, like a payslip's amount column.
        page.drawText(amount, { x: 480 - font.widthOfTextAtSize(amount, 11), y, size: 11, font });
      }
    });
  }
  return doc.save();
}

/** A scanned PDF: each page of `pdf` drawn as a picture, with no text in it at all. */
export async function makeScannedPdf(pdf: Uint8Array): Promise<Uint8Array> {
  const png = await renderPdfPage(pdf, 1);
  const doc = await PDFDocument.create();
  const image = await doc.embedPng(png);
  const page = doc.addPage([595, 842]);
  page.drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
  return doc.save();
}

/** A made-up fortnightly payslip: gross $3,642.60 − tax $812.00 − union $25.00 = net $2,805.60. */
export const PAYSLIP_LINES: PdfLine[] = [
  "NORTHSIDE HOSPITAL PTY LTD",
  "ABN 51 824 753 556",
  "PAYSLIP",
  "Employee: Maya Example     Pay period: 03/11/2026 to 16/11/2026",
  "Pay date: 19/11/2026",
  "",
  ["Ordinary hours 76.00 @ $42.50", "3,230.00"],
  ["Weekend penalty rates", "412.60"],
  ["GROSS PAY", "3,642.60"],
  ["PAYG tax withheld", "812.00"],
  ["Union fees", "25.00"],
  ["NET PAY", "2,805.60"],
  "",
  ["Superannuation guarantee (12%) paid to AustralianSuper", "437.11"],
  ["Year to date gross", "48,321.40"],
  ["Year to date tax", "10,771.00"],
];
