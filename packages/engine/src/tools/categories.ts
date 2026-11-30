import { z } from "zod";
import { nameField, sameName } from "./fields";
import { writeAudit } from "./records";
import { fillLabel, LABEL_TEMPLATES } from "./labels";
import { defineTool } from "./tool";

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
