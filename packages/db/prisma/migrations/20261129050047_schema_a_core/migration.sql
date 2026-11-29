-- CreateEnum
CREATE TYPE "plan" AS ENUM ('free', 'pro');

-- CreateEnum
CREATE TYPE "category_kind" AS ENUM ('income', 'expense');

-- CreateEnum
CREATE TYPE "contact_kind" AS ENUM ('client', 'supplier', 'employer', 'housemate', 'other');

-- CreateEnum
CREATE TYPE "entry_type" AS ENUM ('income', 'expense', 'transfer');

-- CreateEnum
CREATE TYPE "entry_source" AS ENUM ('manual', 'receipt', 'payslip', 'invoice', 'ai', 'import');

-- CreateEnum
CREATE TYPE "entry_status" AS ENUM ('confirmed', 'needs_review');

-- CreateEnum
CREATE TYPE "audit_action" AS ENUM ('create', 'update', 'delete', 'restore');

-- CreateEnum
CREATE TYPE "actor_type" AS ENUM ('user', 'ai', 'system');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "time_zone" TEXT NOT NULL DEFAULT 'Australia/Sydney',
    "plan" "plan" NOT NULL DEFAULT 'free',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "spaces" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "template" TEXT,
    "currency" CHAR(3) NOT NULL DEFAULT 'AUD',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "business_name" TEXT,
    "abn" CHAR(11),
    "gst_registered" BOOLEAN NOT NULL DEFAULT false,
    "business_address" TEXT,
    "doc_hub_dataset_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "spaces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "space_links" (
    "from_space_id" UUID NOT NULL,
    "to_space_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "space_links_pkey" PRIMARY KEY ("from_space_id","to_space_id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "category_kind" NOT NULL,
    "colour" CHAR(7),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contacts" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "contact_kind" NOT NULL DEFAULT 'other',
    "email" TEXT,
    "phone" TEXT,
    "abn" CHAR(11),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entries" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "type" "entry_type" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "gst_cents" INTEGER NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'AUD',
    "occurred_on" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "category_id" UUID,
    "contact_id" UUID,
    "source" "entry_source" NOT NULL DEFAULT 'manual',
    "source_document_id" UUID,
    "confidence" REAL,
    "status" "entry_status" NOT NULL DEFAULT 'confirmed',
    "agent_run_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "table_name" TEXT NOT NULL,
    "row_id" UUID NOT NULL,
    "action" "audit_action" NOT NULL,
    "actor_type" "actor_type" NOT NULL,
    "actor_user_id" UUID,
    "agent_run_id" UUID,
    "before" JSONB,
    "after" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "categories_space_id_kind_name_key" ON "categories"("space_id", "kind", "name");

-- AddForeignKey
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_links" ADD CONSTRAINT "space_links_from_space_id_fkey" FOREIGN KEY ("from_space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "space_links" ADD CONSTRAINT "space_links_to_space_id_fkey" FOREIGN KEY ("to_space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entries" ADD CONSTRAINT "entries_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entries" ADD CONSTRAINT "entries_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entries" ADD CONSTRAINT "entries_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Schema A rules that Prisma's schema language can't express.
-- Appended to the end of the migration that creates the Schema A tables.

-- Money: never a zero entry; GST can't be more than the amount it's part of.
ALTER TABLE "entries"
  ADD CONSTRAINT "entries_amount_not_zero" CHECK ("amount_cents" <> 0),
  ADD CONSTRAINT "entries_gst_within_amount" CHECK (abs("gst_cents") <= abs("amount_cents")),
  ADD CONSTRAINT "entries_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "entries_confidence_range" CHECK ("confidence" IS NULL OR ("confidence" >= 0 AND "confidence" <= 1));

ALTER TABLE "spaces"
  ADD CONSTRAINT "spaces_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "spaces_abn_digits" CHECK ("abn" IS NULL OR "abn" ~ '^[0-9]{11}$');

ALTER TABLE "contacts"
  ADD CONSTRAINT "contacts_abn_digits" CHECK ("abn" IS NULL OR "abn" ~ '^[0-9]{11}$');

ALTER TABLE "categories"
  ADD CONSTRAINT "categories_colour_hex" CHECK ("colour" IS NULL OR "colour" ~ '^#[0-9A-Fa-f]{6}$');

-- A Space never links to itself.
ALTER TABLE "space_links"
  ADD CONSTRAINT "space_links_not_self" CHECK ("from_space_id" <> "to_space_id");

-- audit_log is append-only: rows can be added, and removed along with their Space,
-- but never edited. The one allowed change is Postgres clearing actor_user_id when that
-- user's account is deleted (the foreign key's ON DELETE SET NULL).
CREATE FUNCTION "audit_log_block_update"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  unchanged "audit_log" := OLD;
BEGIN
  unchanged."actor_user_id" := NULL;
  IF NEW."actor_user_id" IS NULL AND NEW IS NOT DISTINCT FROM unchanged THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_log rows cannot be changed (id %)', OLD."id"
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "audit_log_no_update"
  BEFORE UPDATE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION "audit_log_block_update"();
