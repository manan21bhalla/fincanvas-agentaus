import { expect } from "vitest";

/** Expect a database error that mentions `name` (a constraint, or a trigger's message). */
export async function expectDbError(promise: Promise<unknown>, name: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const err = error as { message?: unknown; meta?: unknown };
    const text = `${String(err.message)} ${JSON.stringify(err.meta ?? {})}`;
    expect(text, "the database error should name the rule that stopped it").toContain(name);
    return;
  }
  expect.fail(`expected the database to refuse this (${name}), but it was accepted`);
}
