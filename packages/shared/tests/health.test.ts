import { describe, expect, it } from "vitest";
import { healthResponseSchema } from "../src/health";

describe("healthResponseSchema", () => {
  it("accepts a valid health response", () => {
    const value = { status: "ok", service: "api", time: new Date().toISOString() };
    expect(healthResponseSchema.parse(value)).toEqual(value);
  });

  it("rejects a response with a bad time", () => {
    expect(() =>
      healthResponseSchema.parse({ status: "ok", service: "api", time: "yesterday" }),
    ).toThrow();
  });
});
