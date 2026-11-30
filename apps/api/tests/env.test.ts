import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { EXAMPLE_AUTH_SECRET, loadEnv } from "../src/env";

const LOGIN = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/fincanvas",
  BETTER_AUTH_SECRET: "a".repeat(32),
};

describe("loadEnv", () => {
  it("fills in safe defaults for development", () => {
    const env = loadEnv({});
    expect(env.NODE_ENV).toBe("development");
    expect(env.PORT).toBe(4000);
    expect(env.AGENTAUS_BASE_URL).toBe("https://agentaus.com.au");
    expect(env.ENABLE_DEV_ROUTES).toBe(true);
    expect(env.AGENTAUS_API_KEY).toBeUndefined();
    expect(env.BETTER_AUTH_URL).toBe("http://localhost:8080");
    expect(env.BETTER_AUTH_SECRET).toBeUndefined();
  });

  it("turns dev routes off in production unless asked", () => {
    expect(loadEnv({ NODE_ENV: "production", ...LOGIN }).ENABLE_DEV_ROUTES).toBe(false);
    expect(
      loadEnv({ NODE_ENV: "production", ENABLE_DEV_ROUTES: "true", ...LOGIN }).ENABLE_DEV_ROUTES,
    ).toBe(true);
  });

  it("refuses to start in production without login set up", () => {
    expect(() => loadEnv({ NODE_ENV: "production" })).toThrow(/BETTER_AUTH_SECRET/);
    expect(() => loadEnv({ NODE_ENV: "production", DATABASE_URL: LOGIN.DATABASE_URL })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
  });

  it("refuses a short login secret", () => {
    expect(() => loadEnv({ BETTER_AUTH_SECRET: "too-short" })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it("treats an empty key as missing and trims a trailing slash from the base URL", () => {
    const env = loadEnv({ AGENTAUS_API_KEY: "", AGENTAUS_BASE_URL: "https://example.com/" });
    expect(env.AGENTAUS_API_KEY).toBeUndefined();
    expect(env.AGENTAUS_BASE_URL).toBe("https://example.com");
  });

  it("rejects bad values with a clear message", () => {
    expect(() => loadEnv({ PORT: "abc" })).toThrow(/PORT/);
    expect(() => loadEnv({ ENABLE_DEV_ROUTES: "yes" })).toThrow(/ENABLE_DEV_ROUTES/);
    expect(() => loadEnv({ AGENTAUS_BASE_URL: "not a url" })).toThrow(/AGENTAUS_BASE_URL/);
  });

  it("takes the example secret for local use, but refuses it in production", () => {
    const example = { DATABASE_URL: LOGIN.DATABASE_URL, BETTER_AUTH_SECRET: EXAMPLE_AUTH_SECRET };
    expect(loadEnv(example).BETTER_AUTH_SECRET).toBe(EXAMPLE_AUTH_SECRET);
    expect(() => loadEnv({ NODE_ENV: "production", ...example })).toThrow(/example/);
  });

  it("has the same example secret as .env.example, so a fresh clone can sign in", () => {
    const file = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    expect(file).toContain(`BETTER_AUTH_SECRET=${EXAMPLE_AUTH_SECRET}`);
  });
});
