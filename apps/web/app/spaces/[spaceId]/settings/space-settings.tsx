"use client";

import { spaceLinksResponseSchema, type SpaceLinksResponse } from "@fincanvas/shared";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

type Load =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "missing" }
  | { kind: "error"; message: string }
  | { kind: "ready"; links: SpaceLinksResponse };

/**
 * Which of your other Spaces this one can read (4.7b). Reading only: questions and charts here can
 * use their figures; nothing here can change them.
 */
export function SpaceSettings({ spaceId }: { spaceId: string }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/spaces/${spaceId}/links`, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) return setLoad({ kind: "signed-out" });
        if (res.status === 404) return setLoad({ kind: "missing" });
        if (!res.ok) return setLoad({ kind: "error", message: `The API answered ${res.status}.` });
        const links = spaceLinksResponseSchema.parse(await res.json());
        setLoad({ kind: "ready", links });
        setTicked(links.choices.filter((c) => c.linked).map((c) => c.id));
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLoad({ kind: "error", message: "Couldn't reach the API." });
      });
    return () => controller.abort();
  }, [spaceId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/spaces/${spaceId}/links`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ readsSpaceIds: ticked }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (res.ok) {
        const links = spaceLinksResponseSchema.parse(body);
        setLoad({ kind: "ready", links });
        setTicked(links.choices.filter((c) => c.linked).map((c) => c.id));
        setMessage({ ok: true, text: "Saved." });
      } else {
        const error = (body as { error?: string } | null)?.error;
        setMessage({ ok: false, text: error ?? `Something went wrong (${res.status}).` });
      }
    } catch {
      setMessage({ ok: false, text: "Couldn't reach the server. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  if (load.kind === "loading") return <p className="muted">Loading…</p>;
  if (load.kind === "signed-out") {
    return (
      <p>
        <Link href="/sign-in">Sign in</Link> to see this Space.
      </p>
    );
  }
  if (load.kind === "missing") {
    return (
      <p className="status-error">
        That Space can’t be found. <Link href="/">Back to your Spaces</Link>
      </p>
    );
  }
  if (load.kind === "error") return <p className="status-error">{load.message}</p>;

  const { space, choices } = load.links;
  const changed =
    [...ticked].sort().join() !==
    choices
      .filter((c) => c.linked)
      .map((c) => c.id)
      .sort()
      .join();
  return (
    <>
      <p className="muted">
        <Link href="/">FinCanvas</Link> / <Link href={`/spaces/${space.id}`}>{space.name}</Link> /
        Settings
      </p>
      <h1>{space.name}: settings</h1>
      <form className="form customise" onSubmit={save}>
        <fieldset className="checklist">
          <legend>Spaces this one can read</legend>
          <p className="muted">
            Questions and charts in {space.name} can use the figures from the Spaces ticked here.
            They&apos;re only read, never changed.
          </p>
          {choices.length === 0 ? (
            <p className="muted">You don&apos;t have any other Spaces yet.</p>
          ) : (
            choices.map((choice) => (
              <label key={choice.id} className="checkbox">
                <input
                  type="checkbox"
                  checked={ticked.includes(choice.id)}
                  onChange={(e) => {
                    setMessage(null);
                    setTicked((current) =>
                      e.target.checked
                        ? [...current, choice.id]
                        : current.filter((id) => id !== choice.id),
                    );
                  }}
                />
                {choice.name}
              </label>
            ))
          )}
        </fieldset>
        {message && (
          <p className={message.ok ? "status-ok" : "status-error"} role="status">
            {message.text}
          </p>
        )}
        <div className="row">
          <button type="submit" disabled={busy || !changed}>
            {busy ? "Saving…" : "Save"}
          </button>
          <Link href={`/spaces/${space.id}`} className="muted">
            Back to {space.name}
          </Link>
        </div>
      </form>
    </>
  );
}
