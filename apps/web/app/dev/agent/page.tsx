import type { Metadata } from "next";
import { AgentConsole } from "./agent-console";

// Hidden test page: not linked from anywhere and kept out of search engines.
// The real guard is on the API: /api/dev/agent only exists when ENABLE_DEV_ROUTES is on, and
// only runs in the signed-in user's own Spaces.
export const metadata: Metadata = {
  title: "Agent test · FinCanvas",
  robots: { index: false, follow: false },
};

export default function DevAgentPage() {
  return (
    <main>
      <h1>Agent test</h1>
      <p className="muted">
        Phase 2 check: your prompt runs the full agent loop. Agentaus picks the tools, our code does
        the maths, and each step, the answer, and the token cost appear here as they happen. Risky
        actions wait for you to approve them. Each run spends a little Agentaus credit.
      </p>
      <AgentConsole />
    </main>
  );
}
