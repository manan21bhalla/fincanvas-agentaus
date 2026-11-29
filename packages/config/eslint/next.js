// ESLint settings for the Next.js web app.
import { defineConfig } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { ignores, sharedRules } from "./base.js";

export default defineConfig(ignores, ...nextVitals, ...nextTs, sharedRules, {
  rules: {
    // The browser must never get server code: no Agentaus key, no database.
    // The web app talks to the API over HTTP and imports only @fincanvas/shared.
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["@fincanvas/agent", "@fincanvas/agent/*", "@fincanvas/db", "@fincanvas/db/*"],
            message: "The web app must never import server code. Call the API instead.",
          },
        ],
      },
    ],
  },
});
