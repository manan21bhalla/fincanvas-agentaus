import type { Metadata } from "next";
import { HelloStream } from "./hello-stream";

// Hidden test page: not linked from anywhere and kept out of search engines.
// The real guard is on the API: /api/dev/hello only exists when ENABLE_DEV_ROUTES is on.
export const metadata: Metadata = {
  title: "Agentaus hello test · FinCanvas",
  robots: { index: false, follow: false },
};

export default function DevHelloPage() {
  return (
    <main>
      <h1>Agentaus hello test</h1>
      <p className="muted">
        Phase 0 check: the browser asks our API, the API asks Agentaus, and the reply streams back
        here word by word. Each click spends a little Agentaus credit.
      </p>
      <HelloStream />
    </main>
  );
}
