import { createAgentausClient, type AgentausClient } from "@fincanvas/agent";
import type { Env } from "./env";

/**
 * The API's one Agentaus client, built from the API's own settings.
 * Returns undefined when AGENTAUS_API_KEY is not set, so the server (and CI) can still start;
 * routes that need Agentaus then answer with a clear error.
 */
export function createApiAgentausClient(env: Env): AgentausClient | undefined {
  if (!env.AGENTAUS_API_KEY) return undefined;
  return createAgentausClient({
    baseUrl: env.AGENTAUS_BASE_URL,
    apiKey: env.AGENTAUS_API_KEY,
    // Guide, Phase 2 Step 2.1: "On 402, stop and alert yourself: credits are out."
    // For now the alert is a loud log line; Phase 13 sends it to monitoring.
    onOutOfCredits: (error) => {
      console.error(
        `ALERT: Agentaus is out of credits (HTTP ${error.status}). Top up the account; ` +
          `every Agentaus call fails until then. Detail: ${error.detail ?? "none"}`,
      );
    },
  });
}
