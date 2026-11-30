import type { ToolDefinition } from "@fincanvas/agent";
import type { Db } from "@fincanvas/db";
import { z } from "zod";
import type { LabelSpaces } from "./labels";

/**
 * What every tool runs with. The Space is the one the run is in; the user is the signed-in
 * person. `executeToolCall` checks the Space is theirs before any tool runs.
 */
export interface ToolContext {
  db: Db;
  userId: string;
  spaceId: string;
  /** The agent run making the call (from step 2.4), saved on new entries and audit rows. */
  agentRunId: string | null;
  /**
   * True only when the user has approved this exact call (`decideAction`), so a
   * needs-approval tool runs instead of waiting. The AI can never set it.
   */
  approved?: boolean;
  /** Names of the run's Space and its linked Spaces, by id, so labels can name a linked read. */
  spaceNames?: Record<string, string>;
  /**
   * True when the run's Space is an Overview: read tools then read every linked Space when the
   * AI names none (step 4.7). For display and defaults only; every read re-checks the links.
   */
  readsLinkedByDefault?: boolean;
}

/** What a tool's code returns: data for the AI, and the ids of the rows behind any figure. */
export interface ToolOutput<T = unknown> {
  data: T;
  /** Entry ids behind the figures. Saved on the run step so the live feed can show them. */
  refs: string[];
}

/** A tool: what the AI sees (name, description, input schema) and the code that runs it. */
export interface Tool<S extends z.ZodType = z.ZodType, T = unknown> {
  name: string;
  /** One line. Resent on every call, so keep it short. */
  description: string;
  /** Strict: unknown fields are rejected. The JSON schema the AI sees is made from this. */
  input: S;
  /**
   * The run step's plain-English label, from the checked input: "Pulling income for November
   * 2026". Written in code, never by the AI. Phase 3 turns these into the live feed.
   */
  label(input: z.output<S>, spaces: LabelSpaces): string;
  /**
   * The step's short result summary for the live feed, from what run() returned: "$13,039.50
   * from 11 entries", "Saved 1 entry". Written in code, never by the AI.
   */
  summary(data: T): string;
  /**
   * "safe" tools run straight away (read, draft, file). "needs_approval" tools (send, delete,
   * schedule) only run once the user says yes: until then the call is saved as a pending action.
   */
  risk: "safe" | "needs_approval";
  /**
   * For needs_approval tools: what the approval card asks, from the checked input, e.g.
   * "Delete Groceries, $45.00 on 30 Nov 2026". Also checks the call could run (the entry
   * exists), throwing ToolInputError if not, so the user is never asked to approve a mistake.
   */
  confirm?(ctx: ToolContext, input: z.output<S>): Promise<string>;
  run(ctx: ToolContext, input: z.output<S>): Promise<ToolOutput<T>>;
}

/** Keeps the input type of `run` tied to the schema. */
export function defineTool<S extends z.ZodType, T>(tool: Tool<S, T>): Tool<S, T> {
  return tool;
}

/**
 * A mistake the AI can fix itself, such as an unknown category. The message goes back to the
 * AI word for word, so say what was wrong and what would work.
 */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

/** The JSON schema for a tool's input, as the AI sees it. */
export function toolParameters(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dropped, ...parameters } = z.toJSONSchema(schema, {
    // The AI writes the raw input; Zod then checks and converts it (amounts to cents).
    io: "input",
    override: (ctx) => {
      // Strict: the AI can't add fields we don't know about.
      if (ctx.jsonSchema.type === "object") ctx.jsonSchema.additionalProperties = false;
      // Dates and ids get long regexes from Zod. "format" says the same in a few tokens, and
      // every schema is resent on every call; Zod still checks the exact pattern on our side.
      if (ctx.jsonSchema.format && ctx.jsonSchema.pattern) delete ctx.jsonSchema.pattern;
    },
  });
  return parameters;
}

/** The tool list sent to Agentaus. */
export function toolDefinitions(tools: readonly Tool[]): ToolDefinition[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: toolParameters(tool.input),
    },
  }));
}

export type ToolCallResult =
  | {
      ok: true;
      name: string;
      /** The step label for the live feed. */
      label: string;
      /** The step's short result summary for the live feed. */
      summary: string;
      input: unknown;
      data: unknown;
      refs: string[];
      /** The text for the `tool` message sent back to Agentaus. */
      content: string;
      /** Set when the call was held for the user's approval instead of run. */
      pendingAction?: PendingActionView;
    }
  | {
      ok: false;
      name: string;
      label: string;
      /** "Couldn't do this: …", for the live feed. */
      summary: string;
      /** The parsed arguments, when they could be read. */
      input?: unknown;
      /** What the AI is told. Never includes internal details. */
      error: string;
      content: string;
      /** The underlying error, for our logs, when something unexpected broke. */
      cause?: unknown;
    };

/** A held call, as the approval card needs it. */
export interface PendingActionView {
  id: string;
  toolName: string;
  /** What the card asks: "Delete Groceries, $45.00 on 30 Nov 2026". */
  title: string;
}

function failure(
  name: string,
  label: string,
  error: string,
  extra: { input?: unknown; cause?: unknown } = {},
): ToolCallResult {
  const summary = `Couldn't do this: ${firstSentence(error)}`;
  return { ok: false, name, label, summary, error, content: JSON.stringify({ error }), ...extra };
}

/** The first sentence or line of an error, short enough for one line of the feed. */
function firstSentence(text: string): string {
  const line = text.split("\n")[0] ?? "";
  const end = line.search(/[.!?](\s|$)/);
  const sentence = end === -1 ? line : line.slice(0, end + 1);
  return sentence.length > 120 ? `${sentence.slice(0, 119)}…` : sentence;
}

/** Hooks the loop uses to follow a call as it runs. */
export interface ToolCallHooks {
  /**
   * Called once, as soon as the step's label is known (after the arguments are read and
   * checked), before the tool runs: the moment the live feed shows "step_started".
   */
  onStart?(label: string): void;
}

/** The label when the input couldn't be read, so there's nothing to describe. */
const fallbackLabel = (name: string) => `Trying ${name.replace(/_/g, " ")}`;

/**
 * Run one tool call from the AI: find the tool, read and check its arguments with Zod, check the
 * Space belongs to the user, then run it. Never throws for anything the AI did; every problem
 * becomes an error result the AI can read and fix.
 */
export async function executeToolCall(
  tools: readonly Tool[],
  ctx: ToolContext,
  call: { name: string; arguments: string },
  hooks: ToolCallHooks = {},
): Promise<ToolCallResult> {
  const result = await runToolCall(tools, ctx, call, (label) => hooks.onStart?.(label));
  return result;
}

async function runToolCall(
  tools: readonly Tool[],
  ctx: ToolContext,
  call: { name: string; arguments: string },
  onStart: (label: string) => void,
): Promise<ToolCallResult> {
  let started = false;
  const start = (label: string) => {
    if (!started) onStart(label);
    started = true;
  };
  const failed = (...args: Parameters<typeof failure>) => {
    start(args[1]);
    return failure(...args);
  };

  const tool = tools.find((t) => t.name === call.name);
  if (!tool) {
    return failed(
      call.name,
      fallbackLabel(call.name),
      `Unknown tool "${call.name}". Available: ${tools.map((t) => t.name).join(", ")}.`,
    );
  }

  let raw: unknown;
  try {
    raw = call.arguments.trim() === "" ? {} : JSON.parse(call.arguments);
  } catch {
    return failed(
      tool.name,
      fallbackLabel(tool.name),
      "The arguments were not valid JSON. Send a JSON object.",
    );
  }

  const parsed = tool.input.safeParse(raw);
  if (!parsed.success) {
    return failed(
      tool.name,
      fallbackLabel(tool.name),
      `Invalid arguments:\n${z.prettifyError(parsed.error)}`,
      { input: raw },
    );
  }

  const label = tool.label(parsed.data, ctx);
  start(label);
  try {
    await assertSpaceAccess(ctx);
    if (tool.risk === "needs_approval" && !ctx.approved) {
      return await holdForApproval(tool, ctx, raw, parsed.data);
    }
    const output = await tool.run(ctx, parsed.data);
    return {
      ok: true,
      name: tool.name,
      label,
      summary: tool.summary(output.data),
      input: raw,
      data: output.data,
      refs: output.refs,
      content: JSON.stringify(output.data),
    };
  } catch (err) {
    if (err instanceof ToolInputError)
      return failure(tool.name, label, err.message, { input: raw });
    return failure(
      tool.name,
      label,
      `Something went wrong running ${tool.name}. Try again later.`,
      {
        input: raw,
        cause: err,
      },
    );
  }
}

/**
 * Don't run a risky call: save it as a pending action and tell the AI it's waiting, so it can
 * finish its reply without claiming it's done.
 */
async function holdForApproval(
  tool: Tool,
  ctx: ToolContext,
  raw: unknown,
  input: unknown,
): Promise<ToolCallResult> {
  if (!tool.confirm) throw new Error(`${tool.name} needs approval but has no confirm()`);
  // First: could it run at all? A mistake goes back to the AI, never onto an approval card.
  const title = await tool.confirm(ctx, input);
  if (!ctx.agentRunId) throw new Error(`${tool.name} needs approval, which needs an agent run`);
  const action = await ctx.db.pendingAction.create({
    data: {
      spaceId: ctx.spaceId,
      agentRunId: ctx.agentRunId,
      toolName: tool.name,
      input: raw as object,
      title,
    },
    select: { id: true },
  });
  const data = {
    status: "waiting_for_approval",
    action: title,
    note: "Nothing has happened yet. The user sees an approval card for this. Tell them it's waiting for their approval; don't say it's done.",
  };
  return {
    ok: true,
    name: tool.name,
    label: `Asking you to approve: ${title}`,
    summary: "Waiting for your approval",
    input: raw,
    data,
    refs: [],
    content: JSON.stringify(data),
    pendingAction: { id: action.id, toolName: tool.name, title },
  };
}

/**
 * The permission check, in code: the Space must exist, not be deleted, and belong to the user.
 * The same message for all three, so a run can't learn whether another user's Space exists.
 */
async function assertSpaceAccess(ctx: ToolContext): Promise<void> {
  const space = await ctx.db.space.findFirst({
    where: { id: ctx.spaceId, ownerId: ctx.userId, deletedAt: null },
    select: { id: true },
  });
  if (!space) throw new ToolInputError("This Space can't be found.");
}
