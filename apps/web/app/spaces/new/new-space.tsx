"use client";

import {
  blankBlueprint,
  blueprintChecklist,
  blueprintProblemsSchema,
  CHECKLIST_GROUPS,
  createSpaceResponseSchema,
  customiseBlueprint,
  TEMPLATES,
  type SpaceTemplate,
} from "@fincanvas/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";

/** "blank" or a template: what the user picked on the first screen. */
type Choice = { kind: "blank" } | { kind: "template"; template: SpaceTemplate };

/**
 * The template picker (4.4): pick a template or start blank, then customise it before it's made.
 * Every rule lives in `@fincanvas/shared` (`customiseBlueprint`); this only shows its results.
 */
export function NewSpace() {
  const [choice, setChoice] = useState<Choice | null>(null);
  if (!choice) return <Picker onPick={setChoice} />;
  return <Customise key={choiceKey(choice)} choice={choice} onBack={() => setChoice(null)} />;
}

const choiceKey = (choice: Choice) => (choice.kind === "blank" ? "blank" : choice.template.slug);

function Picker({ onPick }: { onPick: (choice: Choice) => void }) {
  return (
    <>
      <p className="muted">
        Pick a starting point. You can untick anything you don&apos;t need and add your own before
        it&apos;s made, and change everything later.
      </p>
      <ul className="template-grid">
        {TEMPLATES.map((template) => (
          <li key={template.slug}>
            <button
              type="button"
              className="template-card"
              onClick={() => onPick({ kind: "template", template })}
            >
              <strong>{template.title}</strong>
              <span className="muted">{template.description}</span>
            </button>
          </li>
        ))}
        <li>
          <button type="button" className="template-card" onClick={() => onPick({ kind: "blank" })}>
            <strong>Start blank</strong>
            <span className="muted">Just a name. Add categories and the rest as you go.</span>
          </button>
        </li>
      </ul>
    </>
  );
}

function Customise({ choice, onBack }: { choice: Choice; onBack: () => void }) {
  const router = useRouter();
  const template = choice.kind === "template" ? choice.template : null;

  const [name, setName] = useState(template?.defaultName ?? "");
  const [target, setTarget] = useState("");
  const [gst, setGst] = useState(false);
  const [deadline, setDeadline] = useState(12);
  const [removed, setRemoved] = useState<string[]>([]);
  const [addIncome, setAddIncome] = useState<string[]>([]);
  const [addExpense, setAddExpense] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  // The template as the user has filled it in so far, then their customisation on top.
  const base = useMemo(() => {
    const spaceName = name.trim() || "New Space";
    if (!template) return blankBlueprint(spaceName);
    return template.build({
      name: spaceName,
      ...(target.trim() ? { target: target.trim() } : {}),
      ...(template.asksGst ? { gstRegistered: gst } : {}),
      ...(template.slug === "savings-goal" ? { deadlineInMonths: deadline } : {}),
    });
  }, [template, name, target, gst, deadline]);
  const checklist = useMemo(() => blueprintChecklist(base), [base]);
  const { blueprint, notes } = useMemo(
    () => customiseBlueprint(base, { removed, addIncome, addExpense }),
    [base, removed, addIncome, addExpense],
  );

  const toggle = (id: string, keep: boolean) =>
    setRemoved((current) => (keep ? current.filter((r) => r !== id) : [...current, id]));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) {
      setProblems(["Give the Space a name."]);
      return;
    }
    setBusy(true);
    setProblems([]);
    try {
      const res = await fetch("/api/spaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blueprint }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (res.status === 201) {
        const created = createSpaceResponseSchema.parse(body);
        router.push(`/spaces/${created.space.id}`);
        return;
      }
      if (res.status === 401) {
        setProblems(["Please sign in first."]);
      } else if (res.status === 400 && blueprintProblemsSchema.safeParse(body).success) {
        setProblems(blueprintProblemsSchema.parse(body).problems);
      } else {
        const message = (body as { error?: string } | null)?.error;
        setProblems([message ?? `Something went wrong (${res.status}). Please try again.`]);
      }
    } catch {
      setProblems(["Couldn't reach the server. Please try again."]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form customise" onSubmit={onSubmit}>
      <p>
        <button type="button" className="link-button" onClick={onBack}>
          ← All templates
        </button>
      </p>
      <h2>{template ? template.title : "Blank Space"}</h2>
      {template && <p className="muted">{template.description}</p>}

      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
      </label>

      {template?.target && (
        <label>
          {template.target.question}
          <input
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            inputMode="decimal"
            placeholder={`e.g. ${template.target.example}`}
          />
          <span className="muted">Leave empty to set it later.</span>
        </label>
      )}

      {template?.slug === "savings-goal" && target.trim() && (
        <label>
          By when (months from now)
          <input
            type="number"
            min={1}
            max={120}
            value={deadline}
            onChange={(e) => setDeadline(Number(e.target.value) || 12)}
          />
        </label>
      )}

      {template?.asksGst && (
        <label className="checkbox">
          <input type="checkbox" checked={gst} onChange={(e) => setGst(e.target.checked)} />
          Registered for GST
        </label>
      )}

      {CHECKLIST_GROUPS.map(({ group, title }) => {
        const items = checklist.filter((item) => item.group === group);
        const own = group === "income" ? addIncome : group === "expense" ? addExpense : null;
        if (!items.length && !own) return null;
        return (
          <fieldset key={group} className="checklist">
            <legend>{title}</legend>
            {items.map((item) => (
              <label key={item.id} className="checkbox">
                <input
                  type="checkbox"
                  checked={!removed.includes(item.id)}
                  onChange={(e) => toggle(item.id, e.target.checked)}
                />
                {item.label}
                {item.detail && <span className="muted"> · {item.detail}</span>}
              </label>
            ))}
            {own && (
              <OwnCategories
                names={own}
                onChange={group === "income" ? setAddIncome : setAddExpense}
                placeholder={group === "income" ? "e.g. Tips" : "e.g. Dog food"}
              />
            )}
          </fieldset>
        );
      })}

      {notes.length > 0 && (
        <ul className="muted notes">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      {problems.length > 0 && (
        <ul className="status-error" role="alert">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}

      <div className="row">
        <button type="submit" disabled={busy}>
          {busy ? "Making it…" : "Create Space"}
        </button>
        <Link href="/" className="muted">
          Cancel
        </Link>
      </div>
    </form>
  );
}

/** The user's own categories for one kind: add with Enter or the button, remove with ✕. */
function OwnCategories({
  names,
  onChange,
  placeholder,
}: {
  names: string[];
  onChange: (names: string[]) => void;
  placeholder: string;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const name = draft.trim();
    if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) {
      onChange([...names, name]);
    }
    setDraft("");
  };
  return (
    <>
      {names.map((name) => (
        <span key={name} className="own-category">
          {name}{" "}
          <button
            type="button"
            className="link-button"
            aria-label={`Remove ${name}`}
            onClick={() => onChange(names.filter((n) => n !== name))}
          >
            ✕
          </button>
        </span>
      ))}
      <div className="row">
        <input
          value={draft}
          maxLength={40}
          placeholder={placeholder}
          aria-label="Add your own category"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" onClick={add}>
          Add
        </button>
      </div>
    </>
  );
}
