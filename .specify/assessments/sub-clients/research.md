# Idea Research: A client can have sub-clients

- **Slug**: sub-clients
- **Created**: 2026-12-10
- **Evidence confidence (overall)**: medium

## Users & Demand

- Two users, the owner and a second user, are each paid by one client that has several clients of its own. — [source: chat, 2026-12-10] (confidence: high)
- The second user asked for it unprompted, and confirmed she wants sub-clients and not only an indicator on projects. — [source: chat, 2026-12-10] (confidence: high — stated, not observed)
- Both model a sub-client as a project today, so every entry carries the paying client's one color. — [source: chat, 2026-12-10] (confidence: high)
- Each sub-client has several projects, which a project standing in for a sub-client can't hold. — [source: the owner, chat, 2026-12-10] (confidence: high)
- Both are paid one rate across sub-clients; a per-sub-client rate has no user yet. — [source: the owner, chat, 2026-12-10] (confidence: high)
- No issue has asked for it: a search for "sub-client", "subclient" and "agency" returns only unrelated #715 and #731. — [source: `gh issue list --state all --search`] (confidence: high)
- How common the shape is beyond these two is unknown. The owner counts two as enough. — ASSUMPTION gap (confidence: low)

## Prior Art

- **`project-shades` was killed on 2026-09-28**, and issue #66, which proposed it, is closed. The pain then was a flat-looking page with no information missing. Its decision says to revisit "if a single-client user needs color to tell projects apart … or if a second user reports it." Both now hold. — [source: `.specify/assessments/project-shades/decision.md`, issue #66]
- **`projects.color` was dropped** after that kill, because "color identifies a client, and nothing has read or written `projects.color` since that became true." — [source: `supabase/migrations/00000000000027_drop_project_color.sql`]
- **The rule is written in four places**: "Color belongs to the client" (`.claude/rules/web-ui.md:75`, `docs/CLAUDE.md:44`), "`color` is here because color identifies a client" and "A project has no color; it takes its client's" (`docs/data-model.md:111,121`). A sub-client with its own color keeps the rule's question, whose work is this, where a project color didn't. — [source: those files]
- **QuickBooks Online has sub-customers** with a "bill with parent" setting: a customer nested under a parent, invoiced on the parent's invoice. This is the same shape. — ASSUMPTION from general product knowledge (confidence: medium)
- **Toggl, Clockify and Harvest stop at client → project (→ task)**, with no level between client and project. Their users in this shape prefix project names or use tags. Toggl and Clockify color the project. — ASSUMPTION from general product knowledge (confidence: medium)

## Market & Context

- Today's workaround is one project per sub-client. It gives a per-project rate and an invoice grouped by project (`grouping_mode` has `project`), but no color and no room for projects under the sub-client. — [source: `supabase/migrations/00000000000001_schema.sql:48-108`, `packages/core/src/invoice.ts:22`] (confidence: high)
- The other workaround, each sub-client as its own client, gives color and projects but splits the one invoice into several, since an invoice has exactly one `client_id`. — [source: schema, `invoices.client_id not null`] (confidence: high)
- The cost of doing nothing: no time is lost and no bill is wrong, but a user in this shape can't see who the work is for from the pip, and must flatten sub-client and project into one name. — ASSUMPTION (confidence: medium)

## Data & Constraints

- **Rate resolution is written twice**, `resolveRate()` in TypeScript and `resolve_rate()` in SQL, with a parity test against real Postgres. A new step in the chain changes both. — [source: constitution II, `apps/web/test/rates.test.ts`] (confidence: high)
- **Three tables reference a client**: `projects.client_id` (nullable), `invoices.client_id` (not null, `on delete restrict`), and expenses. Each needs an answer for a sub-client. — [source: schema, `00000000000025_expenses.sql:46`] (confidence: high)
- **A client row carries billing fields** a sub-client wouldn't use: `email`, `address`, `tax_rate`, `currency`, `billing_period`, `period_anchor`, `payment_terms_days`, `payment_profile_id`. — [source: schema, `docs/data-model.md:109-117`, `20261110103554_connected_app_fence.sql:80`] (confidence: high)
- **An issued invoice and its entries' time and money are immutable.** Turning an existing project into a sub-client must not change what an issued invoice billed. — [source: constitution, Additional Constraints] (confidence: high)
- **Clients are archived, never deleted.** — [source: constitution, Additional Constraints] (confidence: high)
- **Color reaches every client.** On the web `useProjectColors()` feeds Today, the entry list and the project picker; `TimerModel.swift` mirrors it on macOS; the phone app reads color in its timer screen and surfaces. — [source: `git grep useProjectColors`, `grep '\.color' apps/mobile/src`] (confidence: medium — call sites not read)
- **Home rollups are keyed `byClient`**, in the stats endpoint and in `TimerModel.swift`. Whether a sub-client's time rolls up under itself or its client is undecided. — [source: `grep byClient`, `project-shades/research.md`] (confidence: medium)
- **The Toggl import creates clients by name** and has no level between client and project. — [source: `docs/api.md:62-72`] (confidence: high)
- **Positioning names the user as "Not an agency"**, someone who "invoices their own clients". A contractor paid through one client still fits; the wording doesn't say so. — [source: `docs/positioning.md:9-11`] (confidence: high)

## Evidence Against the Idea

- **Demand is two users in one household.** Nothing shows a stranger in this shape, and the three trackers positioning compares against ship no such level.
- **Most of the pain is color, and a smaller change reaches it.** A color on a project would answer the second user's first message. Only "several projects under one sub-client" needs a new level, and that need is stated, not observed.
- **It adds a level to a two-level model.** Every picker, rollup, legend and client list gains a case, on three platforms, and constitution VII asks what it removes. Nothing obvious.
- **It touches money.** The rate chain, invoice gathering and a new invoice grouping all change, where a mistake reaches a bill.
- **A client row with half its fields unused** is a second kind of client hiding in one table: every billing field needs a rule for a sub-client.
- **No user needs a per-sub-client rate**, yet it is the part that changes the twice-written rate logic.

## Gaps & Open Questions

- [NEEDS CLARIFICATION: Does a client with sub-clients keep a color of its own? The owner leans yes.]
- [NEEDS CLARIFICATION: How do existing projects that stand in for sub-clients become sub-clients, given issued invoices can't change and constitution I rules out automatic conversion?]
- [NEEDS CLARIFICATION: Does an expense attach to the sub-client or the client?]
- [NEEDS CLARIFICATION: Do home rollups and legends list a sub-client on its own or under its client?]
- [NEEDS CLARIFICATION: Is the per-sub-client rate in the first version, given no user needs it?]
- [NEEDS CLARIFICATION: Does the Toggl import need to know about sub-clients?]
## Sources

- https://github.com/BlakeEriks/stint/issues/66 (host: github.com, policy: allowlisted)
- No competitor page was fetched: those hosts are not on the safe list, so competitor claims are tagged ASSUMPTION.
