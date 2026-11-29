import { z } from "zod";
import { AgentausError } from "./errors";

/**
 * The `response_format` that asks Agentaus for JSON matching a Zod schema.
 *
 * The schema is built from the "input" side: the model writes the raw JSON, and Zod then
 * checks (and may transform) it. Every object says `additionalProperties: false` so the model
 * doesn't invent fields (Zod omits it on the input side). The `$schema` line is dropped
 * because it only adds tokens.
 */
export function jsonSchemaFormat(name: string, schema: z.ZodType, description?: string) {
  const { $schema: _dropped, ...jsonSchema } = z.toJSONSchema(schema, {
    io: "input",
    override: (ctx) => {
      if (ctx.jsonSchema.type === "object") ctx.jsonSchema.additionalProperties = false;
    },
  });
  return {
    type: "json_schema" as const,
    json_schema: {
      name,
      ...(description ? { description } : {}),
      schema: jsonSchema,
    },
  };
}

/**
 * Turn the model's reply into checked data. Accepts the JSON on its own or wrapped in a
 * ```json fence (some models add one even when asked for JSON).
 */
export function parseExtraction<S extends z.ZodType>(
  content: string | null,
  schema: S,
): z.infer<S> {
  const text = (content ?? "").trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    throw new AgentausError("invalid_output", "Agentaus did not return the data we asked for.", {
      detail: `Not JSON: ${text.slice(0, 300)}`,
      cause: err,
    });
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new AgentausError("invalid_output", "Agentaus did not return the data we asked for.", {
      detail: z.prettifyError(parsed.error),
    });
  }
  return parsed.data;
}
