import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createDb, type Db } from "@fincanvas/db";
import { createApp, type AppServices } from "../../src/app";
import type { AuthSettings } from "../../src/auth";
import { loadEnv } from "../../src/env";

/** The address the browser uses (Caddy's). Sign-in requests must come from it. */
export const ORIGIN = "http://localhost:8080";

/** Login settings for tests: a fixed secret and our usual address. */
export const testAuthSettings: AuthSettings = {
  secret: "test-secret-".padEnd(40, "x"),
  baseURL: ORIGIN,
  production: false,
};

/**
 * The database for tests that need Postgres (skipped when DATABASE_URL isn't set, as in CI).
 * Vitest still runs a skipped describe's body, and creating a client doesn't connect, so a
 * placeholder address is safe there.
 */
export function createTestDb(): Db {
  return createDb(process.env.DATABASE_URL ?? "postgresql://skipped@127.0.0.1:1/skipped");
}

const servers: Server[] = [];

/** Start the API on a random port. Call stopApis() in afterEach to close what was started. */
export async function startApi(services: AppServices = {}): Promise<string> {
  const server = createApp(loadEnv({ NODE_ENV: "test" }), services).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}

export async function stopApis(): Promise<void> {
  const closing = servers
    .splice(0)
    .map((server) => new Promise<void>((resolve) => server.close(() => resolve())));
  await Promise.all(closing);
}

export interface TestResponse<T = Record<string, unknown>> {
  status: number;
  body: T | null;
}

/** A tiny browser: remembers cookies between requests and sends our Origin, like a real one. */
export function browser(base: string) {
  const cookies = new Map<string, string>();
  return {
    cookies,
    async request<T = Record<string, unknown>>(
      path: string,
      init: { method?: string; body?: unknown } = {},
    ): Promise<TestResponse<T>> {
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
      return { status: res.status, body: text ? (JSON.parse(text) as T) : null };
    },
  };
}
