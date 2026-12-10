# Problem Definition: A client can have sub-clients

- **Slug**: sub-clients
- **Created**: 2026-12-10
- **Inputs used**: intake.md, research.md, the owner's answers in chat

## Problem Statement

A contractor paid by one client, for work done for several of that client's
own clients, can't tell Stint who the work is for. They either flatten each
of those into a project, which leaves every entry the same color and no room
for the projects beneath it, or make each one a client, which splits the one
invoice they send.

## Affected Users & Stakeholders

- **Users**: a solo contractor paid through one client that has clients of its own. Two are known, the owner and a second user; both use a project to stand in for each sub-client today (research: Users & Demand).
- **Stakeholders**: the owner, who owns the rule that color answers "whose work is this?" and the positioning line "not an agency", and decides the gate.
- **Stakeholders**: the paying client, who receives the invoice and wants to see what each of its own clients cost.

## Goals

- At a glance, wherever a task or project is shown, the user can see which sub-client the work is for.
- The user can keep several projects under one sub-client.
- The paying client still receives one invoice, and can read it by sub-client.
- Color keeps one meaning: whose work this is.
- A user whose clients have no clients of their own sees nothing new.

## Non-Goals

- Billing a sub-client directly.
- Moving a sub-client from one paying client to another.
- More than one level beneath a client.
- Serving an agency or a team: the user is still one contractor (`docs/positioning.md`).
- Telling projects apart by color. That is `project-shades`, which was killed.

## Success Metrics

- Qualitative: both known users, looking at a running timer or an entry, name the sub-client from the pip without reading the project name (baseline: they can't; every pip is the paying client's color).
- Both known users stop encoding the sub-client in a project's name (baseline: both do).
- One invoice to the paying client shows a total per sub-client (baseline: only per project, and only when a project stands in for a sub-client).
- No change to what any issued invoice billed (baseline: zero, and it must stay zero).

## Cost of Inaction

No time is lost and no bill is wrong. Both known users keep one color for all
their work and keep flattening sub-client and project into one name, so the
pip tells them nothing and a sub-client's projects can't be told apart from
other sub-clients' except by naming convention. Nothing suggests a stranger
signs up or leaves over it (research: Evidence Against).

## Open Questions

- [NEEDS CLARIFICATION: Does the paying client keep a color of its own, for work done for it directly? The owner leans yes.]
- [NEEDS CLARIFICATION: How do projects that stand in for sub-clients today become sub-clients, without changing an issued invoice and without converting anything on the user's behalf?]
- [NEEDS CLARIFICATION: Does an expense belong to the sub-client or the paying client?]
- [NEEDS CLARIFICATION: Do home rollups and legends show a sub-client on its own or under its client?]
- [NEEDS CLARIFICATION: Is a per-sub-client rate needed in a first version? The owner wants it allowed; no user needs it yet.]
- [NEEDS CLARIFICATION: Does the Toggl import need to know about sub-clients?]