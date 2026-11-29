import base from "@fincanvas/config/eslint/base";
import { defineConfig, globalIgnores } from "eslint/config";

// The generated Prisma client is rebuilt by `prisma generate`, so it isn't linted.
export default defineConfig(base, globalIgnores(["src/generated/**"]));
