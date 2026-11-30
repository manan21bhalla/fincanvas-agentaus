import { randomUUID } from "node:crypto";
import {
  blueprintProblemsSchema,
  createSpaceResponseSchema,
  meResponseSchema,
} from "@fincanvas/shared";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createAuth, createDbAuth } from "../../src/auth";
import { browser, createTestDb, startApi, stopApis, testAuthSettings } from "../helpers/api";

afterEach(stopApis);

describe("POST /api/spaces without a database", () => {
  it("answers 401 when you're not signed in", async () => {
    const auth = createAuth(
      testAuthSettings,
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    );
    const base = await startApi({ auth });
    const res = await browser(base).request("/api/spaces", {
      method: "POST",
      body: { blueprint: { space: { name: "Sneaky" } } },
    });
    expect(res.status).toBe(401);
  });
});

// Against Postgres: skipped without DATABASE_URL (CI).
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("POST /api/spaces with Postgres", () => {
  const db = createTestDb();
  const auth = createDbAuth(testAuthSettings, db);
  const run = randomUUID();
  const email = `spaces-${run}@example.invalid`;

  afterAll(async () => {
    await db.space.deleteMany({ where: { owner: { email } } });
    await db.user.deleteMany({ where: { email } });
    await db.$disconnect();
  });

  it("creates a Space for you, then refuses bad blueprints and taken names", async () => {
    const base = await startApi({ auth, db });
    const person = browser(base);
    const signUp = await person.request("/api/auth/sign-up/email", {
      method: "POST",
      body: { name: "Ari", email, password: "a long test password" },
    });
    expect(signUp.status).toBe(200);

    const created = await person.request("/api/spaces", {
      method: "POST",
      body: {
        blueprint: {
          space: { name: "Tutoring" },
          categories: { income: ["Lessons"], expense: ["Books"] },
          goals: [{ type: "sales_target", name: "Monthly", target: "800", period: "month" }],
        },
      },
    });
    expect(created.status).toBe(201);
    const body = createSpaceResponseSchema.parse(created.body);
    expect(body.space.name).toBe("Tutoring");
    expect(body.created).toMatchObject({ categories: 2, goals: 1 });

    // It's one of your Spaces now.
    const me = meResponseSchema.parse((await person.request("/api/me")).body);
    expect(me.spaces.map((s) => s.id)).toContain(body.space.id);

    // Every problem comes back, with where it is.
    const bad = await person.request("/api/spaces", {
      method: "POST",
      body: {
        blueprint: {
          space: { name: "Broken" },
          goals: [{ type: "budget", name: "Food", target: "-5", categories: ["Food"] }],
        },
      },
    });
    expect(bad.status).toBe(400);
    expect(blueprintProblemsSchema.parse(bad.body).problems).toEqual([
      "goals.0.target: The amount must be more than $0",
    ]);

    const taken = await person.request("/api/spaces", {
      method: "POST",
      body: { blueprint: { space: { name: "TUTORING" } } },
    });
    expect(taken.status).toBe(409);
    expect(taken.body).toEqual({ error: 'You already have a Space called "TUTORING"' });

    const wrongShape = await person.request("/api/spaces", {
      method: "POST",
      body: { space: { name: "No wrapper" } },
    });
    expect(wrongShape.status).toBe(400);
  });
});
