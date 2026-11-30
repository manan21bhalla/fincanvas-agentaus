/**
 * Customising a template before it becomes a Space (step 4.4). Pure functions, so the picker
 * page only shows what these return, and the rules are tested without a browser.
 *
 * The picker lists everything a template would create (`blueprintChecklist`); the user unticks
 * what they don't want and adds their own categories; `customiseBlueprint` makes the blueprint
 * that's sent. Unticking a category also tidies up what depended on it: a chart filtered on it
 * loses that filter (or goes, if it has none left), and so does a goal. Each automatic change is
 * returned as a note, so the page can say what happened.
 *
 * Item ids are built from names, not positions, so unticked items stay unticked when the
 * template is rebuilt (for example after the user types a goal amount and a goal card appears).
 */
import type { SpaceBlueprintInput } from "./blueprint";
import { formatAud, parseAudToCents } from "./money";

export type ChecklistGroup =
  "income" | "expense" | "cards" | "goals" | "folders" | "tasks" | "automations";

export interface ChecklistItem {
  id: string;
  group: ChecklistGroup;
  label: string;
  /** A few words on what it is: "Chart", "$2,500 a month", "Suggested: you switch it on". */
  detail?: string;
}

export interface Customisation {
  /** Ids of unticked items. */
  removed: readonly string[];
  /** Categories the user added. Blank and duplicate names are ignored. */
  addIncome?: readonly string[];
  addExpense?: readonly string[];
}

export interface Customised {
  blueprint: SpaceBlueprintInput;
  /** What was removed automatically because something it needed was unticked. */
  notes: string[];
}

/** The headings the picker shows above each group, in order. */
export const CHECKLIST_GROUPS: readonly { group: ChecklistGroup; title: string }[] = [
  { group: "income", title: "Income categories" },
  { group: "expense", title: "Spending categories" },
  { group: "cards", title: "Cards on the board" },
  { group: "goals", title: "Goals" },
  { group: "folders", title: "Folders" },
  { group: "tasks", title: "Things to do" },
  { group: "automations", title: "Suggested automations" },
];

type Board = NonNullable<SpaceBlueprintInput["boards"]>[number];
type Card = NonNullable<Board["cards"]>[number];
type Goal = NonNullable<SpaceBlueprintInput["goals"]>[number];

const key = (name: string) => name.trim().toLowerCase();
const same = (a: string, b: string) => key(a) === key(b);

/** A card's title as the user reads it. */
function cardLabel(card: Card): string {
  switch (card.type) {
    case "chart":
    case "number":
      return card.recipe.title;
    case "note":
      return card.text.length > 60 ? `${card.text.slice(0, 59)}…` : card.text;
    case "task_list":
      return card.title;
    case "goal":
      return `Progress: ${card.goal}`;
  }
}

const cardKinds: Record<Card["type"], string> = {
  chart: "Chart",
  number: "Number",
  note: "Note",
  task_list: "Task list",
  goal: "Goal progress",
};

/** A card's id: its board and title, so it survives rebuilds. */
const cardId = (board: Board, card: Card) => `card:${key(board.name)}:${key(cardLabel(card))}`;

/** "Earn $12,000.00 a month"; the amount as typed if it isn't one yet (the checks will say). */
function goalDetail(goal: Goal): string {
  const cents = parseAudToCents(goal.target);
  const amount = cents === null ? goal.target : formatAud(cents);
  return goal.type === "savings"
    ? `Save ${amount}`
    : `${goal.type === "budget" ? "Spend at most" : "Earn"} ${amount} a ${goal.period ?? "period"}`;
}

/** Everything a template would create, as a checklist. */
export function blueprintChecklist(bp: SpaceBlueprintInput): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  for (const name of bp.categories?.income ?? []) {
    items.push({ id: `income:${key(name)}`, group: "income", label: name });
  }
  for (const name of bp.categories?.expense ?? []) {
    items.push({ id: `expense:${key(name)}`, group: "expense", label: name });
  }
  for (const board of bp.boards ?? []) {
    for (const card of board.cards ?? []) {
      items.push({
        id: cardId(board, card),
        group: "cards",
        label: cardLabel(card),
        detail: cardKinds[card.type],
      });
    }
  }
  for (const goal of bp.goals ?? []) {
    items.push({
      id: `goal:${key(goal.name)}`,
      group: "goals",
      label: goal.name,
      detail: goalDetail(goal),
    });
  }
  for (const folder of bp.folders ?? []) {
    const children = (folder.children ?? []).map((c) => c.name);
    items.push({
      id: `folder:${key(folder.name)}`,
      group: "folders",
      label: folder.name,
      ...(children.length ? { detail: `With ${children.join(", ")}` } : {}),
    });
  }
  for (const task of bp.suggested_tasks ?? []) {
    items.push({ id: `task:${key(task.title)}`, group: "tasks", label: task.title });
  }
  for (const automation of bp.suggested_automations ?? []) {
    items.push({
      id: `automation:${key(automation.name)}`,
      group: "automations",
      label: automation.name,
      detail: "Suggested: you switch it on later",
    });
  }
  return items;
}

/** The blueprint with the user's choices applied, and notes on what went with them. */
export function customiseBlueprint(bp: SpaceBlueprintInput, choices: Customisation): Customised {
  const removed = new Set(choices.removed);
  const notes: string[] = [];

  // Categories: the ticked ones, then the user's own (blank and duplicate names skipped).
  const keepNames = (kind: "income" | "expense", added: readonly string[] = []) => {
    const kept = (bp.categories?.[kind] ?? []).filter((n) => !removed.has(`${kind}:${key(n)}`));
    for (const raw of added) {
      const name = raw.trim();
      if (name && !kept.some((k) => same(k, name))) kept.push(name);
    }
    return kept;
  };
  const income = keepNames("income", choices.addIncome);
  const expense = keepNames("expense", choices.addExpense);
  const has = (pool: string[], name: string) => pool.some((n) => same(n, name));

  // Goals: ticked ones, with filters on removed categories dropped; a goal left with none goes.
  const goals: Goal[] = [];
  for (const goal of bp.goals ?? []) {
    if (removed.has(`goal:${key(goal.name)}`)) continue;
    if (goal.categories?.length) {
      const pool = goal.type === "sales_target" ? income : expense;
      const left = goal.categories.filter((c) => has(pool, c));
      if (!left.length) {
        notes.push(`The goal "${goal.name}" was left out: it only covered categories you removed.`);
        continue;
      }
      goals.push({ ...goal, categories: left });
    } else {
      goals.push({ ...goal });
    }
  }
  const goalKept = (name: string) => goals.some((g) => same(g.name, name));

  // Cards: ticked ones; a chart loses filters on removed categories, and goes if none are left;
  // a goal card goes with its goal.
  const boards: Board[] = [];
  for (const board of bp.boards ?? []) {
    const cards: Card[] = [];
    for (const card of board.cards ?? []) {
      if (removed.has(cardId(board, card))) continue;
      if (card.type === "goal") {
        if (goalKept(card.goal)) cards.push({ ...card });
        continue;
      }
      if ((card.type === "chart" || card.type === "number") && card.recipe.categories?.length) {
        const pool = card.recipe.measure === "income" ? income : expense;
        const left = card.recipe.categories.filter((c) => has(pool, c));
        if (!left.length) {
          notes.push(
            `The card "${card.recipe.title}" was left out: it only showed categories you removed.`,
          );
          continue;
        }
        cards.push({ ...card, recipe: { ...card.recipe, categories: left } });
        continue;
      }
      cards.push({ ...card });
    }
    boards.push({ ...board, cards });
  }

  const blueprint: SpaceBlueprintInput = {
    ...bp,
    categories: { income, expense },
    boards,
    goals,
    folders: (bp.folders ?? []).filter((f) => !removed.has(`folder:${key(f.name)}`)),
    suggested_tasks: (bp.suggested_tasks ?? []).filter((t) => !removed.has(`task:${key(t.title)}`)),
    suggested_automations: (bp.suggested_automations ?? []).filter(
      (a) => !removed.has(`automation:${key(a.name)}`),
    ),
  };
  return { blueprint, notes };
}
