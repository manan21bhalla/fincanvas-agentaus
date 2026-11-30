import { describe, expect, it } from "vitest";
import { httpErrorMessage, responseErrorMessage, UNREACHABLE_MESSAGE } from "../src/api-errors";

describe("httpErrorMessage", () => {
  it("says the server isn't answering for 502, 503 and 504, never 'HTTP 502'", () => {
    for (const status of [502, 503, 504]) {
      const message = httpErrorMessage(status);
      expect(message).toContain("isn't answering right now");
      expect(message).not.toMatch(/HTTP|50\d/);
    }
  });

  it("uses our API's own message when there is one", () => {
    expect(httpErrorMessage(400, "The prompt can't be empty.")).toBe("The prompt can't be empty.");
    expect(httpErrorMessage(503, "Agentaus is busy. Try again in a minute.")).toBe(
      "Agentaus is busy. Try again in a minute.",
    );
  });

  it("has a plain message for the other statuses", () => {
    expect(httpErrorMessage(401)).toMatch(/signed out/);
    expect(httpErrorMessage(404)).toMatch(/couldn't find/);
    expect(httpErrorMessage(429)).toMatch(/Wait a moment/);
    expect(httpErrorMessage(500)).toMatch(/on our side/);
    expect(httpErrorMessage(418)).toBe(
      "Something went wrong (error 418). Try again, or reload the page.",
    );
    expect(UNREACHABLE_MESSAGE).toMatch(/Couldn't reach FinCanvas/);
  });
});

describe("responseErrorMessage", () => {
  it("reads the JSON error, or falls back to the status for a body that isn't JSON", async () => {
    const json = new Response(JSON.stringify({ error: "That Space isn't yours." }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
    expect(await responseErrorMessage(json)).toBe("That Space isn't yours.");
    // What Caddy sends while the API restarts: an empty 502.
    expect(await responseErrorMessage(new Response("", { status: 502 }))).toMatch(
      /isn't answering right now/,
    );
    expect(await responseErrorMessage(new Response('{"error":42}', { status: 500 }))).toMatch(
      /on our side/,
    );
  });
});
