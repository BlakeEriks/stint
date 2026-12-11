# Tasks: A client can have sub-clients

**Input**: [plan.md](plan.md), [spec.md](spec.md),
[data-model.md](data-model.md), [contracts/api.md](contracts/api.md),
[research.md](research.md), [design/](design/)

Tests come first where Constitution V asks. `[P]` can run beside its
neighbors: different files, nothing unfinished needed.

## Phase 1: Foundational — the table and its shapes

Blocks every story.

- [x] T001 Test in `apps/web/test/rls.test.ts`: another user can't read or write a `sub_clients` row; a sub-client can't sit under another user's client; a project can't take a sub-client of a different client; a connected app can't insert, update or delete one, and its `create_project` can't set a sub-client
- [x] T002 Migration `supabase/migrations/<ts>_sub_clients.sql` per [data-model.md](data-model.md): `sub_clients` (`name` not blank, `hourly_rate numeric(12,2)`, `color text`, `archived_at`), composite FK `(client_id, user_id)` → `clients (id, user_id)`, unique `(id, client_id)`, index `(client_id)`, touch trigger, `own_sub_clients` RLS, the restrictive connected-app policy, grants; `projects.sub_client_id` with FK `(sub_client_id, client_id)` → `sub_clients (id, client_id)` and its index. No backfill
- [x] T003 [P] `SubClient`, `CreateSubClient`, `UpdateSubClient` (no `clientId`), `Client.subClients`, and `subClientId` on `Project`, `CreateProject`, `UpdateProject` in `packages/schema/src/clients.ts`; `create_project` in `packages/schema/src/mcp.ts` omits `subClientId`
- [x] T004 [P] `SUB_CLIENT_COLUMNS`, `toSubClient`, `SUB_CLIENT_FIELDS`, and `sub_client_id` in `PROJECT_COLUMNS`, `PROJECT_FIELDS` and `PROJECT_NAME_COLUMNS` in `apps/web/src/lib/rows.ts`

## Phase 2: User Story 1 — See who the work is for (P1)

**Goal**: add a sub-client, put projects under it, and see its color and
name wherever that work is shown.

**Independent test**: [quickstart.md](quickstart.md) steps 1 to 4, 6 and 7.

### Tests

- [x] T005 [US1] Tests in `apps/web/test/routes.test.ts`: a sub-client is created, read inside `GET /clients` in name order, edited, archived and restored; a retried `POST` lands on one row; `404` under another user's client; `PATCH` ignores `clientId`; a project is created under and moved to a sub-client; `422` for another client's sub-client; changing `clientId` with no `subClientId` clears it; a project under an archived sub-client leaves `GET /projects` and returns with `includeArchived`; the week's `byClient` and the month's client rows key work by its sub-client; the entries export has a `Sub-client` column, empty with none
- [x] T006 [P] [US1] Test in `apps/web/test/invoices.test.ts`: moving a held project between its client and that client's sub-client keeps its entries in the draft; an issued invoice's lines and names are unchanged after the move
- [x] T007 [P] [US1] Tests in `packages/core/test/`: `firstUnusedColor` returns the first palette color not in `used`, and null when all are; `entriesCsv` writes the sub-client's name after the client's
- [x] T008 [P] [US1] Test in `apps/mobile/test/screen-state.test.ts`: `projectLookup` gives the sub-client's name and color, the client's color when the sub-client has none, and the client's for a direct project

### Server

- [x] T009 [US1] `subClients` on `apps/web/src/app/api/v1/clients/route.ts` and `clients/[id]/route.ts`: a second flat read, grouped by `client_id`, name order
- [x] T010 [P] [US1] `apps/web/src/app/api/v1/clients/[id]/sub-clients/route.ts` (POST) and `apps/web/src/app/api/v1/sub-clients/[id]/route.ts` (PATCH, DELETE archives)
- [x] T011 [US1] `subClientId` in `apps/web/src/app/api/v1/projects/route.ts` and `projects/[id]/route.ts`: the FK's refusal answers `422`; a changed `clientId` with no `subClientId` clears it; `GET` hides a project whose sub-client is archived
- [x] T012 [P] [US1] `firstUnusedColor` in `packages/core/src/colors.ts`; the `Sub-client` column in `packages/core/src/export.ts`, read in `apps/web/src/app/api/v1/exports/entries/route.ts`
- [x] T013 [US1] Key Home by who the work is for: `toClientOf` in `apps/web/src/lib/rows.ts`; migration `supabase/migrations/<ts>_revenue_by_sub_client.sql` re-creating `revenue_by_client` grouped by `coalesce(p.sub_client_id, p.client_id)`; its reader in `apps/web/src/lib/stats.ts`

### Web

- [x] T014 [US1] Mocks: `subClients` in `apps/web/src/mocks/fixtures.ts` and `db.ts`, the new routes and `subClientId` in `handlers.ts`, the keys in `derive.ts`; `apps/web/test/mocks-parity.test.ts` still passes
- [x] T015 [US1] The one rule in `apps/web/src/lib/client/use-project-colors.ts`: a project's name is its sub-client's; its color is the sub-client's, else the client's; `useClients` holds each sub-client under its own id. Client calls in `apps/web/src/lib/client/api.ts`
- [x] T016 [P] [US1] `apps/web/src/components/project-picker.tsx` `Row` reads `useProjectClients`, dropping its own lookup; `OpenSubClients` in `project-picker.stories.tsx`
- [x] T017 [P] [US1] `used` on `apps/web/src/components/color-picker.tsx`, fading those swatches; a story in `color-picker.stories.tsx`
- [x] T018 [US1] `apps/web/src/components/sub-client-dialog.tsx` per [design/clients.html](design/clients.html): "New sub-client" / "Edit sub-client", the line naming who pays, Name and Color opening on `firstUnusedColor`, Archive in the footer when editing; saves pending, archives and restores predicted, with `predictArchive` taught nested rows in `packages/client/src/query-keys.ts`
- [x] T019 [US1] `apps/web/src/components/client-list.tsx` per the design: `group()` nests sub-clients in name order; bands with pip, name and pencil; their projects on a guide line ending in `+ Project`; an archived band with Restore; expenses after sub-clients; `ClientAdds` at the end of every section with `+ Sub-client`; remove the `inHeading` branch
- [x] T020 [US1] `apps/web/src/components/client-picker.tsx` lists sub-clients indented when asked; `apps/web/src/components/project-dialog.tsx` sets `clientId` and `subClientId` from the one field and shows "sub-client · client"; `predictSave` handles the move
- [x] T021 [US1] Stories in `apps/web/src/components/client-list.stories.tsx`: `SubClients`, `OneSubClient`, `SubClientNoProjects`, `ArchivedSubClient`, `RestoreSubClient`, `NewSubClient`, `NewSubClientColorsUsed`, `EditSubClient`, `MoveProjectUnderSubClient`, `SubClientNoColor`; `Desktop` asserts the adds follow the rows. Cut the cases in `apps/web/test/ui/client-list.test.tsx` these now assert
- [x] T022 [P] [US1] `SubClients` in `apps/web/src/components/home.stories.tsx`: today's pips, the week's bars, the month's strip and legend, and the running tag take the sub-client's color; a story in `calendar.stories.tsx` for its legend

### Mac and phone

- [x] T023 [P] [US1] `apps/macos/Sources/Stint/API.swift` decodes `subClients` and `subClientId`; `TimerModel.projectColors` applies the rule; a case in `apps/macos/Tests/StintTests/TimerModelTests.swift`; refresh `Fixtures/clients.json` and `projects.json`
- [x] T024 [P] [US1] `projectLookup` in `apps/mobile/src/screen-state.ts` applies the rule

## Phase 3: User Story 2 — One invoice, read by sub-client (P2)

**Goal**: an invoice to the client can show one line per sub-client.

**Independent test**: [quickstart.md](quickstart.md) step 5.

- [x] T025 [US2] Tests in `packages/core/test/invoice.test.ts`: `sub_client` gives one line per sub-client and rate, the client's direct time under the client's name, sub-clients by name with the client's line last, and the same total as `project`
- [x] T026 [P] [US2] Tests in `apps/web/test/invoices.test.ts`: an invoice for a client holds its sub-clients' time and its own; `sub_client` grouping is applied and frozen at send; a sub-client's id as `clientId` is `404`; the client's unbilled amount includes its sub-clients'; time marked billed elsewhere through a date on the client covers its sub-clients'
- [x] T027 [US2] `'sub_client'` in `GroupingMode`, `subClientName` and `clientName` on `BillableEntry`, the `describe` case and the sort in `packages/core/src/invoice.ts`; `GroupingMode` in `packages/schema/src/invoicing.ts`
- [x] T028 [P] [US2] Migration `supabase/migrations/<ts>_group_by_sub_client.sql`: `invoices_grouping_mode_check` gains `'sub_client'`
- [x] T029 [US2] `loadBillableEntries` in `apps/web/src/lib/drafts.ts` gives each entry its sub-client's name and the client's; the mock's preview in `apps/web/src/mocks/derive.ts`
- [x] T030 [US2] "By sub-client" in `GROUPINGS` in `apps/web/src/components/invoice-new.tsx`, between project and day, offered only when the chosen client has a sub-client; `BySubClient` and an assertion in `Blank` that Byrne Studio isn't offered it, in `invoice-new.stories.tsx`

## Phase 4: User Story 3 — A sub-client's own rate (P3)

**Goal**: a sub-client's rate sits between the project's and the client's.

**Independent test**: [quickstart.md](quickstart.md) steps 1, 2 and 5: the
$165 line.

- [x] T031 [US3] `apps/web/test/rates.test.ts`: `subClient: [null, 0, 41]` in `LEVELS`, a sub-client per rate in `seed`, `subClientRate` in `Fixture` and `ctxOf`; remove the `revenue_by_project` and `month_revenue` tests
- [x] T032 [P] [US3] Tests in `packages/core/test/`: `resolveRate` walks five levels and 0 stops at each; `resolveRateSource` reports `sub_client`; the export names that source; a `sub_client` invoice line shows its own rate
- [x] T033 [US3] `subClientRate` and `'sub_client'` in `packages/core/src/rates.ts`; pass it wherever a `RateContext` is built: `invoice.ts`, `schedule.ts`, `export.ts`, `live-draft.ts`, `import/preview.ts`; `rateSource` in `packages/schema/src/invoicing.ts`
- [x] T034 [US3] Migration `supabase/migrations/<ts>_sub_client_rate.sql`: drop and re-create `resolve_rate` with `p_sub_client_rate` third, with its grants; re-create `resolve_entry_rate`, `unbilled_by_client`, `revenue_by_client`, `revenue_by_day` joining `sub_clients`; drop `month_revenue` and `revenue_by_project`; update `supabase/seed.sql`
- [x] T035 [US3] Each entry's `subClientRate` in `apps/web/src/lib/drafts.ts` and `apps/web/src/lib/stats.ts`; `rateOf` in `apps/web/src/mocks/derive.ts`
- [x] T036 [US3] Hourly rate on `apps/web/src/components/sub-client-dialog.tsx` with the hint "Blank bills at {client}'s {rate}."; the band's rate line and "from sub-client" in `client-list.tsx` and `project-rate.tsx`; the project dialog's hint "Defaults to the sub-client's rate."; stories `SubClientRate` and `SubClientRateZero` in `client-list.stories.tsx`

## Phase 5: Polish

- [x] T037 [P] Docs: the sub-client line in `docs/positioning.md`; the table, chain and rollups in `docs/data-model.md`, without the two dropped functions; routes, grouping and export in `docs/api.md`; a "Sub-client" row in `docs/voice.md`; the color rule and picker row in `.claude/rules/web-ui.md`
- [x] T038 Verify: `pnpm typecheck`, `pnpm lint`, core, web, rls, ui and story suites, the Mac and phone tests; walk [quickstart.md](quickstart.md) in the running app

## Dependencies

- Phase 1 blocks everything.
- US2 needs US1's table and routes, and nothing from US3.
- US3 needs US1; it can be cut whole. Without it the form has no rate
  field and no row says "from sub-client".
- T013 and T034 both re-create `revenue_by_client`; T034 builds on T013's.

## MVP

Phases 1 and 2: both known users' problem is the color.
