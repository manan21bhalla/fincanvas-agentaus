import type { Prisma } from "@fincanvas/db";
import { z } from "zod";
import { nameField, sameName } from "./fields";
import { writeAudit, type Tx } from "./records";
import { fillLabel, LABEL_TEMPLATES } from "./labels";
import { defineTool, ToolInputError } from "./tool";

const kind = z.enum(["income", "expense"]);

export const listCategories = defineTool({
  name: "list_categories",
  description: "List this Space's categories, with how many entries each has.",
  input: z.strictObject({ kind: kind.optional().describe("Only income or only expense") }),
  risk: "safe",
  label: () => fillLabel(LABEL_TEMPLATES.list_categories),
  summary: ({ categories }) =>
    `${categories.length} ${categories.length === 1 ? "category" : "categories"}`,
  async run(ctx, q) {
    const categories = await ctx.db.category.findMany({
      where: { spaceId: ctx.spaceId, deletedAt: null, ...(q.kind ? { kind: q.kind } : {}) },
      orderBy: [{ kind: "asc" }, { name: "asc" }],
      select: {
        name: true,
        kind: true,
        _count: { select: { entries: { where: { deletedAt: null } } } },
      },
    });
    return {
      data: {
        categories: categories.map((c) => ({
          name: c.name,
          kind: c.kind,
          entries: c._count.entries,
        })),
      },
      refs: [],
    };
  },
});

const snapshot = (c: { name: string; kind: string; colour: string | null }) => ({
  name: c.name,
  kind: c.kind,
  colour: c.colour,
});

export const createCategory = defineTool({
  name: "create_category",
  description: "Add a category to this Space. Does nothing if it already exists.",
  input: z.strictObject({
    name: nameField.max(40).describe('Short and plain, e.g. "Groceries" or "Tutoring"'),
    kind,
  }),
  risk: "safe",
  label: ({ name }) => fillLabel(LABEL_TEMPLATES.create_category, { name }),
  summary: ({ category, created, note }) =>
    !created
      ? `${category.name} is already there`
      : note === "Restored."
        ? `Brought back ${category.name}`
        : `Added ${category.name}`,
  async run(ctx, { name, kind }) {
    return ctx.db.$transaction(async (tx) => {
      const sameKind = await tx.category.findMany({
        where: { spaceId: ctx.spaceId, kind },
        select: { id: true, name: true, kind: true, colour: true, deletedAt: true },
      });

      const active = sameKind.find((c) => !c.deletedAt && sameName(c.name, name));
      if (active) {
        return {
          data: { category: { name: active.name, kind }, created: false, note: "Already exists." },
          refs: [],
        };
      }

      // Adding a deleted category again brings it back, with its old entries.
      const deleted = sameKind.find((c) => c.deletedAt && sameName(c.name, name));
      if (deleted) {
        const restored = await tx.category.update({
          where: { id: deleted.id },
          data: { deletedAt: null },
        });
        await writeAudit(tx, ctx, {
          tableName: "categories",
          rowId: restored.id,
          action: "restore",
          before: null,
          after: snapshot(restored),
        });
        return {
          data: { category: { name: restored.name, kind }, created: true, note: "Restored." },
          refs: [],
        };
      }

      const created = await tx.category.create({ data: { spaceId: ctx.spaceId, name, kind } });
      await writeAudit(tx, ctx, {
        tableName: "categories",
        rowId: created.id,
        action: "create",
        before: null,
        after: snapshot(created),
      });
      return {
        data: { category: { name: created.name, kind }, created: true, note: "Created." },
        refs: [],
      };
    });
  },
});

// --- Changing categories by chat (step 4.3b) ---------------------------------------------------
// A template is a starting point: "rename Stock to Materials", "I don't need Wages".

/**
 * The active category with this name. Names are unique per kind, so when the same name exists as
 * both income and expense, the kind must be given.
 */
async function findCategory(
  db: Tx,
  spaceId: string,
  name: string,
  kind: "income" | "expense" | undefined,
) {
  const active = await db.category.findMany({
    where: { spaceId, deletedAt: null },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    select: { id: true, name: true, kind: true, colour: true },
  });
  const matches = active.filter((c) => sameName(c.name, name) && (!kind || c.kind === kind));
  if (matches.length === 0) {
    const pool = kind ? active.filter((c) => c.kind === kind) : active;
    throw new ToolInputError(
      `No ${kind ? `${kind} ` : ""}category called "${name}". Categories: ${[...new Set(pool.map((c) => c.name))].join(", ") || "none yet"}.`,
    );
  }
  if (matches.length > 1) {
    throw new ToolInputError(
      `"${name}" is both an income and an expense category: say which with kind.`,
    );
  }
  return matches[0]!;
}

export const renameCategory = defineTool({
  name: "rename_category",
  description: "Rename a category. Its entries, charts and goals keep it.",
  input: z.strictObject({
    name: nameField,
    new_name: nameField.max(40),
    kind: kind.optional().describe("Only if the name is both income and expense"),
  }),
  // Easy to undo (rename it back) and recorded in the audit log, so no approval.
  risk: "safe",
  label: ({ name, new_name }) =>
    fillLabel(LABEL_TEMPLATES.rename_category, { from: name, to: new_name }),
  summary: ({ from, to }) => `Renamed ${from} to ${to}`,
  async run(ctx, { name, new_name, kind: requestedKind }) {
    return ctx.db.$transaction(async (tx) => {
      const category = await findCategory(tx, ctx.spaceId, name, requestedKind);
      const newName = new_name.trim();

      // Another category of the same kind already has the new name (a removed one still holds
      // its name, so it can be brought back with its entries).
      const clash = await tx.category.findFirst({
        where: {
          spaceId: ctx.spaceId,
          kind: category.kind,
          id: { not: category.id },
          name: { equals: newName, mode: "insensitive" },
        },
        select: { name: true, deletedAt: true },
      });
      if (clash) {
        throw new ToolInputError(
          clash.deletedAt
            ? `A removed category is already called "${clash.name}". Add it back with create_category, or pick another name.`
            : `There's already a category called "${clash.name}". Pick another name.`,
        );
      }

      const renamed = await tx.category.update({
        where: { id: category.id },
        data: { name: newName },
      });
      await writeAudit(tx, ctx, {
        tableName: "categories",
        rowId: category.id,
        action: "update",
        before: snapshot(category),
        after: snapshot(renamed),
      });

      // Chart recipes name their categories: follow the rename so the charts keep working.
      const recipes = await tx.chartRecipe.findMany({
        where: { spaceId: ctx.spaceId, deletedAt: null },
        select: { id: true, spec: true },
      });
      let charts = 0;
      for (const recipe of recipes) {
        const spec = recipe.spec as { measure?: string; categories?: string[] };
        const measures = category.kind === "income" ? ["income"] : ["spending"];
        if (!spec.categories?.length || !measures.includes(spec.measure ?? "")) continue;
        if (!spec.categories.some((c) => sameName(c, category.name))) continue;
        const categories = spec.categories.map((c) => (sameName(c, category.name) ? newName : c));
        await tx.chartRecipe.update({
          where: { id: recipe.id },
          data: { spec: { ...spec, categories } as Prisma.InputJsonValue },
        });
        charts++;
      }

      return {
        data: {
          from: category.name,
          to: renamed.name,
          kind: category.kind,
          ...(charts ? { charts_updated: charts } : {}),
        },
        refs: [],
      };
    });
  },
});

export const removeCategory = defineTool({
  name: "remove_category",
  description: "Remove a category. Its entries keep it; creating it again brings it back.",
  input: z.strictObject({
    name: nameField,
    kind: kind.optional().describe("Only if the name is both income and expense"),
  }),
  // The user sees what it affects and says yes first (step 2.5).
  risk: "needs_approval",
  label: ({ name }) => fillLabel(LABEL_TEMPLATES.remove_category, { name }),
  summary: ({ removed }) => `Removed ${removed}`,
  async confirm(ctx, { name, kind: requestedKind }) {
    const category = await findCategory(ctx.db, ctx.spaceId, name, requestedKind);
    const entries = await ctx.db.entry.count({
      where: { categoryId: category.id, deletedAt: null },
    });
    const keep =
      entries === 0
        ? "It has no entries"
        : `${entries} ${entries === 1 ? "entry keeps" : "entries keep"} it`;
    return `Remove the ${category.name} category? ${keep}; it won't be offered for new ones.`;
  },
  async run(ctx, { name, kind: requestedKind }) {
    return ctx.db.$transaction(async (tx) => {
      const category = await findCategory(tx, ctx.spaceId, name, requestedKind);
      // Soft delete: past entries keep their category, and adding it again brings it back.
      await tx.category.update({ where: { id: category.id }, data: { deletedAt: new Date() } });
      await writeAudit(tx, ctx, {
        tableName: "categories",
        rowId: category.id,
        action: "delete",
        before: snapshot(category),
        after: null,
      });
      return {
        data: {
          removed: category.name,
          kind: category.kind,
          note: "Its entries keep it. To bring it back, add it again with create_category.",
        },
        refs: [],
      };
    });
  },
});
