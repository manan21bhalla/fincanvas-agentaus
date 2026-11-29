import base from "@fincanvas/config/eslint/base";
import { defineConfig } from "eslint/config";

export default defineConfig(base, {
  rules: {
    // The agent package sits below the apps: it may use @fincanvas/shared, but no other
    // FinCanvas package or app, so the API and the worker can both import it.
    // (@fincanvas/config is allowed too: only this lint config and tsconfig use it.)
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            regex: "^@fincanvas/(?!(shared|config)(/|$))",
            message: "packages/agent may import @fincanvas/shared only.",
          },
        ],
      },
    ],
  },
});
