import { randomUUID } from "node:crypto";
import {
  blueprintProblemsSchema,
  createSpaceResponseSchema,
  draftSpaceResponseSchema,
  meResponseSchema,
  spaceLinksResponseSchema,
  templatesResponseSchema,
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

describe("GET /api/templates", () => {
  it("lists the 10 templates without needing a login", async () => {
    const base = await startApi();
    const res = await browser(base).request("/api/templates");
    expect(res.status).toBe(200);
    const { templates } = templatesResponseSchema.parse(res.body);
    expect(templates).toHaveLength(10);
    expect(templates.find((t) => t.slug === "personal-budget")).toEqual({
      slug: "personal-budget",
      title: "Personal Budget",
      description: "Everyday money: pay in, rent, bills, groceries and the rest out.",
      defaultName: "Personal",
      target: { question: "Monthly spending budget (optional)", example: "2500" },
      asksGst: false,
    });
  });
});

describe.skipIf(!url)("POST /api/spaces from a template", () => {
  const db = createTestDb();
  const auth = createDbAuth(testAuthSettings, db);
  const email = `templates-${randomUUID()}@example.invalid`;

  afterAll(async () => {
    await db.space.deleteMany({ where: { owner: { email } } });
    await db.user.deleteMany({ where: { email } });
    await db.$disconnect();
  });

  it("creates each template as it is, with the user's answers", async () => {
    const base = await startApi({ auth, db });
    const person = browser(base);
    await person.request("/api/auth/sign-up/email", {
      method: "POST",
      body: { name: "Sam", email, password: "a long test password" },
    });

    const shop = await person.request("/api/spaces", {
      method: "POST",
      body: {
        template: "small-business",
        name: "Sam's Café",
        target: "12000",
        gst_registered: true,
      },
    });
    expect(shop.status).toBe(201);
    const created = createSpaceResponseSchema.parse(shop.body);
    const space = await db.space.findUniqueOrThrow({
      where: { id: created.space.id },
      include: { goals: true, categories: true },
    });
    expect(space).toMatchObject({
      name: "Sam's Café",
      template: "small-business",
      gstRegistered: true,
    });
    expect(space.goals).toMatchObject([{ name: "Monthly sales", targetCents: 1_200_000 }]);

    // The Overview made next reads the café.
    const overview = await person.request("/api/spaces", {
      method: "POST",
      body: { template: "overview", name: "Everything" },
    });
    expect(createSpaceResponseSchema.parse(overview.body).created.linksOut).toBe(1);

    const unknown = await person.request("/api/spaces", {
      method: "POST",
      body: { template: "spaceship", name: "Nope" },
    });
    expect(unknown.status).toBe(400);

    const badAmount = await person.request("/api/spaces", {
      method: "POST",
      body: { template: "savings-goal", name: "Laptop", target: "heaps" },
    });
    expect(badAmount.status).toBe(400);
    expect(blueprintProblemsSchema.parse(badAmount.body).problems).toEqual([
      'goals.0.target: "heaps" isn\'t a dollar amount like "1500.00"',
    ]);
  });
});

describe.skipIf(!url)("POST /api/spaces/draft (4.5)", () => {
  const db = createTestDb();
  const auth = createDbAuth(testAuthSettings, db);
  const email = `draft-${randomUUID()}@example.invalid`;
  /** A stand-in Agentaus whose extract always proposes the same draft. */
  const agentaus = {
    extract: async () => ({
      data: {
        template: "small-business",
        name: "Dog walking",
        income_categories: ["Dog walking"],
        expense_categories: ["Supplies", "Fuel"],
        gst_registered: false,
      },
      usage: { inputTokens: 900, cachedInputTokens: 0, outputTokens: 100, costMicroAud: 9_000 },
    }),
  };

  afterAll(async () => {
    await db.space.deleteMany({ where: { owner: { email } } });
    await db.user.deleteMany({ where: { email } });
    await db.$disconnect();
  });

  async function signedIn(services: Parameters<typeof startApi>[0]) {
    const base = await startApi(services);
    const person = browser(base);
    const res = await person.request("/api/auth/sign-up/email", {
      method: "POST",
      body: { name: "Dee", email, password: "a long test password" },
    });
    if (res.status !== 200) {
      await person.request("/api/auth/sign-in/email", {
        method: "POST",
        body: { email, password: "a long test password" },
      });
    }
    return person;
  }

  it("proposes a blueprint and creates nothing; then it can be created as is", async () => {
    const person = await signedIn({ auth, db, agentaus: agentaus as never });
    const sentence = "I walk dogs on weekends";
    const res = await person.request("/api/spaces/draft", { method: "POST", body: { sentence } });
    expect(res.status).toBe(200);
    const draft = draftSpaceResponseSchema.parse(res.body);
    expect(draft).toMatchObject({
      template: "small-business",
      fallback: false,
      costMicroAud: 9_000,
    });
    expect(await db.space.count({ where: { owner: { email } } })).toBe(0);

    const created = await person.request("/api/spaces", {
      method: "POST",
      body: { blueprint: draft.blueprint },
    });
    expect(created.status).toBe(201);
    const space = await db.space.findFirstOrThrow({
      where: { owner: { email } },
      include: { memories: true, categories: { orderBy: { name: "asc" } } },
    });
    expect(space).toMatchObject({ name: "Dog walking", description: sentence });
    expect(space.memories.map((m) => m.fact)).toEqual([sentence]);
    expect(space.categories.map((c) => c.name)).toEqual(["Dog walking", "Fuel", "Supplies"]);
  });

  it("needs a sentence, and Agentaus", async () => {
    const person = await signedIn({ auth, db, agentaus: agentaus as never });
    const empty = await person.request("/api/spaces/draft", {
      method: "POST",
      body: { sentence: "  " },
    });
    expect(empty.status).toBe(400);
    expect(empty.body).toEqual({ error: "Describe the Space in a sentence" });

    const noKey = await signedIn({ auth, db });
    const res = await noKey.request("/api/spaces/draft", {
      method: "POST",
      body: { sentence: "Hi" },
    });
    expect(res.status).toBe(503);
  });
});

describe.skipIf(!url)("GET and PUT /api/spaces/:spaceId/links (4.7b)", () => {
  const db = createTestDb();
  const auth = createDbAuth(testAuthSettings, db);
  const run = randomUUID();
  const emails = [`links-a-${run}@example.invalid`, `links-b-${run}@example.invalid`];

  afterAll(async () => {
    await db.space.deleteMany({ where: { owner: { email: { in: emails } } } });
    await db.user.deleteMany({ where: { email: { in: emails } } });
    await db.$disconnect();
  });

  it("lets the owner see and choose what a Space reads, and no one else", async () => {
    const base = await startApi({ auth, db });
    const people = [browser(base), browser(base)];
    for (const [i, person] of people.entries()) {
      await person.request("/api/auth/sign-up/email", {
        method: "POST",
        body: { name: `P${i}`, email: emails[i], password: "a long test password" },
      });
    }
    const [owner, other] = people as [ReturnType<typeof browser>, ReturnType<typeof browser>];
    const create = async (name: string) =>
      createSpaceResponseSchema.parse(
        (
          await owner.request("/api/spaces", {
            method: "POST",
            body: { blueprint: { space: { name } } },
          })
        ).body,
      ).space.id;
    const work = await create("Work");
    const home = await create("Home");

    const listed = await owner.request(`/api/spaces/${home}/links`);
    expect(listed.status).toBe(200);
    expect(spaceLinksResponseSchema.parse(listed.body).choices).toEqual([
      { id: work, name: "Work", linked: false },
    ]);

    const saved = await owner.request(`/api/spaces/${home}/links`, {
      method: "PUT",
      body: { readsSpaceIds: [work] },
    });
    expect(saved.status).toBe(200);
    expect(spaceLinksResponseSchema.parse(saved.body).choices[0]?.linked).toBe(true);
    // /api/me shows it too.
    const me = meResponseSchema.parse((await owner.request("/api/me")).body);
    expect(me.spaces.find((s) => s.id === home)?.readsSpaceIds).toEqual([work]);

    // Linking to someone else's Space is refused.
    const theirs = createSpaceResponseSchema.parse(
      (
        await other.request("/api/spaces", {
          method: "POST",
          body: { blueprint: { space: { name: "Theirs" } } },
        })
      ).body,
    ).space.id;
    const bad = await owner.request(`/api/spaces/${home}/links`, {
      method: "PUT",
      body: { readsSpaceIds: [theirs] },
    });
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: "You can only link to your own other Spaces." });

    // Someone else can't see or change the owner's Space.
    expect((await other.request(`/api/spaces/${home}/links`)).status).toBe(404);
    expect(
      (
        await other.request(`/api/spaces/${home}/links`, {
          method: "PUT",
          body: { readsSpaceIds: [] },
        })
      ).status,
    ).toBe(404);
  });
});
