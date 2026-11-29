import { createApp } from "./app";
import { loadEnv } from "./env";

const env = loadEnv();
const app = createApp(env);

const server = app.listen(env.PORT, () => {
  console.log(`FinCanvas API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  if (!env.AGENTAUS_API_KEY) {
    console.warn("AGENTAUS_API_KEY is not set: routes that call Agentaus will return an error.");
  }
});

// Stop cleanly when Docker, the host or Ctrl+C asks us to, so open requests can finish.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close(() => process.exit(0));
    // Don't hang forever on a stuck connection (like an open stream).
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}
