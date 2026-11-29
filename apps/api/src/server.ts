import { createDb } from "@fincanvas/db";
import { createApp } from "./app";
import { authSettings, createDbAuth } from "./auth";
import { loadEnv } from "./env";

const env = loadEnv();

// One database client for the whole process, shared by login and (soon) every route.
const login = authSettings(env);
const db = login && env.DATABASE_URL ? createDb(env.DATABASE_URL) : undefined;
const auth = login && db ? createDbAuth(login, db) : undefined;

const app = createApp(env, { auth, db });

const server = app.listen(env.PORT, () => {
  console.log(`FinCanvas API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  if (!env.AGENTAUS_API_KEY) {
    console.warn("AGENTAUS_API_KEY is not set: routes that call Agentaus will return an error.");
  }
  if (!auth) {
    console.warn(
      "Login is off: set DATABASE_URL and BETTER_AUTH_SECRET in apps/api/.env to turn it on.",
    );
  }
});

// Stop cleanly when Docker, the host or Ctrl+C asks us to, so open requests can finish.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close(() => {
      void (db?.$disconnect() ?? Promise.resolve()).finally(() => process.exit(0));
    });
    // Don't hang forever on a stuck connection (like an open stream).
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}
