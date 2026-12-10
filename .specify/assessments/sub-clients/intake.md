# Idea Intake: A client can have sub-clients

- **Slug**: sub-clients
- **Created**: 2026-12-10
- **Source**: pasted text (a chat message from a second user, and the owner's conversation about it)
- **Type**: new-capability

## Idea (as captured)

From the second user, 2026-12-10:

> so you know how it gives u a color to pick for each client
>
> i would also really enjoy some type of indicator - maybe color maybe
> something else - for the projects beneath a client
>
> like because i'm working through an agency, they are the only client

From the owner, the same day:

> the way both my girlfriend and i use stint is that we have one "client"
> that pays us, but each client has multiple clients within it, almost like
> an agency? And it isn't ideal to see one color pip assigned to multiple
> different sub-clients within our main client. Especially at a glance the
> color pip doesnt tell us what subclient we are working on.

The owner's stated direction, from the same conversation:

- The top level stays "client". The only new word is "sub-client"; "agency"
  is not used.
- A sub-client belongs to one client, one level deep, and has its own name,
  color, hourly rate, projects and archive.
- One sub-client has several projects.
- Rates resolve entry → project → sub-client → client → the user's default.
  Both known users are paid one rate across sub-clients, but a per-sub-client
  rate is allowed.
- Only the client is invoiced: one invoice covers every sub-client's time,
  and can be broken down by sub-client.
- Not in a first version: billing a sub-client directly, moving a sub-client
  to another client, nesting deeper than one level.
- The sub-client's color takes priority anywhere a task or project is shown.
- The client probably keeps a color of its own, for a project run directly
  against it and not through a sub-client. The owner is unsure.
- The second user confirmed she wants sub-clients, not only an indicator on
  projects.
- Demand is the two known users, which the owner counts as enough.

## Restated

A contractor paid by one client that has several clients of its own wants
Stint to know those sub-clients, so that the color pip says which one the
work is for while a single invoice still goes to the client that pays.

## Origin & Context

- **Raised by**: a second user (the owner's girlfriend), and the owner, who
  works the same way.
- **Trigger**: the second user's message of 2026-12-10. With one paying
  client, every entry carries the same color pip.
- **Related**: `.specify/assessments/project-shades/decision.md` killed a
  neighbouring idea on 2026-09-28, to be revisited "if a single-client user
  needs color to tell projects apart … or if a second user reports it."
  `docs/positioning.md` says Stint is "not an agency".

## First-Glance Unknowns

- [NEEDS CLARIFICATION: Does a client with sub-clients keep a color of its own? The owner leans yes, which also means a project can sit directly under such a client.]
- [NEEDS CLARIFICATION: How do the two users' existing projects, which stand in for sub-clients today, become sub-clients? Constitution I rules out converting them automatically.]
- [NEEDS CLARIFICATION: Does an expense attach to the sub-client or to the client?]
