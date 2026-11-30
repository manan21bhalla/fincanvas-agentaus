import type { Db, Prisma } from "@fincanvas/db";
import { spaceBlueprintSchema, type SpaceBlueprint } from "@fincanvas/shared";
import { todayIn } from "./dates";

/** The template name that marks an Overview: new Spaces are linked into these automatically. */
export const OVERVIEW_TEMPLATE = "overview";

/** The blueprint failed its checks. `problems` says what and where, one line each. */
export class BlueprintError extends Error {
  constructor(public readonly problems: string[]) {
    super(`The blueprint has ${problems.length} problem(s): ${problems.join("; ")}`);
    this.name = "BlueprintError";
  }
}

/** The user already has a (non-deleted) Space with this name, ignoring capitals. */
export class SpaceNameTakenError extends Error {
  constructor(public readonly spaceName: string) {
    super(`You already have a Space called "${spaceName}"`);
    this.name = "SpaceNameTakenError";
  }
}

export interface AppliedBlueprint {
  spaceId: string;
  name: string;
  /** How many of each thing were created, for the "Created …" message and the tests. */
  created: {
    categories: number;
    boards: number;
    cards: number;
    charts: number;
    folders: number;
    goals: number;
    tasks: number;
    memories: number;
    /** Spaces the new Space reads (an Overview). */
    linksOut: number;
    /** Existing Overviews that now read the new Space. */
    addedToOverviews: number;
  };
}

/** What's kept in `spaces.settings` from a blueprint. */
export interface SpaceSettingsFromBlueprint {
  /** Offered to the user, never switched on here: automations need a yes once (10.5). */
  suggestedAutomations: SpaceBlueprint["suggested_automations"];
}

export interface ApplyBlueprintOptions {
  db: Db;
  userId: string;
  /** A blueprint as written (a template, the AI's output, a request body). Checked here. */
  blueprint: unknown;
  /** "now", for today's date in the user's time zone. Tests set it. */
  now?: Date;
}

/**
 * Create a new Space from a blueprint (step 4.2): check it, then create the Space and everything
 * in it in ONE transaction, so a failure part-way leaves nothing behind.
 *
 * Throws BlueprintError (the blueprint is wrong) or SpaceNameTakenError before anything is
 * written. Every row belongs to the signed-in user: links only ever join their own Spaces.
 */
export async function applyBlueprint(options: ApplyBlueprintOptions): Promise<AppliedBlueprint> {
  const { db, userId } = options;

  const parsed = spaceBlueprintSchema.safeParse(options.blueprint);
  if (!parsed.success) {
    throw new BlueprintError(
      parsed.error.issues.map((i) =>
        i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message,
      ),
    );
  }
  const bp = parsed.data;

  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timeZone: true },
  });
  const today = todayIn(user.timeZone, options.now).isoDate;

  return db.$transaction(async (tx) => {
    // Names are unique per user (case-insensitive) so the user and the AI can tell Spaces apart.
    const clash = await tx.space.findFirst({
      where: {
        ownerId: userId,
        deletedAt: null,
        name: { equals: bp.space.name, mode: "insensitive" },
      },
      select: { id: true },
    });
    if (clash) throw new SpaceNameTakenError(bp.space.name);

    const settings: SpaceSettingsFromBlueprint = {
      suggestedAutomations: bp.suggested_automations,
    };
    const space = await tx.space.create({
      data: {
        ownerId: userId,
        name: bp.space.name,
        description: bp.space.description ?? null,
        template: bp.space.template ?? null,
        businessName: bp.space.business_name ?? null,
        gstRegistered: bp.space.gst_registered,
        settings: settings as unknown as Prisma.InputJsonValue,
      },
      select: { id: true, name: true },
    });
    const spaceId = space.id;

    // Categories, then a name → id lookup (names match without caring about capitals).
    await tx.category.createMany({
      data: [
        ...bp.categories.income.map((name) => ({ spaceId, name, kind: "income" as const })),
        ...bp.categories.expense.map((name) => ({ spaceId, name, kind: "expense" as const })),
      ],
    });
    const categoryRows = await tx.category.findMany({
      where: { spaceId },
      select: { id: true, name: true, kind: true },
    });
    const categoryId = (name: string, kind: "income" | "expense") => {
      const row = categoryRows.find(
        (c) => c.kind === kind && c.name.toLowerCase() === name.trim().toLowerCase(),
      );
      // The schema has already proved every name exists; this can't happen.
      if (!row) throw new Error(`Category "${name}" (${kind}) missing after create`);
      return row.id;
    };

    // Goals before boards, so goal cards can point at them.
    const goalIds = new Map<string, string>();
    for (const goal of bp.goals) {
      const kind = goal.type === "sales_target" ? "income" : "expense";
      const row = await tx.goal.create({
        data: {
          spaceId,
          type: goal.type,
          name: goal.name,
          targetCents: goal.target,
          period: goal.period ?? null,
          startsOn: dateOnly(today),
          deadline:
            goal.deadline_in_months === undefined
              ? null
              : dateOnly(addMonths(today, goal.deadline_in_months)),
          categoryIds: (goal.categories ?? []).map((name) => categoryId(name, kind)),
          alertThresholds: goal.alerts,
        },
        select: { id: true },
      });
      goalIds.set(goal.name.toLowerCase(), row.id);
    }

    // Links: the new Space reads every other Space (an Overview); and every existing Overview
    // reads the new Space, so "everything together" stays true.
    const otherSpaces = await tx.space.findMany({
      where: { ownerId: userId, deletedAt: null, id: { not: spaceId } },
      select: { id: true, template: true },
    });
    const linksOut = bp.links === "all_my_spaces" ? otherSpaces.map((s) => s.id) : [];
    const overviews = otherSpaces.filter((s) => s.template === OVERVIEW_TEMPLATE).map((s) => s.id);
    await tx.spaceLink.createMany({
      data: [
        ...linksOut.map((toSpaceId) => ({ fromSpaceId: spaceId, toSpaceId })),
        ...overviews.map((fromSpaceId) => ({ fromSpaceId, toSpaceId: spaceId })),
      ],
      skipDuplicates: true,
    });

    // Boards and cards. Each chart or number card gets its own recipe row.
    let cards = 0;
    let charts = 0;
    for (const [position, board] of bp.boards.entries()) {
      const boardRow = await tx.board.create({
        data: { spaceId, name: board.name, position },
        select: { id: true },
      });
      for (const card of board.cards) {
        let chartRecipeId: string | null = null;
        let goalId: string | null = null;
        let content: Prisma.InputJsonValue | undefined;

        if (card.type === "chart" || card.type === "number") {
          const recipe = await tx.chartRecipe.create({
            data: {
              spaceId,
              title: card.recipe.title,
              spec: card.recipe as unknown as Prisma.InputJsonValue,
              // Which Spaces it reads. Checked against the links every time it runs (4.7).
              reads: {
                create: [
                  ...(card.recipe.read === "linked_spaces" ? [] : [{ spaceId }]),
                  ...(card.recipe.read === "this_space"
                    ? []
                    : linksOut.map((linked) => ({ spaceId: linked }))),
                ],
              },
            },
            select: { id: true },
          });
          chartRecipeId = recipe.id;
          charts++;
        } else if (card.type === "goal") {
          goalId = goalIds.get(card.goal.toLowerCase()) ?? null;
        } else if (card.type === "note") {
          content = { text: card.text };
        } else {
          content = { title: card.title };
        }

        await tx.card.create({
          data: {
            boardId: boardRow.id,
            type: card.type,
            gridX: card.x,
            gridY: card.y,
            gridW: card.w,
            gridH: card.h,
            chartRecipeId,
            goalId,
            ...(content === undefined ? {} : { content }),
          },
        });
        cards++;
      }
    }

    // Folders, then their subfolders.
    let folders = 0;
    for (const folder of bp.folders) {
      const parent = await tx.folder.create({
        data: { spaceId, name: folder.name },
        select: { id: true },
      });
      folders++;
      if (folder.children.length) {
        await tx.folder.createMany({
          data: folder.children.map((child) => ({
            spaceId,
            parentId: parent.id,
            name: child.name,
          })),
        });
        folders += folder.children.length;
      }
    }

    await tx.task.createMany({
      data: bp.suggested_tasks.map((task) => ({
        spaceId,
        title: task.title,
        notes: task.notes ?? null,
        dueOn: task.due_in_days === undefined ? null : dateOnly(addDays(today, task.due_in_days)),
        createdBy: "system" as const,
      })),
    });

    await tx.memory.createMany({
      data: bp.memories.map((memory) => ({
        spaceId,
        fact: memory.fact,
        kind: memory.kind,
        createdBy: "user" as const,
      })),
    });

    const created: AppliedBlueprint["created"] = {
      categories: categoryRows.length,
      boards: bp.boards.length,
      cards,
      charts,
      folders,
      goals: bp.goals.length,
      tasks: bp.suggested_tasks.length,
      memories: bp.memories.length,
      linksOut: linksOut.length,
      addedToOverviews: overviews.length,
    };

    await tx.auditLog.create({
      data: {
        spaceId,
        tableName: "spaces",
        rowId: spaceId,
        action: "create",
        actorType: "user",
        actorUserId: userId,
        after: {
          name: space.name,
          template: bp.space.template ?? null,
          created,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    return { spaceId, name: space.name, created };
  });
}

// --- Dates, as calendar days (no time of day, no time zone) ------------------------------------

/** "2026-11-30" as the Date Prisma stores in a `@db.Date` column. */
function dateOnly(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

function addDays(iso: string, days: number): string {
  const date = dateOnly(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Months later, on the same day, or the month's last day when it's shorter (31 Jan + 1 → 28 Feb). */
export function addMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}
