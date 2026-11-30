import type { Db } from "@fincanvas/db";
import {
  formatAud,
  type RunDetail,
  type RunStep,
  type RunSummary,
  type StepDetail,
  type StepEntry,
} from "@fincanvas/shared";
import { toIsoDate } from "./tools/fields";

/**
 * Reading saved runs back (Phase 3, steps 3.2, 3.5 and 3.6): a Space's run history, one run with
 * its steps ("See how I did this"), and one step with the entries behind it (the side panel).
 * Only the owner of the run's Space ever sees it; anything else is "not found" (null).
 */

/** Most runs one history page returns. */
export const MAX_RUN_HISTORY = 50;

const runSelect = {
  id: true,
  prompt: true,
  status: true,
  error: true,
  startedAt: true,
  finishedAt: true,
  inputTokens: true,
  cachedInputTokens: true,
  outputTokens: true,
  costMicroAud: true,
  _count: { select: { steps: true } },
  // The first assistant message is the AI's answer; later ones record approval outcomes.
  messages: {
    where: { role: "assistant" as const },
    orderBy: { createdAt: "asc" as const },
    take: 1,
    select: { content: true },
  },
} as const;

type RunRow = {
  id: string;
  prompt: string;
  status: RunSummary["status"];
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costMicroAud: number;
  _count: { steps: number };
  messages: { content: string }[];
};

function summaryOf(run: RunRow): RunSummary {
  return {
    id: run.id,
    prompt: run.prompt,
    status: run.status,
    answer: run.messages[0]?.content ?? null,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    usage: {
      inputTokens: run.inputTokens,
      cachedInputTokens: run.cachedInputTokens,
      outputTokens: run.outputTokens,
      costMicroAud: run.costMicroAud,
    },
    stepCount: run._count.steps,
  };
}

/** The entry ids saved on a step: data_refs is [{ table: "entries", ids: [...] }]. */
export function entryIdsOf(dataRefs: unknown): string[] {
  if (!Array.isArray(dataRefs)) return [];
  return dataRefs.flatMap((ref: unknown) => {
    if (!ref || typeof ref !== "object") return [];
    const { table, ids } = ref as { table?: unknown; ids?: unknown };
    return table === "entries" && Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === "string")
      : [];
  });
}

function stepOf(step: {
  sequence: number;
  label: string;
  summary: string | null;
  toolName: string | null;
  status: RunStep["status"];
  dataRefs: unknown;
  durationMs: number | null;
}): RunStep {
  return {
    sequence: step.sequence,
    label: step.label,
    summary: step.summary,
    toolName: step.toolName,
    status: step.status,
    entryCount: entryIdsOf(step.dataRefs).length,
    durationMs: step.durationMs,
  };
}

/** A Space's runs, newest first. Null if the Space isn't the user's. */
export async function listRuns(
  db: Db,
  { userId, spaceId, limit = 20 }: { userId: string; spaceId: string; limit?: number },
): Promise<RunSummary[] | null> {
  const space = await db.space.findFirst({
    where: { id: spaceId, ownerId: userId, deletedAt: null },
    select: { id: true },
  });
  if (!space) return null;
  const runs = await db.agentRun.findMany({
    where: { spaceId },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: Math.min(Math.max(limit, 1), MAX_RUN_HISTORY),
    select: runSelect,
  });
  return runs.map(summaryOf);
}

/** One run with its steps. Null if it doesn't exist or isn't in one of the user's Spaces. */
export async function getRun(
  db: Db,
  { userId, runId }: { userId: string; runId: string },
): Promise<RunDetail | null> {
  const run = await db.agentRun.findFirst({
    where: { id: runId, space: { ownerId: userId, deletedAt: null } },
    select: {
      ...runSelect,
      steps: {
        orderBy: { sequence: "asc" },
        select: {
          sequence: true,
          label: true,
          summary: true,
          toolName: true,
          status: true,
          dataRefs: true,
          durationMs: true,
        },
      },
      pendingActions: {
        where: { status: "pending" },
        orderBy: { createdAt: "asc" },
        select: { id: true, toolName: true, title: true },
      },
    },
  });
  if (!run) return null;
  return {
    ...summaryOf(run),
    error: run.error,
    steps: run.steps.map(stepOf),
    pendingActions: run.pendingActions,
  };
}

const documentNames: Record<string, string> = {
  invoice: "Invoice",
  quote: "Quote",
  receipt: "Receipt",
  statement: "Statement",
  payslip: "Payslip",
  report: "Report",
};

/**
 * One step with the entries behind it: the filter the AI used (its input), what our code returned
 * (the totals), and each entry, with the receipt or invoice it came from. Entries deleted since
 * the step ran are still listed, marked deleted, so the step still explains its figure.
 * Null if the run or step doesn't exist or isn't the user's.
 */
export async function getStepDetail(
  db: Db,
  { userId, runId, sequence }: { userId: string; runId: string; sequence: number },
): Promise<StepDetail | null> {
  const step = await db.runStep.findFirst({
    where: {
      agentRunId: runId,
      sequence,
      agentRun: { space: { ownerId: userId, deletedAt: null } },
    },
    select: {
      sequence: true,
      label: true,
      summary: true,
      toolName: true,
      status: true,
      dataRefs: true,
      durationMs: true,
      input: true,
      output: true,
    },
  });
  if (!step) return null;

  const ids = entryIdsOf(step.dataRefs);
  const rows = ids.length
    ? await db.entry.findMany({
        // Only the user's own Spaces: the run's, or one it read through a link (step 4.7). A
        // step's references can never reach another user's rows, even if a link were removed.
        where: { id: { in: ids }, space: { ownerId: userId } },
        orderBy: [{ occurredOn: "desc" }, { id: "desc" }],
        select: {
          id: true,
          type: true,
          amountCents: true,
          occurredOn: true,
          description: true,
          source: true,
          deletedAt: true,
          category: { select: { name: true } },
          contact: { select: { name: true } },
          sourceDocument: { select: { id: true, type: true, number: true } },
        },
      })
    : [];

  const entries: StepEntry[] = rows.map((row) => {
    const doc = row.sourceDocument;
    return {
      id: row.id,
      date: toIsoDate(row.occurredOn),
      type: row.type,
      description: row.description,
      amount: formatAud(row.amountCents),
      category: row.category?.name ?? null,
      contact: row.contact?.name ?? null,
      source: row.source,
      document: doc
        ? {
            id: doc.id,
            type: doc.type,
            number: doc.number,
            label: [documentNames[doc.type] ?? "Document", doc.number].filter(Boolean).join(" "),
          }
        : null,
      deleted: row.deletedAt !== null,
    };
  });

  return {
    ...stepOf(step),
    runId,
    input: step.input ?? null,
    output: step.output ?? null,
    entries,
  };
}
