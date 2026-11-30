/**
 * The live feed's step labels (Phase 3, step 3.3): one template per tool, filled in by our code
 * from the checked input. The AI never writes what the feed says, so labels stay short,
 * consistent and honest: "Pulling spending on Groceries for November 2026".
 *
 * {placeholders} are filled by `fillLabel`. Every template in use must have every placeholder
 * filled; a test checks each tool against its template.
 */
export const LABEL_TEMPLATES = {
  query_entries: "Pulling {what}{filter}{space} for {period}{comparison}{grouping}",
  add_entries: "Saving {entries}",
  update_entry: "Updating an entry",
  delete_entry: "Deleting an entry",
  list_categories: "Checking your categories",
  create_category: "Adding the {name} category",
  rename_category: "Renaming {from} to {to}",
  remove_category: "Removing the {name} category",
} as const;

export type LabelTemplateName = keyof typeof LABEL_TEMPLATES;

/** Fill a template's {placeholders}. Throws if one is missing: a bug, caught by the tests. */
export function fillLabel(template: string, values: Record<string, string> = {}): string {
  const label = template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`Label "${template}" needs a value for {${key}}`);
    return value;
  });
  return label.replace(/\s+/g, " ").trim();
}

/** What the label needs to name a Space: the run's Space, and the names of those it may read. */
export interface LabelSpaces {
  /** The run's own Space. */
  spaceId: string;
  /** Names of the run's Space and its linked Spaces, by id. */
  spaceNames?: Record<string, string>;
  /** The run's Space is an Overview, so reads cover its linked Spaces by default (4.7). */
  readsLinkedByDefault?: boolean;
}

/**
 * " from Photography" when a step reads a linked Space; nothing for the run's own Space. The guide
 * (Phase 3): "Show the Space a step read from… The idea promises this for linked Spaces."
 */
export function fromSpace(spaces: LabelSpaces, readSpaceId: string): string {
  if (readSpaceId === spaces.spaceId) return "";
  const name = spaces.spaceNames?.[readSpaceId];
  return name ? ` from ${name}` : " from a linked Space";
}

/**
 * " from Maya's Kitchen and Personal" for a read across Spaces (step 4.7), by name; nothing when
 * it reads only the run's own Space. An Overview's own name is left out: it's the Spaces it
 * combines that matter.
 */
export function fromSpaces(spaces: LabelSpaces, readSpaceIds: readonly string[]): string {
  if (readSpaceIds.length === 1) return fromSpace(spaces, readSpaceIds[0]!);
  const shown = readSpaceIds.filter(
    (id) => !(spaces.readsLinkedByDefault && id === spaces.spaceId),
  );
  const names = shown.map((id) => spaces.spaceNames?.[id] ?? "a linked Space");
  return names.length ? ` from ${listOf(names)}` : "";
}

/** "Groceries", "Groceries and Eating out", "Groceries, Fuel and Eating out". */
export function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
