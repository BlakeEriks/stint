---
paths:
  - "apps/web/src/app/api/v1/invoices/**"
  - "apps/web/src/lib/drafts.ts"
  - "apps/web/src/lib/issued.ts"
  - "packages/core/src/invoice.ts"
  - "packages/core/src/payment.ts"
  - "apps/web/src/lib/invoice-pdf.tsx"
  - "apps/web/src/lib/invoice-templates/**"
---

## Invoicing

Line-item construction lives in `packages/core/src/invoice.ts` — pure, so the
preview a user approves and the invoice that issues are built by identical
code. Routes in `apps/web/src/app/api/v1/invoices/`. Their loaders split
along the draft/issued line, and read rows through `rows.ts` like everything
else: `apps/web/src/lib/drafts.ts` reads live data to price a draft, and
`apps/web/src/lib/issued.ts` prints a non-draft from its `invoices` row and
line items alone, so a live lookup for what it prints is out of place. Its one
other read, `entitlement()`, decides only whether the PDF opens.
`formatCurrency` and `formatHours` are in core for the same reason: the
preview and the PDF render one number one way.

**An invalid `tz` is rejected rather than swallowed here.** The period is local
dates, so the zone decides which entries are billed: the account's billing
zone (`billingZone`), with `tz` only the fallback for an account that has
none. Preview, generation,
`GET /invoices`, `GET /invoices/:id`, `/pdf`, `/status` and `/work` return
422 for one, the reads included, since each prices a draft. An omitted one defaults
to UTC only on an account with no `billingTimeZone`, and sending a draft with no zone at all refuses.

### Rules that must not regress

- **The rate is always part of the grouping key.** Two entries with the same
  task name but different rates must never merge — the line would misstate
  what the client is charged.
- **A line bills the hours it prints.** Each entry's hours round to two
  decimals, a line's quantity is the sum of those, and `amount = quantity ×
  unit price`, to the cent. 3 × 20 min is 0.99 h and $99.00, on one line or
  three: the arithmetic a client checks on the page is the arithmetic that
  produced it, and the total never moves with the grouping. Every rollup
  prices the same per-entry hours (`00000000000028_bill_printed_hours.sql`).
- **A draft is the user's choices and the work it holds; its lines are
  priced on read, and it bills its work only when sent.** Building it
  (`create_invoice`, `update_draft`, `hold_draft_work`) holds work through
  `draft_id`; nothing else does, so work logged later joins only when the
  owner adds it. Every read goes through `deriveDraft()` and writes nothing;
  only `sendDraft()` (`send_draft`) writes its lines, claims its work and
  dates it. An issued invoice's lines are never recomputed: re-downloading a
  year later must produce the same document.
- **Only drafts can be marked sent or deleted.** The user sends the PDF;
  `PATCH /invoices/:id/status` records it.
- **Voiding releases entries and expenses; it does not remove the number.**
  Numbering stays gapless. Deleting a draft lets go of the work it held.
- Running timers, non-billable entries, and already-invoiced entries never
  reach an invoice.

### No email to a client

**Stint never emails a client.** Invoices are downloaded and sent by the user from
their own address; `PATCH /invoices/:id/status` records that it went out.
`docs/positioning.md` says why, and it is not a gap to fill.

### Payment details

**Bank details render on the invoice PDF, never in an email body**, and the
placement is not a user preference. Rendering identically on every invoice is
what makes a *change* visible, which is what fraud-prevention guidance tells
payers to challenge.

`docs/data-model.md` has the `payment_profiles` shape, the US-first field
order and the resolution chain.

- **Invoices freeze the rendered snapshot** into `payment_details` (JSONB) at
  generation, and sending keeps that choice. Editing a profile
  never alters an issued invoice.
- `buildPaymentDetails` in `packages/core/src/payment.ts` drops unset fields
  entirely — never render an empty label, and never an empty section header.
- The PDF payment block is `wrap={false}`: a stranded "Payment" header with
  the account numbers overleaf is the one page break that actually harms the
  reader.

### PDF and the test runner

JSX lives only in `invoice-pdf.tsx` and the template modules it imports from
`lib/invoice-templates/`; routes import `renderInvoicePdf`
**dynamically** so the handlers stay loadable by the type-stripping test
runner. `test/loader.mjs` transforms `.tsx` through the SWC binary Next ships.

Route tests run with `--test-concurrency=1`: the test files share one database
and truncate tables in `beforeEach`, so parallel files clobber each other.

### RLS

`pnpm test:rls` is a **separate script against a separate database**, because
the route tests disable RLS on theirs. **Do not add `rls.test.ts` to the
`test` glob** — pointed at the RLS-disabled database it would pass while
proving nothing.

`docs/data-model.md` has how the suite makes the policies run and why it
cannot pass vacuously.
