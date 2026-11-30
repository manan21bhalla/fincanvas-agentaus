import { addEntries } from "./add-entries";
import { createCategory, listCategories, removeCategory, renameCategory } from "./categories";
import { deleteEntry, updateEntry } from "./change-entry";
import { queryEntries } from "./query-entries";
import type { Tool } from "./tool";

/**
 * The Phase 2 tools (step 2.3). Every schema here is resent on every call, so the list stays
 * short: fewer, broader tools. Later phases add charts, documents, folders, memory and goals.
 */
export const PHASE_2_TOOLS: readonly Tool[] = [
  queryEntries,
  addEntries,
  updateEntry,
  deleteEntry,
  listCategories,
  createCategory,
  // Step 4.3b: templates are starting points, so categories can be changed by chat.
  renameCategory,
  removeCategory,
];

export {
  addEntries,
  createCategory,
  deleteEntry,
  listCategories,
  queryEntries,
  removeCategory,
  renameCategory,
  updateEntry,
};
export { MAX_NEW_ENTRIES } from "./add-entries";
export { MAX_QUERY_ROWS } from "./query-entries";
export {
  defineTool,
  executeToolCall,
  ToolInputError,
  toolDefinitions,
  toolParameters,
} from "./tool";
export type {
  PendingActionView,
  Tool,
  ToolCallResult,
  ToolContext,
  ToolOutput,
  ToolCallHooks,
} from "./tool";
export { fillLabel, fromSpace, LABEL_TEMPLATES, listOf } from "./labels";
export type { LabelSpaces, LabelTemplateName } from "./labels";
