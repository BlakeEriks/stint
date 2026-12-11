---
paths:
  - "apps/web/src/**/*.tsx"
  - "apps/web/src/**/*.css"
  - "packages/design-tokens/src/**"
---

## Web UI

Tailwind 4. Semantic tokens are registered in `@theme` by the token
generator, so `bg-surface-base`, `text-muted`, `border-edge-subtle`,
`text-on-accent` are real utilities and a hardcoded hex has nothing to hide
behind.

**A color a component needs is a token, never mixed at the call site.** No
hex, and no alpha modifier on a semantic token — `bg-danger/12` is a
one-off that exists in one file, has no light-mode counterpart, and cannot be
found by anyone auditing the palette. Need a tint? Add it to `tokens.json` and
run `pnpm tokens`. `accent-muted`, `warning-muted` and `danger-muted` are the
tinted surfaces, each a near-ground tint on its own hue:

| token | dark | light |
|---|---|---|
| `accent-muted` | L 0.299 / C 0.060 | L 0.936 / C 0.031 |
| `warning-muted` | L 0.282 / C 0.047 | L 0.944 / C 0.018 |
| `danger-muted` | L 0.298 / C 0.061 | L 0.956 / C 0.022 |

Dark holds one pair of numbers for accent and danger; light tunes each
against the card it sits on, so a third is tuned the same way rather than
copied. Opacity is for
*elevation* —
overlays, scrims, a disabled control — not for deriving a color that should
have a name.

**Two things that bite here:**

1. **Tailwind parses `text-`/`bg-`/`border-` as the utility prefix**, so a
   token named `text-muted` must register as `--color-muted` or no utility is
   generated. The generator strips those prefixes: `bg-*` → `surface-*`,
   `border-*` → `edge-*`, `text-*` → bare. Check `dist/tokens.css` for the
   real names rather than guessing from the token file.
2. **`@theme inline` resolves `var()` at its own position**, so it is emitted
   last, after the light/dark blocks. Moving it earlier silently freezes every
   utility to the light palette.

The app is dark-first: `prefers-color-scheme: light` only applies under an
explicit `[data-theme="light"]`, so an un-stamped viewer gets the dark theme
the palette was derived for. The System theme follows the OS by stamping
`light` or `dark` from script (`apps/web/src/lib/theme-script.ts`), never
through the CSS.

Import the token CSS by **relative path**, not the package export — Tailwind
does not follow package specifiers when collecting `@theme` values.

### Visual conventions

These are the house defaults, not law. A design may change one when the
change reads better; update the line here in the same PR. The only enforced
color fact is text on the accent (`--text-on-accent`, `tokens:validate`).

- **Green is the one hue, and the step says the tense.** `timer-running`
  marks what is live, and `accent-default` the action a screen exists to
  complete, or an inbox card's prompt to bill — one hex in dark, a rung apart in light, where paper gives the
  timer no glow to tell it from the button. `success`, a ramp step off the
  timer, reports what has already happened: paid, saved. Test any green by
  asking whether a user could say in one phrase what it means there.
- **Weight tracks how often an action is taken**, not how much damage it can
  do. Filled red is for the step that destroys, never the step that asks.
  Focus rings are neutral.
- **Depth rises toward what is read**, in four planes: `bg-surface-recessed`,
  `bg-surface-base`, `bg-surface-primary`, `bg-surface-elevated`. A card is
  never darker than the surface under it. Adjacent surfaces are judged by
  OKLCH ΔL; the numbers come from the generators in
  `docs/design/deriving-color.md`, never a hand-edited hex.
- **Color belongs to the client, or to its sub-client when the project has
  one**, through `useProjectColors()`. Internal work gets none.
- **A home card ships only with a number the user can't work out in their
  head, or a row they can act on.**
- **Motion reports a change; it never announces one**, except the toast's
  entrance, which a message nobody asked for needs to be seen. Every duration
  honors `prefers-reduced-motion` except the toast's time-left bar: it is the
  toast's clock and moves nothing else, and stopping it would leave the toast
  open forever.
- **The mark's bounds are always `--mark` green; its letters take one text
  color**: `text-strong` in the app header, `text-muted` where it recedes. The invoice PDF and the macOS status item carry none.

### Typography comes from the scale

**A component names a role (`type-amount`), never assembles one
(`font-mono text-[15px]`).** Each role in `tokens.json` under `type.scale`
generates a Tailwind `@utility` carrying family, size, weight, tracking, case
and tabular-nums together, so half a role cannot be applied. Color stays
separate: a role says how text is set, not what it means.

Need something the scale lacks? Add a role, with a reason — `pnpm check:type`
runs in CI and rejects anything off it. A typo'd role compiles to **no CSS, no
warning, exit 0**, which is why it is a check rather than a convention.

`Foundations/Type` in Storybook sets every role in itself.

### Storybook is the design surface

A screen's look is picked in `/design-review`, before planning; from then
on it is built, reviewed and specified as stories: `pnpm --filter
@stint/web storybook`. Every screen has a `*.stories.tsx` beside its
component, as do the parts and primitives worth seeing alone, rendering the
real component against the in-memory `/api/v1` in `src/mocks/`. A new screen
or state is a story first, built to the pick in the spec's `## Design`.
`docs/local-dev.md` has the commands.

A story renders the real component, never a copy. A state it needs comes
from the account (`parameters.db`, `account((db) => …)`), one failing
handler (`failing('stats')`) or one that never answers
(`stalled('deleteInvoice')`, or `stalled('signOut')` for the Supabase
sign-out), not from props the app never passes.

### Layout

Header, rail, content column, dock, timer bar — `Screens/Frame` shows each
arrangement, from the phone's nav strip to the `2xl` card.

Two things that govern code rather than this frame:

**`(app)/error.tsx` is nested inside the group on purpose**, so a failing
screen replaces the content column and the running timer keeps counting. Do
not move it to the root; `e2e/error-boundary.spec.ts` fails if you do.

**`Page` owns the content column**, so no screen sets its own width. It pads
by the 18px `INSET`; `flush` is for a screen whose regions carry the inset
themselves (Home, the calendar), so it is never doubled. `wide` is for a
screen that needs the room (Home), not a preference.
`workspace` is for a screen that is a tool rather than a page to read (New
invoice, the calendar): it drops the measure and takes the column's width.
**No screen folds the dock.** At `xl` the user folds it to a 44px strip
(`DockStrip`) and unfolds it, and the choice holds on every screen
(`setDockFolded`). Below `xl` the dock is a band under the content and stays.
`DetailPage`'s `letter` is for a screen whose content is a printed page
(New invoice): one centered column, 816px at most, a US letter's width.
The card keeps its size, so the frame never jolts between screens. The page
title is the frame's: `Page`'s `title` and `actions` draw `TitleBar`, fixed
above the scroller at `xl`, pinned from `sm`, scrolling with the page on a
phone, `type-title`, once. Clients, Invoices and Settings are on it.
`DetailPage` (an invoice, New invoice, Import) and the error screen keep
their own heading.

**Nothing inside the panel is a card.** The panel is the one surface; a
region is space and a rule (`border-edge-subtle`, stopping at the inset), and
a record is a plain row. The one exception is the invoice as printed: the
sheet of paper in `InvoicePreviewCard`, on New invoice and an invoice's page,
and the chosen template's first printed page, large, in `TemplateChooser`.

**A region that scrolls itself takes focus, only where it scrolls:** its
`tabIndex` is `useScrollerFocus()` (`apps/web/src/lib/client/use-scroller-focus.ts`).

### Components

Reach for what exists before writing a div — every screen is these pieces in
a different order, and the ones that drifted were rebuilt:

| Need | Use |
|---|---|
| The content column | `Page`, `DetailPage` |
| A list's loading, failure and empty states | `Listing` |
| A titled region with its own save state | `Section` + `useAutosave` + `SaveIndicator` |
| A labeled control | `Field`, `Input`, `inputClass`, `textareaClass`; on a signed-out page, `elevatedInputClass` |
| What a form still lacks, shown on Save | `useMissing()` (`lib/client/use-missing.ts`) into `Field`'s `error` |
| Any action | `Button`, sized and varied by the tables in `ui/button.tsx` |
| A destructive action in a dialog's footer | `ConfirmAction` |
| A press that takes many records at once and can't come back: Mark sent, Void, Delete draft | `AskFirst` (a button and its `ConfirmDialog`); `ConfirmDialog` alone when something else opens it |
| A notice about the screen, above it: a condition to see to, or an error | `Notice` |
| An invoice's status | `StatusBadge` in a list; on its page, the line under the amount |
| Money, dates, durations | `Money`, `formatCurrency`, `shortDate`, `monthDay` — never `toLocaleString` at the call site |
| A client's color | `useProjectColors()`, `Swatch` |
| A rate, with its source | `ProjectRate` |
| A key to press | `Kbd` |
| A short choice in a section's heading row | `SegmentedControl` |

A choice in a form or dialog field is a `Select`; one too long to scan, such
as a time zone, is a `Combobox` (`ui/combobox.tsx`), which searches; a row
carrying a swatch, a second line or an `Add…` item is a `DropdownMenu`. Put
a component in `components/` when a second screen needs it, not in
anticipation of one.

**Conventions every screen keeps:**

- **Save stays enabled while a form is incomplete**, because a disabled
  button can't say what it waits for. Pressing it marks each missing field
  at its `Field` and focuses the first (`useMissing()`); the form sets
  `noValidate`, since the browser's bubble never reaches a phone. Save is
  disabled only while its save is pending.
- **A render that reads the request or the clock sits behind `Suspense`**,
  or `next build` fails while `next dev` passes: Cache Components
  (`next.config.ts`) prerenders every page. That is awaiting `params` or
  `searchParams`, `useSearchParams`, and `usePathname`. A render the
  prerender reaches, before any query answers, reads the clock through
  `useNow()`; one behind a query gate may call `appNow()`.
- **User-visible text follows `docs/voice.md`.**
- **Every action carries a visible label.** Five exceptions, each named for
  a screen reader: a destructive first step, a dense repeating row, a phone
  action row whose secondary actions drop to icons (an invoice's Edit and
  Download PDF), the dock's
  fold and unfold buttons, the strip being 44px by design, and
  `KeyboardAdd`, the "+" that shows only on keyboard focus because a pointer
  draws on the grid. A glyph is always `aria-hidden`. An `aria-label` holds
  the visible text, in order, so saying what is on screen presses it (WCAG 2.5.3): `Mark paid, STINT-0001`.
- **A destructive action is quiet until it is the confirm**: a ghost in
  `text-danger`, then `destructive` naming what goes. On an invoice's page
  the first step is a `text-muted` ghost with its word (Delete, Void), since
  an icon alone didn't read as Void.
  Destructive means it removes something saved; dropping a line from a form
  not yet submitted (a charge on a new invoice) acts at once.
  In a dialog footer the first step is a trash icon alone, pushed away with
  `mr-auto`, and the confirm takes its place. A modal confirm (`ConfirmDialog`)
  is for what takes many records at once and can't come back, and says what
  changes, with the figures: Mark sent locks a draft's entries, Void and
  Delete draft release them, and Delete account. Leaving the invoice form
  with changes asks in one too, with Discard (Discard changes, editing a
  draft) as its secondary action, since
  a draft is saved only when asked (Constitution I). A press that can be
  taken back doesn't confirm.
- **A dialog's or form's actions run secondary, Cancel, Save**: Save
  (`accent`) at the bottom right, Cancel beside it, and a secondary action
  (Archive, Delete) pushed to the far left with `mr-auto`.
- **A row that opens an editor is itself the button**: the whole row
  highlights on hover, and a faint pencil at its end says so where there is
  no hover. An `sr-only` `Edit` before its text names it.
- **A pressable row highlights with room around its text**, whatever the
  press does: a rounded, padded highlight that bleeds past the column so the
  text stays in line with the rest of it (`rowButton` and `rowBleed` in
  `components/row-button.ts`).
- **On the invoice sheet every box bleeds alike**: a highlight, a dashed box
  or a typed field reaches 8px past its text sideways and 6px above and
  below, inside a plain cell the grid places (`bleed()` and `dashedBleed()`
  in `invoice-preview-card.tsx`). The box is never the grid's item, so the
  columns divide alike on every row; a column of boxes keeps `STACK`'s gap
  and a row of them `ADD_ROW`'s. The `SheetAligned` story measures it.
- **A failure renders beside the thing that failed**, and a failed load is
  neutral, never red — it is a condition, and the answer is to try again.
- **Home's empty Today grid has no empty-state line** once the account
  holds an entry: the grid itself is the instruction. Before the first,
  Home asks for it over the blurred cards.
- **Archive, never delete**, wherever invoices or entries reference the
  record.
- **A picker row is swatch, name, then the client muted**, or the
  sub-client in the client's place. Internal work gets
  no client text and no color; the absence is the answer.

`components/ui/` holds **vendored shadcn**, rewritten to our tokens at install
by `apps/web/scripts/shadcn-detox.mjs`, and `Kbd`, a keycap shadcn lacks. A
primitive written by hand otherwise goes in `components/`, where
`apps/web/scripts/check-type-roles.mjs` sees it. shadcn's palette names are
not defined in `@theme`: two collide with ours and mean the opposite — its `bg-primary` is
the action color (ours is neutral gray), its `bg-accent` is hover gray (ours
is the neon green).

To add one: `pnpm dlx shadcn@latest add <name>`, then
`node scripts/shadcn-detox.mjs 'src/components/ui/<name>.tsx'`, then read the
diff. Add any unmapped name to `MAP` rather than hand-editing the file.

**`pnpm detox` in CI is the only enforcement.** Tailwind 4 drops an unknown
utility with no warning and exit 0, so a surviving `bg-primary` renders our
gray on a primary button and the build still passes.

The converter also rewrites what the check cannot see: `bg-black/50` →
`bg-overlay`, `shadow-lg`/`shadow-md` → our elevation tokens, and a floating
panel's `bg-background` → `bg-surface-elevated` (shadcn means "the app
surface"; ours is the recessed ground, so a dialog left on it would sit
*below* the page it floats over).

It is **one pass over an alternation**, not sequential `replaceAll` —
cascading turned `bg-primary` into `bg-surface-hover-default` when a later
rule matched its own output.

Radix supplies dialog/dropdown/popover behavior: arrow keys, typeahead,
roving tabindex and focus-return.

### Time is local wall-clock; the API is UTC

**Never step days or weeks with `+ 86_400_000`.** Use `startOfLocalDayOffset`:
a week containing a DST transition is 167 or 169 hours, so fixed-millisecond
arithmetic mis-buckets the entries at its edges. The inverse math is
`packages/core/src/grid.ts`, and every function takes the column's real span
rather than 24 hours.

The same rule governs the entry dialog, whose inputs are local wall-clock:
`toInstant` corrects by the offset the guess lands in, so it is DST-correct at
the target instant.

### Queries

**Cache keys come from `packages/client/src/query-keys.ts`, never written inline**, so
one shape per query is what an invalidation can match. Anything that changes a
time entry calls `invalidateEntryData()` — summary, entries, stats and
calendar all read those rows, and refreshing a subset makes two screens
disagree about the same work. A read the write's answer included
(`include`) counts as refreshed, so it is skipped.

**A query renders through `Listing`**, which owns loading, failure and empty,
so no screen writes those branches. A grid is the exception to empty: an
empty day still draws its grid, the only place a pointer adds an entry, so
the calendar writes its own empty line beside it.

**A region paints once, with all its data.** Hand `Listing` every query the
region draws, as a tuple, and nothing of it renders until all have answered;
never a `?? []` standing in for one still on its way, which is how a bar draws
gray and then turns a client's color. Its only loading state is `Loader`, the
one quiet word. A query a nested part runs is started by the region too, so it
is cached by the first frame past the gate. A query the region only shows
if it answers goes in `also`: waited for, but its failure never blanks the
region. A page's title, primary action and tabs are its frame and paint at
once; a figure in its header waits with the content (`useLoaded`), never a
0 that changes.

**`TaskSuggest` is the exception, deliberately** — its query renders nothing
while loading and nothing on failure. A suggestion is an accelerator nobody
asked for, so a spinner or a failure panel flashing over the timer bar reports
a problem the user was not waiting on, in front of the field they are typing
into. Absent, the list is simply not offered and the field still works. Do not
"fix" it back to `Listing`.

### Invoices

**Preview and generation must agree.** Any change to what would be billed
clears the approved preview and disables Save draft. Tested, and the test was
verified to fail when the invalidation is removed.

**Any entry with an `invoiceId` is locked**: a draft only holds its work
(`draft_id`, which locks nothing) and bills it when sent, so only an issued
invoice sets one.
