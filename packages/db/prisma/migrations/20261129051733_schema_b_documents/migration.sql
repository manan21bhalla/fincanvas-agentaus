-- CreateEnum
CREATE TYPE "document_type" AS ENUM ('invoice', 'quote', 'receipt', 'statement', 'payslip', 'report');

-- CreateEnum
CREATE TYPE "document_status" AS ENUM ('draft', 'sent', 'paid', 'overdue', 'archived', 'received');

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "type" "document_type" NOT NULL,
    "status" "document_status" NOT NULL DEFAULT 'draft',
    "number" TEXT,
    "title" TEXT,
    "contact_id" UUID,
    "folder_id" UUID,
    "issued_on" DATE,
    "due_on" DATE,
    "currency" CHAR(3) NOT NULL DEFAULT 'AUD',
    "subtotal_cents" INTEGER,
    "gst_cents" INTEGER,
    "total_cents" INTEGER,
    "file_key" TEXT,
    "agent_run_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_lines" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(12,4) NOT NULL,
    "unit_price_cents" INTEGER NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "gst_applies" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "document_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "folders" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "smart_rule" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "folders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "documents_space_id_type_number_key" ON "documents"("space_id", "type", "number");

-- CreateIndex
CREATE UNIQUE INDEX "document_lines_document_id_position_key" ON "document_lines"("document_id", "position");

-- AddForeignKey
ALTER TABLE "entries" ADD CONSTRAINT "entries_source_document_id_fkey" FOREIGN KEY ("source_document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folders" ADD CONSTRAINT "folders_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folders" ADD CONSTRAINT "folders_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "folders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Schema B rules that Prisma's schema language can't express.

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$'),
  -- When all three are known, total = subtotal + GST, to the cent.
  ADD CONSTRAINT "documents_total_adds_up" CHECK (
    "subtotal_cents" IS NULL OR "gst_cents" IS NULL OR "total_cents" IS NULL
    OR "total_cents" = "subtotal_cents" + "gst_cents"
  ),
  ADD CONSTRAINT "documents_due_after_issue" CHECK (
    "due_on" IS NULL OR "issued_on" IS NULL OR "due_on" >= "issued_on"
  );

ALTER TABLE "document_lines"
  ADD CONSTRAINT "document_lines_quantity_not_zero" CHECK ("quantity" <> 0),
  ADD CONSTRAINT "document_lines_position" CHECK ("position" >= 0),
  -- The stored amount must be quantity × unit price, rounded to the nearest cent with halves
  -- away from zero: exactly what multiplyCents in @fincanvas/shared does. Postgres's round()
  -- on numeric rounds the same way, so code and database can never disagree about a line.
  ADD CONSTRAINT "document_lines_amount_matches" CHECK (
    "amount_cents" = round("quantity" * "unit_price_cents")
  );

ALTER TABLE "folders"
  ADD CONSTRAINT "folders_not_own_parent" CHECK ("parent_id" IS NULL OR "parent_id" <> "id"),
  ADD CONSTRAINT "folders_smart_rule_object" CHECK (
    "smart_rule" IS NULL OR jsonb_typeof("smart_rule") = 'object'
  );
