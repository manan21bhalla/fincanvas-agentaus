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
    // Everything else (express, zod...) stays in node_modules. That's a must for packages with
    // native binaries or worker files (sharp, tesseract.js): they're listed in this package's
    // own dependencies so they stay out of the bundle.
    alwaysBundle: [/^@fincanvas\//],
  },
});
