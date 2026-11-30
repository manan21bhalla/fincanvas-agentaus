# Improvements

Small problems, drawbacks and ideas we've noticed but not fixed yet, so nothing is forgotten.
Anyone can add to it.

**How to use it**

- Found something? Add a line under the right area: what's wrong or missing, why it matters, and
  when it should be fixed (a roadmap step if one fits).
- Fixed it? Tick it (`- [x]`) in the PR that fixes it, and add the PR number. Clear out ticked
  lines now and then.
- Priority: **Now** = before showing it to anyone, **Soon** = in the next phase or two, **Later** =
  when its phase comes.
- A bigger decision goes in [internals/decisions.md](internals/decisions.md) instead; an item here
  can link to it.

**Updated:** 30 November 2026, after Phase 3

---

## AI answers and accuracy

- [x] **Overview says "$0.00".** Asked "How much did I earn in November?", the Overview Space read
      only its own entries (none). Fixed in 4.7: an Overview reads the Spaces it links to.
- [ ] **Open-ended savings goals.** A savings goal must have a deadline (database rule), so
      templates default to 12 months. If users want "save $1,500, no rush", drop the rule with a
      migration and show progress without a per-week amount. · **Later** · 10.3
- [ ] **One budget for a whole event.** Goals are per period (week, month…), so Event Budget has
      no goal, only a task. A one-off budget type would fit events and trips. · **Later** · 10.3
- [ ] **Names ignore capitals but not accents.** "cafe rio" doesn't find "Café Rio" (categories,
      contacts, Spaces). People often type without accents. · **Soon** · Strip accents in
      `sameName` (`normalize("NFD")` and drop the marks).
- [ ] **No GST totals.** `query_entries` returns totals but not GST, so "How much GST did I collect?"
      can't be answered. The risk is the AI adding up example rows instead. · **Soon** · Add
      `gst_total` to `query_entries`, or wait for Phase 7.
- [ ] **Old figures in the chat history.** The last 10 messages, including earlier answers with
      amounts, go to the AI. After a new entry it could repeat an old total. Phase 3 dates each
      message, which helps but doesn't prevent it. · **Soon** · 9.3, or leave figures out of the
      history.
- [ ] **Follow-ups re-query.** The history keeps text only, not tool results, so "delete the second
      one" makes the AI look the entries up again. Costs a round, works. · **Later**
- [ ] **No category fits.** "I spent $20 on flowers" in a Space without a matching category: not
      yet checked whether the AI leaves it uncategorised, asks, or creates a category silently.
      · **Soon** · Test, then decide; 5.6 confirms the first new category.
- [ ] **The AI may still do maths.** Rule 2 has been tightened twice (prompt versions 2 and 3).
      Keep an eye out for "up $X" or totals it built itself. · **Ongoing** · The evaluation set
      (12.1) should include traps for this.

## Cost and speed

- [ ] **`reasoning_effort: "high"` on every loop call** is unmeasured: cost and time per run.
      · **Now** · Run the same prompts at `low` and `high`, compare the cost shown in the feed and
      the answers.
- [ ] **Effort by prompt.** If `low` gets some prompts wrong: start at `low`, switch to `high` after
      a failed tool call or 2 rounds. · **Later** · Only after measuring.
- [ ] **"Think harder" button** on an answer, re-running that prompt at `high`; or `high` for Pro
      users. Not a raw setting for users. · **Later**
- [ ] **Dev switch for effort** on the Space page (dev only), to compare quickly without editing
      code. · **Soon**

## Backend and data

- [ ] **Drafting a Space isn't recorded in `agent_runs`.** A draft has no Space yet, and runs belong
      to a Space, so its cost (about a cent) isn't saved anywhere. · **Later** · 11.4 (spend cap)
      or 13.4 (cost dashboard): record per-user calls that aren't runs.

- [ ] **Stuck runs.** If the server stops mid-run, the run stays `running` forever. If it stops
      right after an approval click, the action shows `approved` but never ran. · **Later** · 10.1
      (worker clean-up job) or Phase 11.
- [ ] **No sanity checks when saving entries:** future dates and very large amounts are accepted
      as they are. · **Soon** · 5.6: ask to confirm, or mark "needs review".
- [ ] **Charts name their categories.** A chart recipe keeps category names. Renames are
      followed since 4.3b; a removed category stays in a chart's filter, and recipes in an Overview
      that name a linked Space's categories aren't updated. · **Soon** · 6.2: resolve names to ids
      when a recipe is saved.
- [ ] **Two Spaces with the same name at the same moment.** The name check and the insert share a
      transaction but not a lock, so two requests in the same instant could both pass. Unlikely
      for one person. · **Later** · A unique index on (owner, lower(name)) for non-deleted Spaces.
- [ ] **`query_entries` adds up in JavaScript**, loading up to 10,000 rows. Exact, but slow once
      Spaces are big. · **Later** · Move to SQL `SUM` / `GROUP BY` when needed.
- [ ] **Undo for edits.** `update_entry` runs without approval (decided); an "Undo" on the step,
      restoring the before values from `audit_log`, would make that safe. · **Soon** · 3.5 or 5.6.
- [x] **Record the `update_entry` decision** as #47 (Phase 3 used up to #46) in
      [internals/decisions.md](internals/decisions.md). · **Now**

## Frontend

- [ ] **No automated browser test for the picker yet.** 4.4 was checked by driving it in a headless
      browser by hand (pick, customise, create, taken name, blank). · **Soon** · Make it a
      Playwright test in 12.4.

- [ ] **The UI is getting messy.** Planned: one focused pass later with a design system, layout,
      mobile, and loading and empty states; the Space feed and sign-in pages first. · **Later** ·
      After Phase 6, once the canvas exists.
- [ ] **Keep logic out of React files.** Logic in `shared` (like `live-feed-state.ts`), pages only
      show it, so the redesign is a swap of the display. · **Ongoing**
- [ ] **Reuse styles.** New screens use the classes already in `globals.css` instead of adding
      one-off ones. · **Ongoing**
- [ ] **Updates should be obvious in the feed:** "Updated Costco: $45.00 → $54.00", not just
      "Updating an entry", because updates need no approval. · **Soon**

## Developer setup

- [ ] **`pnpm services:up` fails on Taran's PC**: Windows won't let Docker use port 5432. Use
      `docker compose up -d caddy`, since development uses Neon. Possible fix: put the local
      Postgres behind a Compose profile so it only starts when asked. · **Soon**
- [ ] **`pnpm --filter …` skips `prisma generate`**, giving "Cannot find module
      ./generated/prisma/client". Run `pnpm --filter @fincanvas/db generate` first. Possible fix:
      a `postinstall` or `pretest` that generates. · **Soon**
- [ ] **Remembering `db:deploy`.** Needed after every pull that adds a migration. Possible fix: a
      check in `pnpm dev` that warns about pending migrations. · **Later**
- [ ] **0.9 not confirmed:** `/dev/hello` streaming a real reply on Taran's machine. · **Soon**
- [ ] **Old branches to delete on GitHub:** `phase-1`, `auth-l1`, `phase-2`, `phase-2-agent-loop`,
      `phase-2-rest`, `phase-3-live-feed`, `docs` (all merged). · **Now**

## How we work

- [ ] **Very large PRs.** 2.3–2.7 came as one PR and Phase 3 as one commit ("Phase 3 done"), each
      merged within minutes. Hard to review properly. Aim for one step per PR, with a message
      that says what changed. · **Now**
- [ ] **Claim before you start.** Write your name next to a step in the roadmap, so you never both
      build the same thing. · **Now**
- [ ] **Edits lost in a stash.** The first merged roadmap missed later edits because of a stash
      and pull on a branch made from an old `main`. Always `git switch main && git pull` before
      making a new branch. · **Now**
