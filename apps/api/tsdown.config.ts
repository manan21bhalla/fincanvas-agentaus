import { defineConfig } from "tsdown";

// Production build: one ESM file in dist/ that Node runs directly.
export default defineConfig({
  entry: ["src/server.ts"],
  format: "esm",
  platform: "node",
  target: "node24",
  sourcemap: true,
  clean: true,
  deps: {
    // Our own packages export TypeScript source, so they must be compiled into the bundle.
    // Everything else (express, zod...) stays in node_modules.
    alwaysBundle: [/^@fincanvas\//],
  },
});
