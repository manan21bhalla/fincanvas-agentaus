import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env";

describe("loadEnv", () => {
  it("fills in safe defaults for development", () => {
    const env = loadEnv({});
    expect(env.NODE_ENV).toBe("development");
    expect(env.PORT).toBe(4000);
    expect(env.AGENTAUS_BASE_URL).toBe("https://agentaus.com.au");
    expect(env.ENABLE_DEV_ROUTES).toBe(true);
    expect(env.AGENTAUS_API_KEY).toBeUndefined();
  });

  it("turns dev routes off in production unless asked", () => {
    expect(loadEnv({ NODE_ENV: "production" }).ENABLE_DEV_ROUTES).toBe(false);
    expect(loadEnv({ NODE_ENV: "production", ENABLE_DEV_ROUTES: "true" }).ENABLE_DEV_ROUTES).toBe(
      true,
    );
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
});
