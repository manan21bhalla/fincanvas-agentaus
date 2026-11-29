-- CreateEnum
CREATE TYPE "pending_action_status" AS ENUM ('pending', 'approved', 'rejected', 'failed');

-- CreateTable
CREATE TABLE "pending_actions" (
    "id" UUID NOT NULL,
    "space_id" UUID NOT NULL,
    "agent_run_id" UUID NOT NULL,
    "tool_name" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "title" TEXT NOT NULL,
    "status" "pending_action_status" NOT NULL DEFAULT 'pending',
    "result" JSONB,
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pending_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pending_actions_space_id_status_idx" ON "pending_actions"("space_id", "status");

-- CreateIndex
CREATE INDEX "pending_actions_agent_run_id_idx" ON "pending_actions"("agent_run_id");

-- CreateIndex
CREATE INDEX "pending_actions_decided_by_id_idx" ON "pending_actions"("decided_by_id");

-- AddForeignKey
ALTER TABLE "pending_actions" ADD CONSTRAINT "pending_actions_space_id_fkey" FOREIGN KEY ("space_id") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_actions" ADD CONSTRAINT "pending_actions_agent_run_id_fkey" FOREIGN KEY ("agent_run_id") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_actions" ADD CONSTRAINT "pending_actions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
