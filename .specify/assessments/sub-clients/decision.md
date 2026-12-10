# Decision: A client can have sub-clients

- **Slug**: sub-clients
- **Decided**: 2026-12-10
- **Verdict**: go
- **Artifacts reviewed**: intake.md, research.md, problem.md, concept.md

## Scorecard

| Criterion | Rating | Justification |
|-----------|--------|---------------|
| Problem validity | adequate | Information is missing, not just flat: the pip can't say who the work is for, and neither workaround holds both several projects and one invoice. |
| Evidence strength | adequate | Two users report the same shape first-hand, one unprompted, and it meets the revisit condition `project-shades` set. Breadth beyond them is unknown, and competitor claims are assumptions. |
| Value vs. inaction | adequate | Doing nothing costs no time and no wrong bill, but both known users keep a pip that tells them nothing, every day they track. |
| Feasibility / appetite | adequate | Option B is a credible medium build across three platforms, with the per-sub-client rate as a lever to cut. |
| Strategic fit | adequate | Color keeps its one meaning, and the user is still one contractor. It adds a level and removes nothing (constitution VII), and positioning needs a line. |
| Risk posture | adequate | The risks are named: the rate logic written twice, which time an invoice gathers, and issued invoices staying as they were. Each has a suite that would catch it; none is mitigated yet. |

## Verdict & Rationale

Go, on Option B. Unlike `project-shades`, the problem is missing information
and a second user reported it, which is the condition that decision set for
coming back. Every criterion is adequate and none is strong: demand is two
users, the build is medium, and it touches money. That is enough to specify,
and the spec should keep the first version to what the two users need.

## If go — Handoff to `/speckit-specify`

- **Problem**: A contractor paid by one client, for work done for several of that client's own clients, can't tell Stint who the work is for without losing either their projects or their single invoice.
- **Chosen approach**: Option B. A client can have sub-clients, each with a name, a color, an optional rate and its own projects, archived like a client and never invoiced. The pip shows the sub-client's color wherever a task or project is shown. The client keeps its own color for projects run directly against it. One invoice to the client gathers its own time and every sub-client's, and can be grouped by sub-client.
- **In scope**: adding, editing and archiving a sub-client; projects under a sub-client; the sub-client's color on web, macOS and phone; the rate chain entry → project → sub-client → client → the user's default; the invoice grouped by sub-client; moving a project under a sub-client by hand; a line in `docs/positioning.md`.
- **Out of scope**: billing a sub-client directly; moving a sub-client to another client; more than one level; a sub-client's own billing details; an expense attributed to a sub-client; sub-clients in the Toggl import; a color on a project.
- **Success metrics**: both known users name the sub-client from the pip alone; neither encodes the sub-client in a project's name; one invoice shows a total per sub-client; no issued invoice changes.
- **Carried-forward open questions**:
  - Is the client's own color kept? Proposed: yes.
  - Does moving a project under a sub-client with its own rate reprice that project's unbilled time, and how is the user told?
  - Do home rollups and legends show a sub-client as itself, named with its client? Proposed: yes.
  - Do expenses stay with the client? Proposed: yes.
  - Is the per-sub-client rate in the first version? Proposed: yes, and first to cut.
  - What does the plan remove (constitution VII), or why nothing?
