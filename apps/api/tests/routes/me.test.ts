import { randomUUID } from "node:crypto";
import { meResponseSchema, type MeResponse } from "@fincanvas/shared";
import { memoryAdapter } from "better-auth/adapters/memory";
import { hashPassword } from "better-auth/crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createAuth, createDbAuth } from "../../src/auth";
import { browser, createTestDb, startApi, stopApis, testAuthSettings } from "../helpers/api";

afterEach(stopApis);

describe("GET /api/me without a database", () => {
  it("answers 503 when login isn't set up", async () => {
    const base = await startApi();
    const res = await browser(base).request("/api/me");
    expect(res.status).toBe(503);
  });

  it("answers 401 when you're not signed in", async () => {
    const auth = createAuth(
      testAuthSettings,
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    );
    const base = await startApi({ auth });
    const res = await browser(base).request("/api/me");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Please sign in to continue." });
  });
});

// Against Postgres: skipped without DATABASE_URL (CI). Creates two throwaway users, each with
// their own Spaces, and deletes them at the end.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("GET /api/me with Postgres", () => {
  const db = createTestDb();
  const auth = createDbAuth(testAuthSettings, db);
  const run = randomUUID();
  const emails = {
    taran: `me-taran-${run}@example.invalid`,
    other: `me-other-${run}@example.invalid`,
  };
  const password = "a long test password";

  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { in: Object.values(emails) } } });
    await db.$disconnect();
  });

  async function signUp(base: string, name: string, email: string) {
    const person = browser(base);
    const res = await person.request("/api/auth/sign-up/email", {
      method: "POST",
      body: { name, email, password },
    });
    expect(res.status).toBe(200);
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    return { person, userId: user.id };
  }

  it("returns you and only your own Spaces, never deleted ones, with their links", async () => {
    const base = await startApi({ auth, db });
    const taran = await signUp(base, "Taran", emails.taran);
    const other = await signUp(base, "Someone Else", emails.other);

    const business = await db.space.create({
      data: { ownerId: taran.userId, name: "Business", template: "small-business" },
    });
    const overview = await db.space.create({
      data: { ownerId: taran.userId, name: "Overview", template: "overview" },
    });
    const old = await db.space.create({
      data: { ownerId: taran.userId, name: "Old", deletedAt: new Date() },
    });
    await db.spaceLink.createMany({
      data: [
        { fromSpaceId: overview.id, toSpaceId: business.id },
        // A link to a deleted Space is left out.
        { fromSpaceId: overview.id, toSpaceId: old.id },
      ],
    });
    await db.space.create({ data: { ownerId: other.userId, name: "Not yours" } });

    const res = await taran.person.request<MeResponse>("/api/me");
    expect(res.status).toBe(200);
    const me = meResponseSchema.parse(res.body);
    expect(me.user).toEqual({
      id: taran.userId,
      name: "Taran",
      email: emails.taran,
      timeZone: "Australia/Sydney",
      plan: "free",
    });
    expect(me.spaces.map((space) => space.name)).toEqual(["Business", "Overview"]);
    expect(me.spaces.find((space) => space.name === "Overview")?.readsSpaceIds).toEqual([
      business.id,
    ]);

    // The other person sees only their own Space.
    const theirs = meResponseSchema.parse((await other.person.request("/api/me")).body);
    expect(theirs.spaces.map((space) => space.name)).toEqual(["Not yours"]);
  });

  it("stops answering once you sign out", async () => {
    const base = await startApi({ auth, db });
    const person = browser(base);
    await person.request("/api/auth/sign-in/email", {
      method: "POST",
      body: { email: emails.taran, password },
    });
    expect((await person.request("/api/me")).status).toBe(200);
    await person.request("/api/auth/sign-out", { method: "POST", body: {} });
    expect((await person.request("/api/me")).status).toBe(401);
  });

  it("signs in a login made the way the seed makes demo logins", async () => {
    // The seed stores Maya's and Arjun's passwords with Better Auth's own hashPassword.
    // This proves Better Auth accepts such a login, without depending on the seed having run.
    const email = `me-demo-${run}@example.invalid`;
    const user = await db.user.create({ data: { email, name: "Demo", emailVerified: true } });
    await db.account.create({
      data: {
        userId: user.id,
        accountId: user.id,
        providerId: "credential",
        password: await hashPassword("demo-password-123"),
      },
    });
    try {
      const base = await startApi({ auth, db });
      const person = browser(base);
      const signIn = await person.request("/api/auth/sign-in/email", {
        method: "POST",
        body: { email, password: "demo-password-123" },
      });
      expect(signIn.status).toBe(200);
      const me = meResponseSchema.parse((await person.request("/api/me")).body);
      expect(me.user.email).toBe(email);
    } finally {
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
