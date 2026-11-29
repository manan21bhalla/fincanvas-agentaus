import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentausClient } from "../src/client";
import { AgentausError } from "../src/errors";
import type { ChatMessage, ToolDefinition } from "../src/types";

// A fake Agentaus server, so tests never spend real credit or need a key.
let server: Server;
let baseUrl = "";
let respond: (res: ServerResponse) => void;
let lastRequest: {
  method?: string;
  url?: string;
  headers: IncomingMessage["headers"];
  body: string;
};

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      lastRequest = { method: req.method, url: req.url, headers: req.headers, body };
      respond(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections(); // the cancel test leaves a request unanswered
      server.close(() => resolve());
    }),
);

beforeEach(() => {
  respond = (res) => json(res, 200, textReply("Hello."));
});

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function textReply(content: string) {
  return {
    id: "chatcmpl-1",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 4369, completion_tokens: 12, total_tokens: 4381 },
  };
}

const user: ChatMessage[] = [{ role: "user", content: "Hi" }];

const getTime: ToolDefinition = {
  type: "function",
  function: {
    name: "get_time",
    description: "Get the current time in a time zone.",
    parameters: {
      type: "object",
      properties: { time_zone: { type: "string" } },
      required: ["time_zone"],
    },
  },
};

describe("createAgentausClient", () => {
  it("requires a key and a base URL", () => {
    expect(() => createAgentausClient({ baseUrl, apiKey: "" })).toThrow(/apiKey/);
    expect(() => createAgentausClient({ baseUrl: "", apiKey: "k" })).toThrow(/baseUrl/);
  });
});

describe("chat", () => {
  it("sends the request Agentaus expects", async () => {
    const client = createAgentausClient({ baseUrl: `${baseUrl}/`, apiKey: "test-key" });
    await client.chat({ messages: user, tools: [getTime], reasoning_effort: "low" });

    expect(lastRequest.method).toBe("POST");
    expect(lastRequest.url).toBe("/api/v1/chat/completions"); // trailing slash on baseUrl handled
    expect(lastRequest.headers.authorization).toBe("Bearer test-key");
    expect(lastRequest.headers.accept).toBe("*/*");
    expect(lastRequest.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(lastRequest.body)).toEqual({
      model: "agentaus",
      stream: false,
      reasoning_effort: "low",
      messages: user,
      tools: [getTime],
    });
  });

  it("uses the key it is given, never one from the environment", async () => {
    vi.stubEnv("AGENTAUS_API_KEY", "key-from-env");
    try {
      await createAgentausClient({ baseUrl, apiKey: "passed-in" }).chat({
        messages: user,
        reasoning_effort: "none",
      });
      expect(lastRequest.headers.authorization).toBe("Bearer passed-in");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("returns a text reply with usage", async () => {
    const client = createAgentausClient({ baseUrl, apiKey: "k" });
    const result = await client.chat({ messages: user, reasoning_effort: "low" });
    expect(result).toEqual({
      message: { role: "assistant", content: "Hello." },
      finish_reason: "stop",
      usage: { inputTokens: 4369, cachedInputTokens: 0, outputTokens: 12, costMicroAud: 7508 }, // 7427.3 + 80.4
    });
  });

  it("returns tool calls, keeping the assistant message intact to echo back", async () => {
    const assistant = {
      role: "assistant",
      content: null,
      reasoning_content: "Need the time.", // an extra field we don't know about
      tool_calls: [
        {
          id: "call_1",
          type: "function",
          function: { name: "get_time", arguments: '{"time_zone":"Australia/Sydney"}' },
        },
        {
          id: "call_2",
          type: "function",
          function: { name: "get_time", arguments: '{"time_zone":"Australia/Perth"}' },
        },
      ],
    };
    respond = (res) =>
      json(res, 200, {
        choices: [{ message: assistant, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 4297, completion_tokens: 86 },
      });

    const client = createAgentausClient({ baseUrl, apiKey: "k" });
    const result = await client.chat({
      messages: user,
      tools: [getTime],
      reasoning_effort: "high",
    });

    expect(result.finish_reason).toBe("tool_calls");
    expect(result.message).toEqual(assistant);
    expect(result.message.tool_calls?.map((call) => call.id)).toEqual(["call_1", "call_2"]);
  });

  it("treats missing content as null and missing usage as null", async () => {
    respond = (res) =>
      json(res, 200, { choices: [{ message: { role: "assistant" }, finish_reason: "stop" }] });
    const result = await createAgentausClient({ baseUrl, apiKey: "k" }).chat({
      messages: user,
      reasoning_effort: "low",
    });
    expect(result.message.content).toBeNull();
    expect(result.usage).toBeNull();
  });

  it("turns an HTTP error into an AgentausError with the status", async () => {
    respond = (res) => json(res, 402, { error: "out of credits" });
    const error = await createAgentausClient({ baseUrl, apiKey: "k" })
      .chat({ messages: user, reasoning_effort: "low" })
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AgentausError);
    expect(error).toMatchObject({ code: "out_of_credits", status: 402 });
    expect((error as AgentausError).detail).toContain("out of credits");
  });

  it("rejects a reply in an unexpected shape", async () => {
    respond = (res) => json(res, 200, { choices: [] });
    await expect(
      createAgentausClient({ baseUrl, apiKey: "k" }).chat({
        messages: user,
        reasoning_effort: "low",
      }),
    ).rejects.toMatchObject({ code: "bad_response", detail: expect.stringMatching(/choices/) });
  });

  it("rejects a reply that is not JSON", async () => {
    respond = (res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html>Bad gateway</html>");
    };
    await expect(
      createAgentausClient({ baseUrl, apiKey: "k" }).chat({
        messages: user,
        reasoning_effort: "low",
      }),
    ).rejects.toMatchObject({ code: "bad_response", detail: "The reply is not JSON." });
  });

  it("reports when Agentaus can't be reached", async () => {
    // Port 9 (discard) on localhost: nothing listens there.
    const client = createAgentausClient({ baseUrl: "http://127.0.0.1:9", apiKey: "k" });
    const error = await client
      .chat({ messages: user, reasoning_effort: "low" })
      .catch((err: unknown) => err);
    expect(error).toBeInstanceOf(AgentausError);
    expect(error).toMatchObject({ code: "unreachable", status: undefined });
  });

  it("passes a cancel straight through, not as an Agentaus failure", async () => {
    respond = () => {}; // never answers
    const controller = new AbortController();
    const call = createAgentausClient({ baseUrl, apiKey: "k" }).chat(
      { messages: user, reasoning_effort: "low" },
      { signal: controller.signal },
    );
    controller.abort();
    const error = await call.catch((err: unknown) => err);
    expect(error).not.toBeInstanceOf(AgentausError);
    expect((error as Error).name).toBe("AbortError");
  });
});
