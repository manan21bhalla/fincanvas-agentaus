"use client";

import {
  meResponseSchema,
  responseErrorMessage,
  UNREACHABLE_MESSAGE,
  type MeResponse,
} from "@fincanvas/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authClient } from "../lib/auth-client";

type State =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "signed-in"; me: MeResponse }
  | { kind: "error"; message: string };

/** Who's signed in and their Spaces (from GET /api/me), or links to sign in. */
export function AccountPanel() {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/me", { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) return setState({ kind: "signed-out" });
        if (!res.ok) return setState({ kind: "error", message: await responseErrorMessage(res) });
        setState({ kind: "signed-in", me: meResponseSchema.parse(await res.json()) });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({ kind: "error", message: UNREACHABLE_MESSAGE });
        }
      });
    return () => controller.abort();
  }, []);

  async function signOut() {
    await authClient.signOut();
    setState({ kind: "signed-out" });
    router.refresh();
  }

  if (state.kind === "loading") return <p className="muted">Checking who’s signed in…</p>;
  if (state.kind === "error") return <p className="status-error">{state.message}</p>;
  if (state.kind === "signed-out") {
    return (
      <p>
        <Link href="/sign-in">Sign in</Link> or <Link href="/sign-up">create an account</Link>.
      </p>
    );
  }

  const { user, spaces } = state.me;
  return (
    <section className="account">
      <p>
        Signed in as <strong>{user.name}</strong> ({user.email}).{" "}
        <button type="button" onClick={signOut}>
          Sign out
        </button>
      </p>
      <p>
        <Link href="/spaces/new">+ New Space</Link>
      </p>
      {spaces.length === 0 ? (
        <p className="muted">You don&apos;t have any Spaces yet.</p>
      ) : (
        <>
          <h2>Your Spaces</h2>
          <ul>
            {spaces.map((space) => (
              <li key={space.id}>
                <Link href={`/spaces/${space.id}`}>
                  <strong>{space.name}</strong>
                </Link>
                {space.description && <span className="muted"> · {space.description}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
