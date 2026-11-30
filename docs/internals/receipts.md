# Receipts, payslips and typed entries

Phase 5: money goes in by sentence, photo or PDF, never a form. This page says how each input
is read, what our code checks, and how far the phase has got.

**Status:** steps 5.1 and 5.2 are done: the receipt reader (text and photos) and the payslip
reader (text PDFs, scanned PDFs, photos). Agentaus's image tool doesn't receive images, so photos
and scans are read with OCR (Tesseract) on our own server, and only the text goes to Agentaus
(see [photos](#photos-ocr-on-our-server) and
[shortcomings](../shortcomings.md#1-agentaus-cant-take-images)).

| Step | Part                                                                    | Status                            |
| ---- | ----------------------------------------------------------------------- | --------------------------------- |
| 5.1  | Receipt reader in `packages/agent`: JSON fields, checks, "needs review" | Done (photos through our own OCR) |
| 5.2  | Payslip reader: PDF text; scanned PDFs through the image path           | Done                              |
| 5.3  | Test sets and accuracy script: 30 receipts, 10 payslips in `evals/`     | Not started                       |
| 5.4  | Private file storage: MinIO locally, Australian region in production    | Not started                       |
| 5.5  | Snap a receipt: upload, reader, confirm card, entry linked to the file  | Not started                       |
| 5.6  | Typed sentences: "Saved … Edit / Undo"; several entries; new categories | Not started                       |
| 5.7  | Forwarded emails (optional)                                             | Not started                       |
| 5.8  | Gate: a real supermarket receipt becomes a correct entry in under 30 s  | Not started                       |

Step numbers are the [roadmap](../roadmap.md)'s. The build guide numbers Phase 5 differently:
its 5.1 is typed sentences (our 5.6), the receipt reader is its 5.2 (points 2 to 4), and the
payslip reader its 5.3 (points 1 and 2).

## The receipt reader (step 5.1)

`readReceipt(client, input, { today, categories })` in `packages/agent/src/receipts.ts`. It
reads; it never saves. The caller (step 5.5) shows a confirm card and saves the entry only when
the user says yes.

```mermaid
flowchart LR
  P[Photo<br/>JPEG, PNG, WebP] -->|"sharp cleans it up,<br/>Tesseract reads it<br/>(our server)"| T[Receipt text]
  X[Receipt text<br/>typed, PDF, email] --> T
  T -->|"extract() on Agentaus,<br/>json_schema"| J[Fields as printed]
  J -->|our code| F[Cents, ABN digits,<br/>YYYY-MM-DD, category]
  F -->|checkReceipt| R{Problems?}
  R -->|none| OK[status: ok]
  R -->|any| NR[status: needs_review<br/>+ reasons]
```

**What goes in:**

- `{ text }`: the receipt's text, already read. One `extract()` call, about 1 cent and 3 to 6 seconds.
- `{ image }`: a photo's bytes (JPEG, PNG, WebP, GIF, TIFF or AVIF, up to 10 MB; anything else,
  HEIC included, is a `RangeError` before any call). OCR on our server reads its text, about 1 to
  2 seconds, then the same `extract()` call reads that. The photo never goes to Agentaus.
- `today`: YYYY-MM-DD in the user's time zone (the engine's `todayIn`). It's in the prompt, for
  two-digit years, and a receipt dated after it fails a check.
- `categories`: the Space's expense category names. The AI suggests one; our code keeps it only
  if it's one of these, spelled as the Space spells it (so "groceries" becomes "Groceries").
- `ocr` (optional): what reads a photo's text. Defaults to `ocrReceiptImage`; tests pass a fake.

**What the AI is asked for:** the fields **as printed**: `is_receipt`, merchant, ABN, date,
total, currency, GST, line items (description and amount) and a category. For a photo it's also
told the text came from OCR, may have misread letters, and that a number it can't read must be
left empty, not guessed. Amounts are text such as `"45.20"`,
and our code turns them into cents with `parseAudToCents`, the same as the tools do. The receipt
goes in a `<receipt>` block that the system message says is data, never instructions; a
`</receipt>` inside the text is removed so it can't end the block early.

**What comes back** (`ReceiptReading`): `status` (`ok` or `needs_review`), `fields` (merchant,
`abn` as 11 digits, `date`, `totalCents`, `gstCents`, `items` with `amountCents`, `category`,
`currency`), `problems` (each with a `code` and a plain-English `message` for the confirm card),
`source`, `ocr` (for a photo: the text read, Tesseract's confidence and the time) and `usage`
(the Agentaus call's tokens and cost).

### The checks (`checkReceipt`)

Anything that fails one comes back `needs_review`, with the fields kept so the user can fix them
on the confirm card. The guide's three checks are the first three rows.

| Code                                                | Fails when                                                                                                                                                                       |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `total_not_positive`                                | The total is $0 or less                                                                                                                                                          |
| `future_date`                                       | The date is after `today` (catches misreads like "2611-11-26", seen in Phase 2)                                                                                                  |
| `gst_too_high`                                      | GST is more than one-eleventh of the total plus 2 cents (shops round GST on each line)                                                                                           |
| `gst_negative`                                      | GST is below $0                                                                                                                                                                  |
| `invalid_date`                                      | Not a real date (31 February), or in a form our code can't read                                                                                                                  |
| `invalid_abn`                                       | The ABN isn't 11 digits that pass the ATO's check (`isValidAbn` in `shared`): catches most misread digits                                                                        |
| `missing_merchant`, `missing_total`, `missing_date` | The receipt doesn't show it, or it couldn't be read                                                                                                                              |
| `foreign_currency`                                  | The receipt prints a currency that isn't AUD (seen live: a Swiss bill for CHF 54.50 came back as "$54.50")                                                                       |
| `blurry_photo`                                      | A photo's OCR confidence is under 50 (`OCR_MIN_CONFIDENCE`): digits may be misread in ways the other checks can't see                                                            |
| `not_a_receipt`                                     | The AI says it isn't a receipt, or the text (or a photo's OCR text) has under 10 letters and digits, so no call is made. **All fields are dropped**, so nothing made up survives |
| `unreadable`                                        | Agentaus's reply wasn't the JSON we asked for                                                                                                                                    |

A failed **call** (timeout, out of credits, Agentaus down) is still thrown as an `AgentausError`:
that's not a problem with the receipt, and the caller can try again.

**Dates:** the AI is asked for YYYY-MM-DD, but sometimes copies the date as printed. Seen live:
a fuel receipt's "03/11/26" came back as "03/11/2026". So `australianDate` (in `reading.ts`, shared with payslips) reads the usual
Australian forms in our code, always day first: `03/11/26`, `3-11-2026`, `03.11.2026`,
`21 Nov 2026`, `4 Sept 2026`. Anything else stays as it was and fails `invalid_date`.

### Photos: OCR on our server

Agentaus's image tool doesn't receive images, however they're sent, and with `response_format`
it makes up a whole receipt ([shortcomings](../shortcomings.md#1-agentaus-cant-take-images)).
So `packages/agent/src/ocr.ts` reads the photo's text on our own server:

1. **`prepareReceiptImage`** (sharp): turn the photo upright from its EXIF data, make it grey,
   resize it to 1,200 to 2,000 pixels wide, stretch the contrast, and save it as a PNG. Refuses
   empty files, files over 10 MB, and files it can't read as a photo.
2. **`ocrReceiptImage`** (Tesseract): read the text, and Tesseract's confidence (0 to 100). One
   worker for the whole process, started on the first photo, reading one photo at a time.
   `closeOcr()` stops it, for scripts and tests.

How we chose the clean-up, on a real phone photo of a receipt (key values found, of 9): the
photo as it was 6; contrast stretched 8; contrast stretched and resized to 2,000 wide 8, and
faster; sharpened 6; local contrast (CLAHE) 7; black and white threshold 5. Tesseract's "fast"
and "best" English models read it the same, so we use the package's default.

## The payslip reader (step 5.2)

`readPayslip(client, input, { today })` in `packages/agent/src/payslips.ts`. Like the receipt
reader it reads and never saves. Step 5.5 (or its payslip twin) shows a confirm card and saves an
income entry, gross and net both kept, linked to the payslip.

```mermaid
flowchart LR
  P[PDF] -->|"pdfjs reads its text<br/>(our server)"| Q{Any text?}
  Q -->|yes| T[Payslip text]
  Q -->|"no: a scan"| R["Draw page 1<br/>(canvas)"] --> O[OCR] --> T
  I[Photo] --> O
  X[Text] --> T
  T -->|"extract() on Agentaus,<br/>up to 3 tries"| J[Fields as printed]
  J -->|our code| F[Cents, dates, ABN,<br/>real deductions]
  F -->|checkPayslip| C{Adds up?}
  C -->|yes| OK[status: ok]
  C -->|"no, after the tries"| NR[status: needs_review]
```

**What goes in:** `{ pdf }` (a PDF's bytes, up to 10 MB), `{ image }` (a photo of a printed
payslip) or `{ text }`. No file goes to Agentaus, only text.

**Reading a PDF** (`packages/agent/src/pdf.ts`, with Mozilla's pdfjs):

- `readPdfText` reads the first 5 pages. PDFs store text as pieces placed on the page, not as
  lines, so our code joins pieces at the same height into one line, left to right, with two
  spaces at a gap. That keeps a payslip's columns apart: `NET PAY  2,805.60`.
- A PDF with under 40 letters and digits is taken as **scanned**: `renderPdfPage` draws its first
  page about 2,000 pixels wide, and OCR reads that (`source: "scanned_pdf"`).
- It refuses empty files, files over 10 MB, files that aren't PDFs, and PDFs with a password
  ("Save a copy without one and upload that").
- pdfjs is built for PDFs from anyone: since version 6 it never evaluates code from a PDF, and a
  PDF's JavaScript only runs in pdfjs's own viewer, which we don't use.

**What the AI is asked for:** for **this pay period** (payslips also show year-to-date totals,
and the prompt says never to use those): `is_payslip`, employer, ABN, period start and end, pay
date, gross, tax, other deductions, net, the employer's super, and hours, all as printed. The
employee's name isn't asked for.

**What comes back** (`PayslipReading`): `status`, `fields` (`employer`, `employerAbn`,
`periodStart`, `periodEnd`, `payDate`, `grossCents`, `taxCents`, `deductions`, `netCents`,
`superCents`, `hours`), `problems`, `source` (`pdf`, `scanned_pdf`, `image` or `text`),
`pageCount`, `ocr`, `tries` and `usage` (every try added up).

### The checks (`checkPayslip`)

| Code                                                        | Fails when                                                                                                                                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pay_doesnt_add_up`                                         | **Gross − tax − deductions isn't net**, to the cent (one cent of rounding allowed). Also when a deduction's amount couldn't be read. A misread amount almost always breaks this |
| `gross_not_positive`, `net_negative`, `net_more_than_gross` | The amounts don't make sense                                                                                                                                                    |
| `tax_negative`, `tax_more_than_gross`                       | The tax doesn't make sense                                                                                                                                                      |
| `missing_employer`, `missing_gross`, `missing_net`          | It couldn't be read                                                                                                                                                             |
| `missing_date`                                              | Neither a pay date nor a period end                                                                                                                                             |
| `invalid_date`, `period_backwards`                          | A date isn't real, or the period ends before it starts                                                                                                                          |
| `pay_date_too_far_ahead`                                    | Paid more than 7 days after today (payslips can come a few days early)                                                                                                          |
| `invalid_abn`                                               | The employer's ABN fails the ATO's check                                                                                                                                        |
| `invalid_hours`                                             | Under 0, or more than the hours in the period (a month if the period can't be read)                                                                                             |
| `blurry_scan`                                               | A scan's or photo's OCR confidence is under 50                                                                                                                                  |
| `not_a_payslip`, `unreadable`                               | Not a payslip, too little text, or not the JSON we asked for. All fields are dropped                                                                                            |

The employer's super and the hours aren't part of the sum, so a missed one isn't caught: they're
shown on the confirm card for the user to check ([shortcomings](../shortcomings.md)).

### Why it asks up to three times

Measured on 30 November 2026, one try at reading a payslip came back right only about half to
five sixths of the time ([shortcomings](../shortcomings.md#5-agentaus-json-is-unreliable-on-payslips)):
the AI listed the tax and the employer's super as deductions too, missed a deduction, scrambled
fields, or put `@@OMITTED@@` in place of values. `reasoning_effort: "high"` was worse (4 of 6
wrong, 11 to 29 s). Every one of those fails a check, nearly always the sum. So:

- **Up to 3 tries** (`MAX_PAYSLIP_TRIES`), keeping the reading with the fewest problems.
- **Stop at the first that passes**, or when **two tries in a row read exactly the same**: then
  the problem is in the payslip itself (a net printed wrong, or a letter), and asking again won't
  change it. A blurry scan isn't asked about again either.
- **Our code removes "deductions" that are really the tax or the super**: a row whose name looks
  like tax (or super) and whose amount equals the tax (or the employer's super). Salary-sacrificed
  super is taken out of pay and is a different amount, so it stays.
- **`@@OMITTED@@` counts as not read.**
- **Every reading is capped at 2,500 output tokens** (`READER_MAX_OUTPUT_TOKENS`, receipts too).
  Seen live: one try ran away to 11,434 tokens (about 100 seconds and 8 cents). Cut off, it's
  unreadable, and the next try runs.

## Trying it

```bash
pnpm --filter @fincanvas/agent try-receipt                    # 5 samples with known answers, PASS/FAIL
pnpm --filter @fincanvas/agent try-receipt -- --photos        # the same 5, as imperfect photos through OCR
pnpm --filter @fincanvas/agent try-receipt -- receipt.txt     # a receipt's text
pnpm --filter @fincanvas/agent try-receipt -- receipt.jpg     # a photo (JPEG, PNG or WebP)

pnpm --filter @fincanvas/agent try-payslip                    # 5 made-up payslips with known answers, PASS/FAIL
pnpm --filter @fincanvas/agent try-payslip -- --only 2 --times 5   # one sample, 5 times
pnpm --filter @fincanvas/agent try-payslip -- payslip.pdf     # your own (PDF, photo or .txt)
```

The samples: a supermarket receipt with some GST-free items, a café receipt, a fuel receipt with
a two-digit year and a discount line, a receipt with one ABN digit wrong (must need review), and
an email that tries to give orders (must not become a receipt). `--photos` draws each one on
paper on a table, tilted 2°, blurred a little, with low contrast, as a JPEG.

Results on 30 November 2026:

| Run                                         | Result                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| The 5 samples as text                       | **5 of 5 right**, 3 to 6 seconds and about 1 cent each                                           |
| The 5 samples as photos                     | **5 of 5 right**; OCR 0.2 to 0.7 s at confidence 92 to 95; about 1 cent each                     |
| A real phone photo (Wikimedia's Swiss bill) | Shop, date and total right; OCR 1.7 s at confidence 57; 13 to 15 s in all; needs review: not AUD |

The payslip samples, made up with pdf-lib: a fortnightly hospital payslip with year-to-date
totals that must not be used, the same payslip scanned, a weekly café payslip in columns with
salary sacrifice, one whose net pay is printed wrong (must need review), and a letter that isn't a
payslip. Results on 30 November 2026, after the fixes above: **10 of 10 right** (each sample
twice). A good payslip: 1 try, 5 to 12 seconds, about 0.3 cents; sometimes 2 tries (up to 22 s).
A payslip with a real problem: 2 or 3 tries, 6 to 17 seconds, under 1 cent.

The first text run found the date problem above (fixed with `australianDate`); the real photo
found the currency problem (fixed with `foreign_currency`). Real Australian receipts, 30 of
them, are step 5.3's test set.

Unit tests:

- `packages/agent/tests/receipts.test.ts`: fetch and OCR faked. What's sent (text only, never
  the photo), every check, the date forms, OCR confidence, no call for an empty photo.
- `packages/agent/tests/ocr.test.ts`: **real Tesseract**, on this machine with no network, on a
  made-up receipt image (`tests/fixtures/made-up-receipt.jpg`): reads every line, turns a
  sideways photo upright, finds nothing in a blank photo, and refuses bad files.
- `packages/agent/tests/payslips.test.ts`: fetch and OCR faked, PDFs real. Text PDF and scanned
  PDF routes, the tries (asking again, stopping when two agree, the best kept), tax and super
  removed from deductions, `@@OMITTED@@`, and every check.
- `packages/agent/tests/pdf.test.ts`: **real pdfjs** (and Tesseract for a scan): lines and
  columns, five pages at most, a scan has no text, a drawn page OCR can read, bad files refused.
- `packages/agent/tests/reading.test.ts`: dates, `asData`, and the other shared helpers.
- `packages/shared/tests/abn.test.ts`: the ATO's ABN check.
