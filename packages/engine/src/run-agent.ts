import {
  AgentausError,
  type AgentausClient,
  type ChatMessage,
  type ChatResponse,
} from "@fincanvas/agent";
import type { Db, Prisma } from "@fincanvas/db";
import type { LiveFeedEvent } from "@fincanvas/shared";
import { todayIn } from "./dates";
import { OVERVIEW_TEMPLATE } from "./apply-blueprint";
import { loadSpaceContext } from "./space-context";
import { buildSystemMessage, PROMPT_VERSION } from "./system-prompt";
import { PHASE_2_TOOLS } from "./tools/index";
import { executeToolCall, toolDefinitions, type PendingActionView, type Tool } from "./tools/tool";

/** Most model calls in one run. Stops a confused AI looping forever and burning credit. */
export const MAX_ROUNDS = 8;

/** How many earlier messages in the Space are sent with each prompt. */
export const HISTORY_MESSAGES = 10;

/** Longest prompt we accept. */
export const MAX_PROMPT_LENGTH = 4000;

/** The label of the first step of every run. */
export const FIRST_STEP_LABEL = "Reading your request";

/** The label of each later model call, until it's known whether it answers or picks a tool. */
export const THINKING_LABEL = "Thinking it through";

/** A prompt we won't run: empty or too long. Checked before anything is saved. */
export class RunInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunInputError";
  }
}

export interface RunUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  /** What the run cost, in micro-dollars (1,000,000 = AUD $1.00). */
  costMicroAud: number;
}

/** One step, as saved in run_steps and shown in the live feed. */
export interface RunStepView {
  sequence: number;
  label: string;
  toolName: string | null;
  status: "succeeded" | "failed";
  /** The short result, written by our code: "$13,039.50 from 11 entries". */
  summary: string;
  /** Ids of the entries behind the step's figures. */
  entryIds: string[];
  durationMs: number;
}

/**
 * What happens during a run, as it happens: exactly the live feed's events (step 3.1), defined
 * in @fincanvas/shared so the API and the web app read the same shapes.
 */
export type RunEvent = LiveFeedEvent;

export interface RunResult {
  runId: string;
  /** "awaiting_approval": the AI answered, but an action waits for the user's yes or no. */
  status: "succeeded" | "awaiting_approval" | "failed" | "cancelled";
  /** What the user is shown. On failure, a plain explanation. */
  answer: string;
  steps: RunStepView[];
  /** Risky calls held for approval: show a card for each, then call decideAction. */
  pendingActions: PendingActionView[];
  usage: RunUsage;
  /** Model calls made. */
  rounds: number;
  /** What went wrong, in plain English, when status isn't "succeeded". */
  error?: string;
}

export interface RunAgentOptions {
  db: Db;
  agentaus: Pick<AgentausClient, "chatStream">;
  userId: string;
  spaceId: string;
  prompt: string;
  /** The tools the AI may use. Defaults to the Phase 2 tools. */
  tools?: readonly Tool[];
  /** The time "now", for working out today's date. Tests set it. */
  now?: Date;
  /** Cancels the run (for example when the user closes the page). */
  signal?: AbortSignal;
  onEvent?: (event: RunEvent) => void;
  /** Where unexpected errors are reported. Defaults to console.error. */
  logError?: (message: string, err: unknown) => void;
}

/**
 * One run of the agent loop: one prompt, answered (Phase 2, step 2.4).
 *
 * Checks the Space belongs to the user, records the run, sends the system prompt, recent chat and
 * the prompt to Agentaus with our tools, runs each tool call it makes (checked, permission-checked,
 * recorded as a step), and repeats until it answers in text or MAX_ROUNDS is reached.
 *
 * Throws only before the run is recorded: SpaceNotFoundError for a Space that isn't the user's,
 * RunInputError for an empty or too-long prompt. Everything after that, including Agentaus
 * errors, ends the run with status "failed" and a plain answer.
 */
export async function runAgent(options: RunAgentOptions): Promise<RunResult> {
  const { db, agentaus, userId, spaceId, signal } = options;
  const tools = options.tools ?? PHASE_2_TOOLS;
  const emit = options.onEvent ?? (() => {});
  const logError = options.logError ?? ((message, err) => console.error(message, err));

  const prompt = options.prompt.trim();
  if (!prompt) throw new RunInputError("The prompt is empty.");
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new RunInputError(`The prompt is longer than ${MAX_PROMPT_LENGTH} characters.`);
  }

  // The permission check comes first: nothing is recorded for someone else's Space.
  const context = await loadSpaceContext(db, { userId, spaceId });
  // So step labels can say which Space a linked read came from.
  const spaceNames = Object.fromEntries(
    [context.space, ...context.linkedSpaces].map((s) => [s.id, s.name]),
  );
  // An Overview reads every Space it links to when a read names none (step 4.7).
  const readsLinkedByDefault = context.space.template === OVERVIEW_TEMPLATE;
  const history = await recentMessages(db, spaceId, context.user.timeZone);

  const run = await db.agentRun.create({
    data: { spaceId, userId, trigger: "prompt", prompt, promptVersion: PROMPT_VERSION },
    select: { id: true },
  });
  emit({ type: "run_started", data: { runId: run.id } });
  await db.message.create({ data: { spaceId, role: "user", content: prompt, agentRunId: run.id } });

  const messages: ChatMessage[] = [
    buildSystemMessage(context, todayIn(context.user.timeZone, options.now)),
    ...history,
    { role: "user", content: prompt },
  ];
  const definitions = toolDefinitions(tools);
  const usage: RunUsage = {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    costMicroAud: 0,
  };
  const steps: RunStepView[] = [];
  const pendingActions: PendingActionView[] = [];
  let nextSequence = 0;
  let rounds = 0;
  /** The step that failed, when the run fails because of one. */
  let failedSequence: number | null = null;

  /** Announce a step as it begins, and give it its number. */
  function startStep(label: string, toolName: string | null): number {
    const sequence = nextSequence++;
    emit({ type: "step_started", data: { sequence, label, toolName } });
    return sequence;
  }

  /** Save a finished step and announce it. */
  async function saveStep(
    sequence: number,
    step: Omit<RunStepView, "sequence">,
    startedAt: Date,
    io: StepIo = {},
  ) {
    const view: RunStepView = { sequence, ...step };
    await db.runStep.create({
      data: {
        agentRunId: run.id,
        sequence: view.sequence,
        label: view.label,
        summary: view.summary,
        toolName: view.toolName,
        input: asJson(io.input),
        output: asJson(io.output),
        dataRefs: view.entryIds.length ? [{ table: "entries", ids: view.entryIds }] : [],
        status: view.status,
        startedAt,
        durationMs: view.durationMs,
      },
    });
    steps.push(view);
    emit({ type: "step_finished", data: view });
  }

  async function finish(
    status: RunResult["status"],
    answer: string,
    error?: string,
  ): Promise<RunResult> {
    if (status !== "cancelled" || answer) {
      await db.message.create({
        data: { spaceId, role: "assistant", content: answer, agentRunId: run.id },
      });
    }
    // A run that answered but left something waiting stays open until the user decides.
    if (status === "succeeded" && pendingActions.length) status = "awaiting_approval";
    await db.agentRun.update({
      where: { id: run.id },
      data: { status, finishedAt: new Date(), error: error ?? null },
    });
    if (status === "succeeded" || status === "awaiting_approval") {
      emit({
        type: "run_finished",
        data: { runId: run.id, status, answer, rounds, usage: { ...usage }, pendingActions },
      });
    } else {
      emit({
        type: "run_failed",
        data: {
          runId: run.id,
          status,
          message: answer || "Cancelled.",
          failedSequence,
          rounds,
          usage: { ...usage },
          pendingActions,
        },
      });
    }
    return {
      runId: run.id,
      status,
      answer,
      steps,
      pendingActions,
      usage,
      rounds,
      ...(error ? { error } : {}),
    };
  }

  // Every model call is a step, so the feed never looks frozen while Agentaus thinks. Step 0
  // ("Reading your request") starts at once: the first reply can take seconds.
  let modelStep: { sequence: number; label: string; startedAt: Date } | null = null;
  try {
    while (rounds < MAX_ROUNDS) {
      rounds++;
      const label = rounds === 1 ? FIRST_STEP_LABEL : THINKING_LABEL;
      modelStep = { sequence: startStep(label, null), label, startedAt: new Date() };
      const reply = await streamReply(agentaus, messages, definitions, signal, (text) =>
        emit({ type: "text_delta", data: { text } }),
      );
      await addUsage(db, run.id, usage, reply);
      const calls = reply.message.tool_calls ?? [];

      // Now we know what the call did, the step can say so. Only what's known: the AI may
      // choose more tools after seeing the results.
      const chose = calls.length === 1 ? "Chose a tool" : `Chose ${calls.length} tools`;
      await saveStep(
        modelStep.sequence,
        {
          label:
            rounds === 1
              ? FIRST_STEP_LABEL
              : calls.length
                ? "Choosing the next step"
                : "Writing the answer",
          toolName: null,
          status: "succeeded",
          summary: calls.length ? chose : rounds === 1 ? "Ready to answer" : "Answered",
          entryIds: [],
          durationMs: Date.now() - modelStep.startedAt.getTime(),
        },
        modelStep.startedAt,
      );
      modelStep = null;

      if (calls.length === 0) {
        return await finish("succeeded", (reply.message.content ?? "").trim());
      }

      // The API needs the assistant message back exactly as it came, before the tool results.
      messages.push(reply.message);
      for (const call of calls) {
        const startedAt = new Date();
        let sequence: number | undefined;
        const result = await executeToolCall(
          tools,
          { db, userId, spaceId, agentRunId: run.id, spaceNames, readsLinkedByDefault },
          call.function,
          { onStart: (label) => (sequence = startStep(label, call.function.name)) },
        );
        if (!result.ok && result.cause) logError(`Tool ${result.name} failed`, result.cause);
        sequence ??= startStep(result.label, result.name);
        await saveStep(
          sequence,
          {
            label: result.label,
            toolName: result.name,
            status: result.ok ? "succeeded" : "failed",
            summary: result.summary,
            entryIds: result.ok ? result.refs : [],
            durationMs: Date.now() - startedAt.getTime(),
          },
          startedAt,
          { input: result.input, output: result.ok ? result.data : { error: result.error } },
        );
        if (result.ok && result.pendingAction) {
          pendingActions.push(result.pendingAction);
          emit({ type: "approval_needed", data: { ...result.pendingAction, sequence } });
        }
        messages.push({ role: "tool", tool_call_id: call.id, content: result.content });
      }
    }

    return await finish(
      "failed",
      roundLimitAnswer(steps),
      `Stopped after ${MAX_ROUNDS} rounds of tool calls without an answer`,
    );
  } catch (err) {
    if (modelStep) {
      // It failed while Agentaus was working: that step is the one that failed.
      failedSequence = modelStep.sequence;
      await saveStep(
        modelStep.sequence,
        {
          label: modelStep.label,
          toolName: null,
          status: "failed",
          summary: signal?.aborted ? "Cancelled" : "Couldn't get an answer",
          entryIds: [],
          durationMs: Date.now() - modelStep.startedAt.getTime(),
        },
        modelStep.startedAt,
      );
    }
    if (signal?.aborted) return finish("cancelled", "", "Cancelled");
    if (err instanceof AgentausError) {
      return finish("failed", `Sorry, I couldn't finish that. ${err.message}`, err.message);
    }
    logError(`Agent run ${run.id} failed`, err);
    return finish("failed", "Sorry, something went wrong. Please try again.", "Unexpected error");
  }
}

interface StepIo {
  input?: unknown;
  output?: unknown;
}

/** Tool input and output are plain JSON already (parsed from, or sent as, JSON). */
const asJson = (value: unknown) =>
  value === undefined ? undefined : (value as Prisma.InputJsonValue);

/**
 * The last HISTORY_MESSAGES messages in the Space, oldest first, each marked with the day it was
 * sent in the user's time zone. When there are more, a note says so: the AI shouldn't assume it
 * has seen the whole conversation.
 *
 * The dates matter. Seen live (30 Nov 2026, in Sydney): earlier answers said "today (Sunday 29
 * November)", and without dates on them the AI took that as today and saved a new entry a day
 * early, even though the system message gave the right date.
 */
export async function recentMessages(
  db: Db,
  spaceId: string,
  timeZone: string,
): Promise<ChatMessage[]> {
  const rows = await db.message.findMany({
    where: { spaceId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: HISTORY_MESSAGES + 1,
    select: { role: true, content: true, createdAt: true },
  });
  const older = rows.length > HISTORY_MESSAGES;
  const recent = rows.slice(0, HISTORY_MESSAGES).reverse();
  return [
    ...(older
      ? [{ role: "system" as const, content: "Earlier messages in this Space are not shown." }]
      : []),
    ...recent.map((m) => ({
      role: m.role,
      content: `[Sent ${todayIn(timeZone, m.createdAt).label}] ${m.content}`,
    })),
  ];
}

/** One model call, streamed: text pieces go out as they arrive; returns the whole reply. */
async function streamReply(
  agentaus: Pick<AgentausClient, "chatStream">,
  messages: ChatMessage[],
  tools: ReturnType<typeof toolDefinitions>,
  signal: AbortSignal | undefined,
  onText: (text: string) => void,
): Promise<ChatResponse> {
  // A copy, so later pushes don't change what this call was sent.
  const request = { messages: [...messages], tools, reasoning_effort: "high" as const };
  for await (const event of agentaus.chatStream(request, { signal })) {
    if (event.type === "text") onText(event.text);
    if (event.type === "done") return event.response;
  }
  throw new AgentausError("bad_response", "Agentaus stopped replying part-way through.");
}

/** Add one call's usage to the run, in memory and in agent_runs, straight after the call. */
async function addUsage(db: Db, runId: string, usage: RunUsage, reply: ChatResponse) {
  const u = reply.usage;
  if (!u) return;
  usage.inputTokens += u.inputTokens;
  usage.cachedInputTokens += u.cachedInputTokens;
  usage.outputTokens += u.outputTokens;
  usage.costMicroAud += u.costMicroAud;
  await db.agentRun.update({
    where: { id: runId },
    data: {
      inputTokens: { increment: u.inputTokens },
      cachedInputTokens: { increment: u.cachedInputTokens },
      outputTokens: { increment: u.outputTokens },
      costMicroAud: { increment: u.costMicroAud },
    },
  });
}

/** What the user is told when a run hits MAX_ROUNDS: what was done so far, from our records. */
function roundLimitAnswer(steps: RunStepView[]): string {
  const done = steps.filter((s) => s.toolName && s.status === "succeeded").map((s) => s.label);
  const sofar = done.length ? ` So far I did this: ${done.join("; ")}.` : " Nothing was changed.";
  return `I stopped because this was taking too many steps.${sofar} Try asking in a simpler way.`;
}
