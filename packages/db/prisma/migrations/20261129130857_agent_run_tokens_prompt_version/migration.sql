-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN     "cached_input_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "prompt_version" INTEGER;
