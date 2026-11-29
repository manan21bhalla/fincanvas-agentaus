-- CreateEnum
CREATE TYPE "card_type" AS ENUM ('chart', 'number', 'note', 'document', 'task_list', 'goal');

-- CreateEnum
CREATE TYPE "goal_type" AS ENUM ('savings', 'budget', 'sales_target');

-- CreateEnum
CREATE TYPE "goal_period" AS ENUM ('week', 'month', 'quarter', 'financial_year');

-- CreateEnum
CREATE TYPE "goal_status" AS ENUM ('active', 'achieved', 'archived');

-- CreateEnum
CREATE TYPE "task_status" AS ENUM ('open', 'done', 'dismissed');

-- CreateEnum
CREATE TYPE "automation_kind" AS ENUM ('fixed', 'prompt');

-- CreateEnum
CREATE TYPE "memory_kind" AS ENUM ('fact', 'preference', 'rule');

-- CreateTable
CREATE TABLE "boards" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "boards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cards" (
    "id" UUID NOT NULL,
    "board_id" UUID NOT NULL,
    "type" "card_type" NOT NULL,
    "grid_x" INTEGER NOT NULL,
    "grid_y" INTEGER NOT NULL,
    "grid_w" INTEGER NOT NULL,
    "grid_h" INTEGER NOT NULL,
    "chart_recipe_id" UUID,
    "document_id" UUID,
    "goal_id" UUID,
    "content" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chart_recipes" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "spec" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "chart_recipes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chart_recipe_spaces" (
    "chart_recipe_id" UUID NOT NULL,
    "space_id" UUID NOT NULL,

    CONSTRAINT "chart_recipe_spaces_pkey" PRIMARY KEY ("chart_recipe_id","space_id")
);

-- CreateTable
CREATE TABLE "chart_snapshots" (
    "id" UUID NOT NULL,
    "chart_recipe_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "data" JSONB NOT NULL,
    "computed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chart_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goals" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "type" "goal_type" NOT NULL,
    "name" TEXT NOT NULL,
    "target_cents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'AUD',
    "period" "goal_period",
    "deadline" DATE,
    "starts_on" DATE NOT NULL,
    "category_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "alert_thresholds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "status" "goal_status" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "notes" TEXT,
    "due_on" DATE,
    "status" "task_status" NOT NULL DEFAULT 'open',
    "document_id" UUID,
    "created_by" "actor_type" NOT NULL,
    "agent_prompt" TEXT,
    "agent_run_id" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automations" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "automation_kind" NOT NULL,
    "cron" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL,
    "action" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "approved_at" TIMESTAMPTZ(3),
    "created_by" "actor_type" NOT NULL,
    "last_run_at" TIMESTAMPTZ(3),
    "next_run_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "automations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memories" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "fact" TEXT NOT NULL,
    "kind" "memory_kind" NOT NULL,
    "created_by" "actor_type" NOT NULL,
    "agent_run_id" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "memories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "chart_snapshots_chart_recipe_id_period_start_period_end_key" ON "chart_snapshots"("chart_recipe_id", "period_start", "period_end");

-- AddForeignKey
ALTER TABLE "boards" ADD CONSTRAINT "boards_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "boards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_chart_recipe_id_fkey" FOREIGN KEY ("chart_recipe_id") REFERENCES "chart_recipes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chart_recipes" ADD CONSTRAINT "chart_recipes_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chart_recipe_spaces" ADD CONSTRAINT "chart_recipe_spaces_chart_recipe_id_fkey" FOREIGN KEY ("chart_recipe_id") REFERENCES "chart_recipes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chart_recipe_spaces" ADD CONSTRAINT "chart_recipe_spaces_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chart_snapshots" ADD CONSTRAINT "chart_snapshots_chart_recipe_id_fkey" FOREIGN KEY ("chart_recipe_id") REFERENCES "chart_recipes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goals" ADD CONSTRAINT "goals_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automations" ADD CONSTRAINT "automations_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memories" ADD CONSTRAINT "memories_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Schema C rules that Prisma's schema language can't express.

ALTER TABLE "cards"
  ADD CONSTRAINT "cards_grid_position" CHECK (
    "grid_x" >= 0 AND "grid_y" >= 0 AND "grid_w" >= 1 AND "grid_h" >= 1
  ),
  -- A card must point at the thing its type shows.
  ADD CONSTRAINT "cards_target_matches_type" CHECK (
    ("type" NOT IN ('chart', 'number') OR "chart_recipe_id" IS NOT NULL)
    AND ("type" <> 'document' OR "document_id" IS NOT NULL)
    AND ("type" <> 'goal' OR "goal_id" IS NOT NULL)
  );

ALTER TABLE "chart_recipes"
  ADD CONSTRAINT "chart_recipes_spec_object" CHECK (jsonb_typeof("spec") = 'object'),
  ADD CONSTRAINT "chart_recipes_version" CHECK ("version" >= 1);

ALTER TABLE "chart_snapshots"
  ADD CONSTRAINT "chart_snapshots_period_order" CHECK ("period_end" >= "period_start");

ALTER TABLE "goals"
  ADD CONSTRAINT "goals_target_positive" CHECK ("target_cents" > 0),
  ADD CONSTRAINT "goals_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT "goals_period_or_deadline" CHECK ("period" IS NOT NULL OR "deadline" IS NOT NULL),
  ADD CONSTRAINT "goals_thresholds_positive" CHECK (0 < ALL ("alert_thresholds"));

ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_title_not_blank" CHECK (btrim("title") <> '');

ALTER TABLE "automations"
  -- Five space-separated fields; code builds the expression, this catches mistakes.
  ADD CONSTRAINT "automations_cron_fields" CHECK ("cron" ~ '^\S+( \S+){4}$'),
  ADD CONSTRAINT "automations_action_object" CHECK (jsonb_typeof("action") = 'object');

ALTER TABLE "memories"
  ADD CONSTRAINT "memories_fact_length" CHECK (char_length(btrim("fact")) BETWEEN 1 AND 500);

-- Time zones must be real IANA names ("Australia/Sydney"), because "this month" and every
-- schedule are worked out in them. Postgres refuses an unknown zone while checking, with
-- "time zone ... not recognized". This also covers users.time_zone from Schema A.
ALTER TABLE "automations"
  ADD CONSTRAINT "automations_time_zone_valid" CHECK (
    (TIMESTAMPTZ '2000-01-01 00:00:00+00' AT TIME ZONE "time_zone") IS NOT NULL
  );

ALTER TABLE "users"
  ADD CONSTRAINT "users_time_zone_valid" CHECK (
    (TIMESTAMPTZ '2000-01-01 00:00:00+00' AT TIME ZONE "time_zone") IS NOT NULL
  );
