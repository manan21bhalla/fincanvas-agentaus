import { AccountPanel } from "./account-panel";
import { ApiStatus } from "./api-status";

export default function HomePage() {
  return (
    <main>
      <h1>FinCanvas</h1>
      <p>Canva for finances: type what you want, and AI does the rest.</p>
      <p className="muted">Early development. Nothing to use yet.</p>
      <ApiStatus />
      <AccountPanel />
    </main>
  );
}
