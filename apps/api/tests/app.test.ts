import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { healthResponseSchema, readSseEvents, type SseEvent } from "@fincanvas/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { loadEnv } from "../src/env";

// A fake Agentaus server, so tests never spend real credit or need a key.
let fakeAgentaus: Server;
let fakeAgentausUrl = "";
let respond: (req: IncomingMessage, res: ServerResponse, body: string) => void = () => {};
let lastRequest: { headers: IncomingMessage["headers"]; body: string } | undefined;

beforeAll(async () => {
  fakeAgentaus = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      lastRequest = { headers: req.headers, body };
      respond(req, res, body);
    });
  });
  await new Promise<void>((resolve) => fakeAgentaus.listen(0, resolve));
  fakeAgentausUrl = `http://localhost:${(fakeAgentaus.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => fakeAgentaus.close(() => resolve())));

// The FinCanvas API under test, started on a random port per test.
let api: Server | undefined;
afterEach(() => new Promise<void>((resolve) => (api ? api.close(() => resolve()) : resolve())));

async function startApi(vars: Record<string, string> = {}): Promise<string> {
  const env = loadEnv({ NODE_ENV: "test", AGENTAUS_BASE_URL: fakeAgentausUrl, ...vars });
  api = createApp(env).listen(0);
  await new Promise<void>((resolve) => api!.once("listening", resolve));
  return `http://localhost:${(api.address() as AddressInfo).port}`;
}

async function readEvents(url: string): Promise<SseEvent[]> {
  const res = await fetch(url);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const events: SseEvent[] = [];
  for await (const event of readSseEvents(res.body!)) events.push(event);
  return events;
}

function chunk(content: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
}

describe("GET /api/health", () => {
  it("answers with a valid health response", async () => {
    const base = await startApi();
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-powered-by")).toBeNull();
    expect(healthResponseSchema.parse(await res.json()).status).toBe("ok");
  });
});

describe("unknown routes", () => {
  it("return JSON 404", async () => {
    const base = await startApi();
    const res = await fetch(`${base}/api/nope`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });
});

describe("GET /api/dev/hello", () => {
  it("streams the Agentaus reply as delta events, then done with usage", async () => {
    respond = (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(chunk("Hello, "));
      res.write(chunk("FinCanvas!"));
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.write(
        `data: ${JSON.stringify({
          choices: [],
          usage: {
            prompt_tokens: 12,
            completion_tokens: 5,
            prompt_tokens_details: { cached_tokens: 8 },
          },
        })}\n\n`,
      );
      res.end("data: [DONE]\n\n");
    };
    const base = await startApi({ AGENTAUS_API_KEY: "test-key" });
    const events = await readEvents(`${base}/api/dev/hello`);

    expect(events.filter((e) => e.event === "delta").map((e) => JSON.parse(e.data).text)).toEqual([
      "Hello, ",
      "FinCanvas!",
    ]);
    const done = events.at(-1)!;
    expect(done.event).toBe("done");
    // Cost from packages/agent: 4 uncached × 1.7 + 8 cached × 0 + 5 × 6.7 = 40.3 micro-AUD.
    expect(JSON.parse(done.data).usage).toEqual({
      inputTokens: 12,
      cachedInputTokens: 8,
      outputTokens: 5,
      costMicroAud: 40,
    });

    // What we sent to Agentaus.
    expect(lastRequest?.headers.authorization).toBe("Bearer test-key");
    expect(lastRequest?.headers.accept).toBe("*/*");
    expect(JSON.parse(lastRequest!.body)).toMatchObject({ model: "agentaus", stream: true });
  });

  it("handles a plain JSON reply too", async () => {
    respond = (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [
            { message: { role: "assistant", content: "Hi there." }, finish_reason: "stop" },
          ],
        }),
      );
    };
    const base = await startApi({ AGENTAUS_API_KEY: "test-key" });
    const events = await readEvents(`${base}/api/dev/hello`);
    expect(events.map((e) => e.event)).toEqual(["delta", "done"]);
    expect(JSON.parse(events[0]!.data).text).toBe("Hi there.");
  });

  it("turns an Agentaus error code into a plain message", async () => {
    respond = (_req, res) => {
      res.writeHead(402, { "Content-Type": "application/json" });
      res.end('{"error":"out of credits"}');
    };
    const base = await startApi({ AGENTAUS_API_KEY: "test-key" });
    const events = await readEvents(`${base}/api/dev/hello`);
    expect(events).toHaveLength(1);
    expect(events[0]!.event).toBe("error");
    expect(JSON.parse(events[0]!.data).message).toMatch(/out of credits/);
  });

  it("logs a loud alert when Agentaus is out of credits", async () => {
    respond = (_req, res) => {
      res.writeHead(402, { "Content-Type": "application/json" });
      res.end('{"error":"out of credits"}');
    };
    const logged: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    try {
      const base = await startApi({ AGENTAUS_API_KEY: "test-key" });
      await readEvents(`${base}/api/dev/hello`);
    } finally {
      spy.mockRestore();
    }
    expect(logged.some((line) => line.startsWith("ALERT: Agentaus is out of credits"))).toBe(true);
  });

  it("explains when the API key is missing", async () => {
    const base = await startApi();
    const events = await readEvents(`${base}/api/dev/hello`);
    expect(events[0]!.event).toBe("error");
    expect(JSON.parse(events[0]!.data).message).toMatch(/AGENTAUS_API_KEY/);
  });

  it("does not exist when dev routes are off", async () => {
    const base = await startApi({ ENABLE_DEV_ROUTES: "false", AGENTAUS_API_KEY: "test-key" });
    const res = await fetch(`${base}/api/dev/hello`);
    expect(res.status).toBe(404);
  });
});
