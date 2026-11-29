import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { createDb } from "@fincanvas/db";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createAuth, createDbAuth, type Auth, type AuthSettings } from "../src/auth";
import { loadEnv } from "../src/env";

// The address the browser uses (Caddy's). Sign-in requests must come from it.
const ORIGIN = "http://localhost:8080";
const settings: AuthSettings = {
  secret: "test-secret-".padEnd(40, "x"),
  baseURL: ORIGIN,
  production: false,
};

let api: Server | undefined;
afterEach(() => new Promise<void>((resolve) => (api ? api.close(() => resolve()) : resolve())));

async function startApi(auth?: Auth): Promise<string> {
  api = createApp(loadEnv({ NODE_ENV: "test" }), { auth }).listen(0);
  await new Promise<void>((resolve) => api!.once("listening", resolve));
  return `http://localhost:${(api.address() as AddressInfo).port}`;
}

/** A tiny browser: remembers cookies between requests and sends our Origin, like a real one. */
function browser(base: string) {
  const cookies = new Map<string, string>();
  return {
    cookies,
    async request(path: string, init: { method?: string; body?: unknown } = {}) {
      const res = await fetch(`${base}${path}`, {
        method: init.method ?? "GET",
        headers: {
          origin: ORIGIN,
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          ...(cookies.size
            ? { cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") }
            : {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
      for (const header of res.headers.getSetCookie()) {
        const [pair = ""] = header.split(";");
        const [name = "", value = ""] = pair.split("=");
        if (value) cookies.set(name.trim(), value);
        else cookies.delete(name.trim());
      }
      const text = await res.text();
      return {
        status: res.status,
        body: text ? (JSON.parse(text) as Record<string, unknown>) : null,
      };
    },
  };
}

type SessionBody = { user?: { id: string; email: string; name: string } } | null;

describe("login when it isn't set up", () => {
  it("answers /api/auth with a clear 503, not a 404", async () => {
    const base = await startApi();
    const res = await fetch(`${base}/api/auth/get-session`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: expect.stringMatching(/BETTER_AUTH_SECRET/) });
  });
});

describe("login flow (in-memory database)", () => {
  // Better Auth's in-memory adapter: the whole HTTP flow, with no Postgres, so this runs in CI.
  const auth = () =>
    createAuth(settings, memoryAdapter({ user: [], session: [], account: [], verification: [] }));

  it("signs up, stays signed in, signs out, and signs back in", async () => {
    const base = await startApi(auth());
    const maya = browser(base);
    const details = { name: "Maya", email: "maya@example.com", password: "correct horse battery" };

    const signUp = await maya.request("/api/auth/sign-up/email", { method: "POST", body: details });
    expect(signUp.status).toBe(200);
    expect([...maya.cookies.keys()].some((name) => name.startsWith("fincanvas."))).toBe(true);

    const session = await maya.request("/api/auth/get-session");
    expect((session.body as SessionBody)?.user?.email).toBe("maya@example.com");

    expect((await maya.request("/api/auth/sign-out", { method: "POST", body: {} })).status).toBe(
      200,
    );
    expect((await maya.request("/api/auth/get-session")).body).toBeNull();

    const signIn = await maya.request("/api/auth/sign-in/email", {
      method: "POST",
      body: { email: details.email, password: details.password },
    });
    expect(signIn.status).toBe(200);
    expect(((await maya.request("/api/auth/get-session")).body as SessionBody)?.user?.name).toBe(
      "Maya",
    );
  });

  it("refuses a wrong password, a short password and a duplicate email", async () => {
    const base = await startApi(auth());
    const first = browser(base);
    await first.request("/api/auth/sign-up/email", {
      method: "POST",
      body: { name: "Arjun", email: "arjun@example.com", password: "a long enough password" },
    });

    const stranger = browser(base);
    const wrong = await stranger.request("/api/auth/sign-in/email", {
      method: "POST",
      body: { email: "arjun@example.com", password: "not the password" },
    });
    expect(wrong.status).toBe(401);
    expect(stranger.cookies.size).toBe(0);

    const short = await stranger.request("/api/auth/sign-up/email", {
      method: "POST",
      body: { name: "Short", email: "short@example.com", password: "123456789" },
    });
    expect(short.status).toBe(400);

    const duplicate = await stranger.request("/api/auth/sign-up/email", {
      method: "POST",
      body: { name: "Again", email: "arjun@example.com", password: "a long enough password" },
    });
    expect(duplicate.status).toBeGreaterThanOrEqual(400);
  });

  it("refuses sign-in requests from another website", async () => {
    const base = await startApi(auth());
    const res = await fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ email: "maya@example.com", password: "whatever password" }),
    });
    expect(res.status).toBe(403);
  });
});

// The real thing: users, accounts and sessions in Postgres through Prisma. Skipped without
// DATABASE_URL (CI). Creates one throwaway user and deletes it at the end.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("login flow (Postgres)", () => {
  // Vitest still runs a skipped describe's body; creating a client doesn't connect, so a
  // placeholder address is safe when DATABASE_URL isn't set.
  const db = createDb(url ?? "postgresql://skipped@127.0.0.1:1/skipped");
  const email = `login-test-${randomUUID()}@example.invalid`;
  const password = "a very long test password";
  // One auth instance for both tests; each test starts its own server, because the afterEach
  // at the top of this file closes the server after every test.
  const auth = createDbAuth(settings, db);

  afterAll(async () => {
    await db.user.deleteMany({ where: { email } });
    await db.$disconnect();
  });

  it("stores the user, a hashed password and a session in our own tables", async () => {
    const base = await startApi(auth);
    const person = browser(base);
    const signUp = await person.request("/api/auth/sign-up/email", {
      method: "POST",
      body: { name: "Login Test", email, password },
    });
    expect(signUp.status).toBe(200);

    const user = await db.user.findUniqueOrThrow({
      where: { email },
      include: { accounts: true, sessions: true },
    });
    // Our users table, with our defaults and a UUIDv7 id from Prisma.
    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(user.timeZone).toBe("Australia/Sydney");
    expect(user.plan).toBe("free");
    // One email-and-password account, storing a hash, never the password.
    expect(user.accounts).toHaveLength(1);
    expect(user.accounts[0]?.providerId).toBe("credential");
    expect(user.accounts[0]?.password).toBeTruthy();
    expect(user.accounts[0]?.password).not.toContain(password);
    // Signed in straight away.
    expect(user.sessions).toHaveLength(1);

    await person.request("/api/auth/sign-out", { method: "POST", body: {} });
    expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
  });

  it("signs an existing user in, and keeps out a wrong password", async () => {
    const base = await startApi(auth);
    const person = browser(base);
    const ok = await person.request("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password },
    });
    expect(ok.status).toBe(200);
    const session = await person.request("/api/auth/get-session");
    expect((session.body as SessionBody)?.user?.email).toBe(email);

    const wrong = await browser(base).request("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: "definitely wrong" },
    });
    expect(wrong.status).toBe(401);
  });
});
