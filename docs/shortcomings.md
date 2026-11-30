# Shortcomings

Things that don't work the way the build guide planned, or that we know are weak, and what we
do instead. Each one says what's wrong, what it means for users, our workaround, and what would
fix it. Add to this page when you find one. When one is fixed, say so and when.

Smaller ideas and known drawbacks of our own code are in [improvements](improvements.md). What
we've measured about Agentaus is in [the Agentaus notes](agentaus-notes.md).

| #   | Shortcoming                                                                           | Workaround                                  | Status         |
| --- | ------------------------------------------------------------------------------------- | ------------------------------------------- | -------------- |
| 1   | [Agentaus can't take images](#1-agentaus-cant-take-images)                            | OCR with Tesseract on our server            | Worked around  |
| 2   | [OCR misreads hard photos](#2-ocr-misreads-hard-photos)                               | Checks, confidence, and the confirm card    | Measure in 5.3 |
| 3   | [iPhone HEIC photos can't be read](#3-iphone-heic-photos-cant-be-read)                | Ask for JPEG; browsers usually convert      | Open           |
| 4   | [Receipts in other currencies](#4-receipts-in-other-currencies)                       | Marked "needs review", never saved as AUD   | Open           |
| 5   | [Agentaus JSON is unreliable on payslips](#5-agentaus-json-is-unreliable-on-payslips) | The sum check, up to 3 tries, an output cap | Worked around  |
| 6   | [Payslip super and hours aren't checked](#6-payslip-super-and-hours-arent-checked)    | Shown on the confirm card                   | Open           |

## 1. Agentaus can't take images

**What's wrong.** The build guide reads receipt photos with Agentaus's built-in image tool,
`agentaus_image_analyse`: "up to 5 images, public URL or base64 data URL, 10 MB". That doesn't
work. We tested it on 29 and 30 November 2026, about 18 calls in all:

- **A base64 image**, sent every way the OpenAI-style API allows (as a message part, in the tool
  entry, as a top-level field, in the message text): the tool either doesn't run, or runs and
  says "no images were provided in the request".
- **A public image URL** (a sample receipt on Wikimedia), sent three ways: "no image was actually
  attached". So it isn't only base64.
- **The image tool together with `response_format`** (the guide's plan): the reply is valid JSON
  in the right shape, but **the whole receipt is made up** (a shop, items and a total that aren't
  on the image). The token count shows the tool never ran. Schema checks can't catch this.
- Agentaus has **no docs** for images (`/docs` is a landing page; the API pages are 404) and
  **no upload endpoint** (`/api/v1/files`, `/uploads`, `/images` are 404). Trellis Data, who run
  Agentaus, couldn't tell us more.

Details of every request: [Agentaus notes](agentaus-notes.md#receipt-reading-agentaus_image_analyse).

**What it means.** Without a workaround, "snap a receipt" (step 5.5) and scanned payslips (5.2)
can't work. (Scanned payslips use the same workaround: the page is drawn as an image and read
with OCR. See [receipts](internals/receipts.md#the-payslip-reader-step-52).) And if we'd trusted the guide's route, users would get believable fake entries.

**Workaround (30 November 2026): we read the photo's text ourselves, then send only the text.**

```
photo → sharp cleans it up → Tesseract OCR reads the text → extract() on Agentaus → our checks
```

- **Tesseract** (`tesseract.js`) is a free, open-source OCR engine. It runs on our own server, in
  `packages/agent/src/ocr.ts`, with the English data bundled in `@tesseract.js-data/eng`, so it
  needs no account, downloads nothing while it runs, and writes nothing to disk.
- **sharp** first turns the photo the right way up (from the camera's EXIF data), makes it grey,
  resizes it to 1,200 to 2,000 pixels wide, and stretches the contrast. On a real phone photo of
  a receipt, that found 8 of 9 key values, against 6 of 9 for the photo as it was. Heavier
  clean-up (black and white thresholding) made it worse: 5 of 9.
- **Agentaus still does the understanding**: the text goes through the same `extract()` call as
  a typed-out receipt, told that it came from OCR and may have misread letters. Everything after
  that (cents, the checks, "needs review") is the same for text and photos.
- **Never** `response_format` together with the image tool.

**How well it works** (30 November 2026, `try-receipt`):

| Test                                                                        | Result                                                                  |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 5 sample receipts as imperfect photos (tilted, blurred, low contrast, JPEG) | **5 of 5 right**; OCR 0.2 to 0.7 s, confidence 92 to 95                 |
| A real phone photo of a receipt (Wikimedia's Swiss hotel bill)              | Shop, date and total right; OCR 1.7 s, confidence 57; 13 to 15 s in all |
| The made-up receipt from Phase 2 (unit test)                                | Every line right, confidence 94                                         |

**What it costs us.**

- About **1 to 2 seconds** of server CPU per photo, one photo at a time per server (one Tesseract
  worker). Fine for now; a busy server would need a queue or more workers.
- About **75 MB** more in `node_modules`: Tesseract's WebAssembly engine (about 43 MB), the
  English data (13 MB) and sharp's image library (about 20 MB).
- Both must stay out of the API's production bundle (sharp has a native binary, Tesseract
  starts a worker from its own files). They're listed in `apps/api/package.json` so the bundler
  leaves them in `node_modules`; without that, the built server crashed on start. When we build
  the production container (Phase 0's deploy step, not done yet), it must install them on Linux,
  where pnpm picks sharp's Linux binary by itself.
- The photo never leaves our server, which is better for privacy than the guide's plan.
- OCR is weaker than an AI that can see the image. See shortcoming 2.

**What would fix it.** Agentaus making `agentaus_image_analyse` receive images, with docs saying
how. Then we'd compare it with Tesseract on the test set (step 5.3) and keep whichever reads
more receipts right. If Tesseract isn't good enough and Agentaus doesn't change, the next option
is a receipt OCR service hosted in Australia (AWS Textract AnalyzeExpense in Sydney, or Azure
Document Intelligence in Australia East), at about 1 US cent a receipt. Only `ocr.ts` would
change.

## 2. OCR misreads hard photos

**What's wrong.** Tesseract is good at clear, flat, printed text. It struggles with faded
thermal paper, crumpled or curved receipts, shadows, blur, and handwriting (handwritten tips or
totals can't be read at all). On the real photo above it read "Grosse Scheidegg" as
"Scheidegqg" and "Müller" as "Muller", and picked up noise from the table around the receipt.

**What it means.** Some photos will be read wrong or not at all.

**Workaround.** The reader can't make a misread right, but it stops one being saved quietly:

- Misread digits usually fail a check: an ABN digit fails the ATO's check, a wrong total or GST
  fails "GST is no more than one-eleventh of the total", a wrong year fails "not after today".
- Below an OCR confidence of 50 (`OCR_MIN_CONFIDENCE`), the reading needs review even if every
  check passes ("The photo is hard to read: check the numbers").
- The AI is told never to guess a number it can't read, and to leave it empty instead.
- Nothing is saved without the user's yes on the confirm card (step 5.5).

**Still to do.** Step 5.3's test set of 30 real receipts says whether we reach "9 out of 10 need
no edits", and what the confidence threshold should be. Cropping the receipt out of the photo
(finding the paper's edges) would remove the table noise; we haven't needed it yet.

## 3. iPhone HEIC photos can't be read

**What's wrong.** iPhones save photos as HEIC by default. sharp's prebuilt binaries can't decode
HEIC (the codec is patent-encumbered), so `prepareReceiptImage` refuses it with "We can't read
this file as a photo. Use a JPEG, PNG or WebP (on an iPhone, Settings › Camera › Formats › Most
Compatible)."

**What it means.** Probably little: when a web page asks for a photo, Safari on iPhone usually
converts it to JPEG before uploading. Uploading a HEIC file from the Files app would fail.

**To do in step 5.5.** Check with a real iPhone. If HEIC files do arrive, convert them in the
browser before uploading, or on the server with a HEIC decoder.

## 4. Receipts in other currencies

**What's wrong.** The app saves every amount as Australian dollars. A receipt from overseas
shows another currency, and before we added a check, a Swiss bill for CHF 54.50 came back as
"$54.50", ready to save.

**Workaround.** The AI copies any currency code the receipt prints. If it isn't AUD, the reading
needs review: "This receipt isn't in Australian dollars." A receipt that only shows "$" is taken
as AUD.

**What would fix it.** Saving the original amount and currency, and converting at the day's
rate. Not planned yet.

## 5. Agentaus JSON is unreliable on payslips

**What's wrong.** `extract()` asks Agentaus for JSON in a set shape (`response_format:
json_schema`). For receipts (8 fields) it's right nearly every time. For payslips (12 fields,
including a list of deductions) it isn't. Measured on 30 November 2026 with `try-payslip`, one
try was right only about half to five sixths of the time:

- **Tax and super counted twice**: "PAYG tax withheld" and "Superannuation guarantee" listed as
  deductions as well as in their own fields.
- **A deduction missed** ("Union fees $25.00"), though OCR had read the line perfectly.
- **Scrambled JSON**: field names as values (`"period_start": "super"`).
- **`@@OMITTED@@`** in place of the ABN, dates and amounts. Agentaus seems to hide what it takes
  for personal details (our sample has an employee's name on it). This isn't documented.
- **Runaway replies**: one try wrote 11,434 output tokens instead of about 400 (about 100
  seconds and 8 cents). Two more hit our 120-second time limit.
- `reasoning_effort: "high"` was **worse**: 4 of 6 wrong, 11 to 29 seconds, twice the cost.

**What it means.** Taken at its word, a payslip reading would often be wrong, or slow and dear.

**Workaround.** The payslip has its own answer key: gross − tax − deductions must equal net, to
the cent. A wrong reading almost never adds up by chance. So:

- Up to **3 tries**, stopping at the first that passes every check, keeping the best; and
  stopping early when two tries agree (then the payslip itself is wrong, and asking again won't
  help).
- Our code drops "deductions" whose name and amount match the tax or the super.
- `@@OMITTED@@` counts as not read.
- Every reading is capped at **2,500 output tokens** (`max_completion_tokens`, which Agentaus
  honours), so a runaway is cut off at about 20 seconds and 1.7 cents and counts as unreadable.

Result: **10 of 10 right** over the 5 samples twice. A good payslip usually takes 1 try (5 to 12
s, 0.3 cents), sometimes 2 or 3 (up to about 40 s, 1.6 cents).

**What would fix it.** Agentaus following the JSON schema strictly. Until then, if real payslips
(step 5.3) still need many tries, the next step is to ask the AI only _which line_ holds each
figure and take the amounts from the text ourselves, so it never copies a number.

## 6. Payslip super and hours aren't checked

**What's wrong.** The sum check covers gross, tax, deductions and net. The employer's super and
the hours are outside it, so if the AI misses or misreads one, no check notices. Seen once in 10
live runs: super left empty.

**Workaround.** Neither changes the income entry (that's gross and net). Both are shown on the
confirm card for the user to check.

**What would fix it.** A super check against the super guarantee rate (12% of ordinary-time
earnings from July 2025), if real payslips show it's worth it.
