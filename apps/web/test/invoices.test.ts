/**
 * Integration tests for the invoicing routes.
 *
 * Same approach as routes.test.ts: the REAL handlers against a REAL Postgres
 * with the real migrations, so gapless numbering, the immutability trigger
 * and rate resolution are genuinely exercised.
 */
import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { refusals } from '@stint/core';
import { makeDb } from './shim.mjs';
import { fill } from './fill.ts';
import { pdfText } from './pdf-text.ts';

const USER = '11111111-1111-1111-1111-111111111111';
const CLIENT = 'cc000000-0000-4000-8000-000000000001';
const PROJECT = 'bb000000-0000-4000-8000-000000000001';

let pool: pg.Pool;
(globalThis as any).__TEST_DB__ = null;

before(async () => {
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query(
    `insert into auth.users (id,email) values ($1,'me@test') on conflict do nothing`,
    [USER],
  );
});

after(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('delete from subscriptions');
  // Billing starts unconfigured, as every deploy does; `configureBilling()`
  // turns it on per test.
  for (const k of STRIPE_ENV) delete process.env[k];
  await pool.query('update expenses set invoice_id = null');
  await pool.query('delete from expenses');
  await pool.query('update time_entries set invoice_id = null');
  await pool.query('delete from time_entries');
  await pool.query('delete from invoices');
  await pool.query('delete from projects');
  await pool.query('delete from sub_clients');
  await pool.query('update clients set payment_profile_id = null');
  await pool.query('delete from payment_profiles');
  await pool.query('delete from clients');
  await pool.query(
    `update user_settings set default_hourly_rate=100, currency='USD',
     invoice_number_prefix='INV-', next_invoice_number=1,
     payment_terms_days=30, legacy_payment_terms=null, business_name='Sam Rivera',
     business_email='sam@test', invoice_template='standard',
     billing_time_zone=null
     where user_id=$1`,
    [USER],
  );
  await pool.query(
    `insert into clients (id,user_id,name,email,hourly_rate,tax_rate)
     values ($1,$2,'Northwind','ap@northwind.test',150,null)`,
    [CLIENT, USER],
  );
  await pool.query(
    `insert into projects (id,user_id,client_id,name,hourly_rate)
     values ($1,$2,$3,'Lifecycle',null)`,
    [PROJECT, USER, CLIENT],
  );
  (globalThis as any).__TEST_DB__ = makeDb(pool, USER);
});

const req = (url: string, body?: unknown, method = 'GET') =>
  new Request(`http://t${url}`, {
    method: body !== undefined ? (method === 'GET' ? 'POST' : method) : method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

const json = async (r: Response) => ({
  status: r.status,
  body: r.status === 204 ? null : await r.json(),
});

/** Marks an invoice sent, which is when a draft claims its work. */
async function send(id: string) {
  const { PATCH } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  const res = await json(
    await PATCH(req('/s?tz=UTC', { status: 'sent' }, 'PATCH'), {
      params: Promise.resolve({ id }),
    }),
  );
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

/** Seeds a completed, billable entry. */
async function seedEntry(opts: {
  id: string;
  task?: string;
  start?: string;
  hours?: number;
  billable?: boolean;
  rateOverride?: number | null;
}) {
  const start = opts.start ?? '2026-09-10T09:00:00Z';
  const end = new Date(
    new Date(start).getTime() + (opts.hours ?? 1) * 3600_000,
  );
  await pool.query(
    `insert into time_entries (id,user_id,project_id,task_name,started_at,ended_at,is_billable,rate_override)
     values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      opts.id,
      USER,
      PROJECT,
      opts.task ?? 'Work',
      start,
      end.toISOString(),
      opts.billable ?? true,
      opts.rateOverride ?? null,
    ],
  );
}

const STRIPE_ENV = [
  'STRIPE_SECRET_KEY',
  'STRIPE_PRICE_ID',
  'STRIPE_WEBHOOK_SECRET',
  'BILLING_LIVE',
] as const;

const PERIOD = { periodStart: '2026-09-01', periodEnd: '2026-09-30' };
const E = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;

// ── preview ────────────────────────────────────────────────────────
test('preview resolves rates and has no side effects', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await seedEntry({ id: E(1), task: 'Design', hours: 2 });

  const res = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.lineItems.length, 1);
  assert.equal(
    res.body.lineItems[0].unitPrice,
    150,
    'falls back to the client rate',
  );
  assert.equal(res.body.lineItems[0].rateSource, 'client');
  assert.equal(res.body.subtotal, 300);
  assert.equal(res.body.total, 300);

  const { rows } = await pool.query('select count(*)::int n from invoices');
  assert.equal(rows[0].n, 0, 'no invoice was created');
  const { rows: seq } = await pool.query(
    'select next_invoice_number n from user_settings where user_id=$1',
    [USER],
  );
  assert.equal(seq[0].n, 1, 'no number was consumed');
});

test('preview names the entries that overlap each other or billed time', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  const inv = 'ff000000-0000-4000-8000-00000000000b';
  await pool.query(
    `insert into invoices (id,user_id,client_id,invoice_number,sequence_no,status)
     values ($1,$2,$3,'INV-0001',1,'sent')`,
    [inv, USER, CLIENT],
  );
  // Billed 9-10, then 9:30-10:30 added: half an hour about to bill twice.
  await seedEntry({ id: E(1), start: '2026-09-10T09:00:00Z' });
  await pool.query('update time_entries set invoice_id=$1 where id=$2', [
    inv,
    E(1),
  ]);
  await seedEntry({ id: E(2), start: '2026-09-10T09:30:00Z' });
  // Two unbilled entries sharing half an hour with each other.
  await seedEntry({ id: E(3), start: '2026-09-11T09:00:00Z' });
  await seedEntry({ id: E(4), start: '2026-09-11T09:30:00Z' });
  // Clear of everything.
  await seedEntry({ id: E(5), start: '2026-09-12T09:00:00Z' });

  const res = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 200);
  assert.deepEqual([...res.body.overlappingEntryIds].sort(), [
    E(2),
    E(3),
    E(4),
  ]);
});

/* Work stranded between two invoices is billed by neither unless the next
   says so. */
test('preview offers the work after the last invoice and before the period, and Include bills it', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const [sent, voided] = [
    'ff000000-0000-4000-8000-00000000000c',
    'ff000000-0000-4000-8000-00000000000d',
  ];
  await pool.query(
    `insert into invoices (id,user_id,client_id,invoice_number,sequence_no,status,period_start,period_end)
     values ($1,$3,$4,'INV-0900',900,'sent','2026-09-01','2026-09-29'),
            ($2,$3,$4,'INV-0901',901,'sent','2026-09-01','2026-09-30')`,
    [sent, voided, USER, CLIENT],
  );
  await pool.query(`update invoices set status='void' where id=$1`, [voided]);
  await seedEntry({ id: E(1), start: '2026-09-30T15:00:00Z' });
  await seedEntry({ id: E(2), start: '2026-09-30T17:00:00Z', billable: false });
  await seedEntry({ id: E(3), start: '2026-10-05T15:00:00Z' });
  const october = { periodStart: '2026-10-01', periodEnd: '2026-10-31' };
  const earlier = async (draftId?: string) =>
    (
      await json(
        await preview(
          req('/invoices/preview', { clientId: CLIENT, ...october, draftId }),
        ),
      )
    ).body.earlierWork;

  assert.deepEqual(await earlier(), {
    entryCount: 1,
    from: '2026-09-30',
    to: '2026-09-30',
  });

  // Include: the period starts on the earlier work's date.
  const res = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...october,
        periodStart: '2026-09-30',
      }),
    ),
  );
  assert.equal(res.status, 201, JSON.stringify(res.body));
  // Editing that draft over October: it neither ends the look-back nor hides
  // the entry it holds, which it would let go of if saved so.
  assert.equal(await earlier(), null);
  assert.deepEqual(await earlier(res.body.id), {
    entryCount: 1,
    from: '2026-09-30',
    to: '2026-09-30',
  });
  await send(res.body.id);
  const { rows } = await pool.query(
    'select invoice_id from time_entries where id=$1',
    [E(1)],
  );
  assert.equal(rows[0].invoice_id, res.body.id);
});

/* A period another draft holds prints no hours; the preview says which
   draft has them, so the empty page isn't read as lost work. */
test('preview names the draft holding the period’s work, but not the draft edited', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), start: '2026-09-10T09:00:00Z' });
  await seedEntry({ id: E(2), start: '2026-09-11T09:00:00Z' });
  // Held too, but it would bill nothing here.
  await seedEntry({ id: E(3), start: '2026-09-12T09:00:00Z', billable: false });
  const draft = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  const held = async (draftId?: string) =>
    (
      await json(
        await preview(
          req('/invoices/preview', { clientId: CLIENT, ...PERIOD, draftId }),
        ),
      )
    ).body.heldWork;

  assert.deepEqual(await held(), {
    entryCount: 2,
    drafts: [
      {
        id: draft.body.id,
        invoiceNumber: draft.body.invoiceNumber,
        entryCount: 2,
      },
    ],
  });
  assert.equal(await held(draft.body.id), null);
});

/* The period is local dates, and the entries are instants. With a UTC window
   these two sit outside a September period for a New York user even though
   both were worked in September on the clock the user read — the late one
   is 2026-10-01T00:00Z, the early one 2026-08-31T23:00Z.

   The failure was silent: the entry stayed unbilled, the preview agreed with
   the invoice, and nothing said an hour had gone missing. */
test('the period window is resolved in the caller timezone, not UTC', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  // 20:00 on the last day of the period, New York.
  await seedEntry({ id: E(1), task: 'Late', start: '2026-10-01T00:00:00Z' });
  // 19:00 the evening BEFORE the period starts, New York — must stay out.
  await seedEntry({ id: E(2), task: 'Early', start: '2026-08-31T23:00:00Z' });

  const res = await json(
    await preview(
      req('/invoices/preview', {
        clientId: CLIENT,
        ...PERIOD,
        tz: 'America/New_York',
        groupingMode: 'entry',
      }),
    ),
  );

  assert.equal(res.status, 200);
  const tasks = res.body.lineItems.map(
    (li: { description: string }) => li.description,
  );
  assert.deepEqual(tasks, ['Late'], 'includes the local-September entry only');
  assert.equal(res.body.entryCount, 1);
});

test('preview reports unrated entries instead of billing them at zero', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await pool.query('update clients set hourly_rate=null where id=$1', [CLIENT]);
  await pool.query(
    'update user_settings set default_hourly_rate=null where user_id=$1',
    [USER],
  );
  await seedEntry({ id: E(1) });

  const res = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.unratedEntryIds, [E(1)]);
  assert.equal(res.body.lineItems.length, 0);
});

test('generation leaves a running timer unbilled, though Unbilled counts it', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), hours: 1 });
  await pool.query(
    `insert into time_entries (id,user_id,project_id,task_name,started_at,ended_at)
     values ($1,$2,$3,'Running','2026-09-15T09:00:00Z',null)`,
    [E(2), USER, PROJECT],
  );

  const res = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 201);
  assert.equal(res.body.entryCount, 1);
  const { rows } = await pool.query(
    'select invoice_id from time_entries where id=$1',
    [E(2)],
  );
  assert.equal(rows[0].invoice_id, null);
});

/* The business name and email head every invoice; one without them is a
   document with no sender. New invoice disables Generate too, but the
   server is the rule (Constitution III). */
test('generation refuses without a business name or email, and writes nothing', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), hours: 1 });

  for (const [name, email] of [
    [null, 'sam@test'],
    ['  ', 'sam@test'],
    ['Sam Rivera', null],
  ]) {
    await pool.query(
      'update user_settings set business_name=$2, business_email=$3 where user_id=$1',
      [USER, name, email],
    );
    const res = await json(
      await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
    );
    assert.equal(res.status, 422, `${name} / ${email}`);
    assert.equal(res.body.code, 'VALIDATION_FAILED');
  }

  const { rows } = await pool.query(
    'select count(*)::int n, (select next_invoice_number from user_settings where user_id=$1) next from invoices',
    [USER],
  );
  assert.equal(rows[0].n, 0, 'no invoice was created');
  assert.equal(rows[0].next, 1, 'and no number was spent');
});

test('preview rejects an inverted period', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  const res = await json(
    await preview(
      req('/invoices/preview', {
        clientId: CLIENT,
        periodStart: '2026-09-30',
        periodEnd: '2026-09-01',
      }),
    ),
  );
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'INVALID_PERIOD');
});

/* The zone decides which entries land on the invoice, so a typo cannot be
   coerced to UTC — that would move the period boundary by hours and bill the
   wrong work. It used to reach `Intl` and 500. */
test('an invalid timezone is rejected on both preview and generation', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const body = { clientId: CLIENT, ...PERIOD, tz: 'Mars/Olympus_Mons' };

  for (const route of [preview, create]) {
    const res = await json(await route(req('/invoices', body)));
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'VALIDATION_FAILED');
  }
});

// ── generation ─────────────────────────────────────────────────────
/* The same boundary the preview test covers, on the route that actually
   bills: a preview honoring `tz` while generation did not would issue an
   invoice the user never approved. */
test('generation resolves the period in the caller timezone too', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  // 20:00 on the last day of the period, New York.
  await seedEntry({ id: E(1), task: 'Late', start: '2026-10-01T00:00:00Z' });
  // 19:00 the evening BEFORE it starts — must stay out.
  await seedEntry({ id: E(2), task: 'Early', start: '2026-08-31T23:00:00Z' });

  const res = await json(
    await create(
      req('/invoices', { clientId: CLIENT, ...PERIOD, tz: 'America/New_York' }),
    ),
  );
  assert.equal(res.status, 201);
  assert.equal(res.body.entryCount, 1);
  assert.deepEqual(
    res.body.lineItems.map((li: { description: string }) => li.description),
    ['Late'],
  );

  const { rows } = await pool.query(
    'select invoice_id from time_entries where id=$1',
    [E(2)],
  );
  assert.equal(rows[0].invoice_id, null, 'the August entry stays unbilled');
});

// ── charges that are not time ───────────────────────────────────────
test('an invoice of one charge and no time generates', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  // No entries at all: a deposit taken before any work is done.
  const res = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        manualLines: [{ description: 'Project deposit', amount: 2400 }],
      }),
    ),
  );

  assert.equal(res.status, 201, 'generation does not require time');
  assert.equal(res.body.total, 2400);
  assert.equal(res.body.entryCount, 0);

  const { rows } = await pool.query(
    'select description, unit, quantity, unit_price, amount from invoice_line_items where invoice_id=$1',
    [res.body.id],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].description, 'Project deposit');
  assert.equal(rows[0].unit, 'fixed');
  assert.equal(Number(rows[0].quantity), 1);
  assert.equal(Number(rows[0].amount), 2400);
});

test('a charge is billed alongside time, after it', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), task: 'Design', hours: 2 });

  const res = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        manualLines: [{ description: 'Stock photos', amount: 49 }],
      }),
    ),
  );

  assert.equal(res.status, 201);
  assert.deepEqual(
    res.body.lineItems.map((li: { description: string }) => li.description),
    ['Design', 'Stock photos'],
    'the charge follows the work',
  );
  assert.equal(res.body.total, 349, '2h at 150 plus the charge');

  const sent = await send(res.body.id);
  assert.equal(sent.total, 349);
  const { rows } = await pool.query(
    'select description from invoice_line_items where invoice_id=$1 order by sort_order',
    [res.body.id],
  );
  assert.deepEqual(
    rows.map((r) => r.description),
    ['Design', 'Stock photos'],
  );
});

test('a charge cannot be blank or negative', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');

  for (const bad of [
    { description: '', amount: 100 },
    { description: '   ', amount: 100 },
    { description: 'Refund', amount: -50 },
  ]) {
    const res = await json(
      await create(
        req('/invoices', { clientId: CLIENT, ...PERIOD, manualLines: [bad] }),
      ),
    );
    assert.equal(
      res.status,
      422,
      `${JSON.stringify(bad)} must be rejected at the edge`,
    );
    assert.equal(res.body.code, 'VALIDATION_FAILED');
  }
});

// ── payment terms ──────────────────────────────────────────────────
// A draft is dated as if sent now, so each of these fixes the clock.
const OCTOBER = { periodStart: '2026-10-01', periodEnd: '2026-10-31' };
async function on<T>(day: string, f: () => Promise<T>): Promise<T> {
  mock.timers.enable({ apis: ['Date'], now: new Date(`${day}T12:00:00Z`) });
  try {
    return await f();
  } finally {
    mock.timers.reset();
  }
}

test('the due date is the issue date plus the client days, else the user days', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1) });
  await seedEntry({ id: E(2), start: '2026-10-10T09:00:00Z' });
  const user = await on('2026-10-01', async () =>
    json(await create(req('/invoices', { clientId: CLIENT, ...PERIOD }))),
  );
  assert.equal(user.status, 201);
  assert.equal(user.body.dueDate, '2026-10-31');
  assert.equal(user.body.paymentTerms, 'Net 30');

  await pool.query('update clients set payment_terms_days=15 where id=$1', [
    CLIENT,
  ]);
  const own = await on('2026-11-01', async () =>
    json(await create(req('/invoices', { clientId: CLIENT, ...OCTOBER }))),
  );
  assert.equal(own.status, 201);
  assert.equal(own.body.dueDate, '2026-11-16');
  assert.equal(own.body.paymentTerms, 'Net 15');
});

test('a due date picked by hand prints its own days, and 0 is due on receipt', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1) });
  await seedEntry({ id: E(2), start: '2026-10-10T09:00:00Z' });

  const picked = await on('2026-10-01', async () =>
    json(
      await create(
        req('/invoices', {
          clientId: CLIENT,
          ...PERIOD,
          dueDate: '2026-10-21',
        }),
      ),
    ),
  );
  assert.equal(picked.body.paymentTerms, 'Net 20');

  await pool.query('update user_settings set payment_terms_days=0');
  const receipt = await on('2026-11-01', async () =>
    json(await create(req('/invoices', { clientId: CLIENT, ...OCTOBER }))),
  );
  assert.equal(receipt.body.dueDate, '2026-11-01');
  assert.equal(receipt.body.paymentTerms, 'Due on receipt');
});

test('a due date before the issue date is refused', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1) });

  const res = await on('2026-10-01', async () =>
    json(
      await create(
        req('/invoices', {
          clientId: CLIENT,
          ...PERIOD,
          dueDate: '2026-09-30',
        }),
      ),
    ),
  );
  assert.equal(res.status, 422);
  assert.equal(res.body.code, 'VALIDATION_FAILED');
  assert.equal(res.body.details.field, 'dueDate');
  const { rows } = await pool.query('select count(*)::int as n from invoices');
  assert.equal(rows[0].n, 0, 'no number taken');
});

test('a draft keeps its terms when the user days change', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: read } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  await seedEntry({ id: E(1) });
  const made = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await pool.query('update user_settings set payment_terms_days=45');
  const again = await on('2026-10-01', async () =>
    json(
      await read(req(`/invoices/${made.body.id}`), {
        params: Promise.resolve({ id: made.body.id }),
      }),
    ),
  );
  assert.equal(again.body.dueDate, '2026-10-31');
  assert.equal(again.body.paymentTerms, 'Net 30');
});

// The migration read each user's old free text once by this rule.
test('old free-text terms read as days by the rule they always had', async () => {
  const cases: [string, number | null][] = [
    ['Net 30', 30],
    ['net15', 15],
    ['NET 0', 0],
    ['2/10 Net 45', 45],
    ['Payable within 10 days', 10],
    ['Due on receipt', 0],
    ['Payable upon receipt', 0],
    // A day count wins over "receipt" in the same terms.
    ['Net 30 upon receipt', 30],
    ['Net 15 days from receipt of invoice', 15],
    // Text it cannot read, or past the cap, is the user's to check.
    ['End of month', null],
    ['Net 400', null],
    ['', null],
    [`${'9'.repeat(20_000)} day`, null],
  ];
  for (const [terms, days] of cases) {
    const { rows } = await pool.query(
      'select legacy_payment_terms_days($1) as d',
      [terms],
    );
    assert.equal(rows[0].d, days, terms.slice(0, 40));
  }
});

test('generating allocates a number and claims nothing; sending freezes the lines and claims the entries', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), task: 'Design', hours: 2 });

  const res = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 201);
  assert.equal(res.body.invoiceNumber, 'INV-0001');
  assert.equal(res.body.status, 'draft');
  assert.equal(res.body.total, 300);
  assert.equal(res.body.paymentTerms, 'Net 30', 'inherited from settings');

  const items = async () =>
    (
      await pool.query(
        'select description, unit, quantity, unit_price, amount from invoice_line_items where invoice_id=$1',
        [res.body.id],
      )
    ).rows;
  const claimed = async () =>
    (
      await pool.query('select invoice_id from time_entries where id=$1', [
        E(1),
      ])
    ).rows[0].invoice_id;
  assert.deepEqual(await items(), [], 'a draft stores no time line');
  assert.equal(await claimed(), null, 'a draft claims no entry');

  await send(res.body.id);
  const [line] = await items();
  assert.equal(
    Number(line.unit_price),
    150,
    'the rate is frozen onto the line',
  );
  assert.equal(await claimed(), res.body.id, 'sending claims the entry');
});

test('a generated invoice is immune to a later client rate change', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), hours: 2 });

  const res = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.body.total, 300);
  await send(res.body.id);

  await pool.query('update clients set hourly_rate=500 where id=$1', [CLIENT]);

  const { rows } = await pool.query('select total from invoices where id=$1', [
    res.body.id,
  ]);
  assert.equal(Number(rows[0].total), 300, 'the issued total did not move');
});

test('generation refuses when any billable entry has no rate', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await pool.query('update clients set hourly_rate=null where id=$1', [CLIENT]);
  await pool.query(
    'update user_settings set default_hourly_rate=null where user_id=$1',
    [USER],
  );
  await seedEntry({ id: E(1) });

  const res = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'NO_RATE_CONFIGURED');
  assert.deepEqual(res.body.details.unratedEntryIds, [E(1)]);

  const { rows } = await pool.query(
    'select next_invoice_number n from user_settings where user_id=$1',
    [USER],
  );
  assert.equal(rows[0].n, 1, 'a refused generation consumes no number');
});

test('a draft with nothing to bill is created, and offers no Mark sent', async () => {
  const r = await live();
  const res = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.lineItems.length, 0);

  const shown = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(res.body.id)),
  );
  assert.deepEqual(shown.body.refuses, { download: false, send: true });
});

test('sequential generations produce gapless numbers', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const numbers: string[] = [];

  for (let i = 1; i <= 3; i++) {
    await seedEntry({ id: E(i), start: `2026-09-0${i}T09:00:00Z`, hours: 1 });
    const res = await json(
      await create(
        req('/invoices', {
          clientId: CLIENT,
          periodStart: `2026-09-0${i}`,
          periodEnd: `2026-09-0${i}`,
        }),
      ),
    );
    assert.equal(res.status, 201);
    numbers.push(res.body.invoiceNumber);
  }

  assert.deepEqual(numbers, ['INV-0001', 'INV-0002', 'INV-0003']);
});

test('entries billed on a DRAFT invoice stay editable', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), hours: 1 });
  await create(req('/invoices', { clientId: CLIENT, ...PERIOD }));

  await pool.query('update time_entries set task_name=$1 where id=$2', [
    'Edited',
    E(1),
  ]);
  const { rows } = await pool.query(
    'select task_name from time_entries where id=$1',
    [E(1)],
  );
  assert.equal(rows[0].task_name, 'Edited');
});

test('tax from the client flows onto the invoice', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await pool.query('update clients set tax_rate=20 where id=$1', [CLIENT]);
  await seedEntry({ id: E(1), hours: 2 });

  const res = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.body.subtotal, 300);
  assert.equal(res.body.taxRate, 20);
  assert.equal(res.body.taxAmount, 60);
  assert.equal(res.body.total, 360);
});

test('grouping mode is applied and frozen onto the invoice', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), task: 'Design', hours: 1 });
  await seedEntry({
    id: E(2),
    task: 'Design',
    start: '2026-09-11T09:00:00Z',
    hours: 1,
  });
  await seedEntry({
    id: E(3),
    task: 'Build',
    start: '2026-09-12T09:00:00Z',
    hours: 1,
  });

  const res = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        groupingMode: 'task',
      }),
    ),
  );
  assert.equal(res.body.groupingMode, 'task');
  assert.equal(res.body.lineItems.length, 2, 'the two Design entries merged');
  assert.equal(res.body.total, 450);
});

test('a summary previews one line per rate, carrying its text', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await seedEntry({ id: E(1), task: 'Design', hours: 2 });
  await seedEntry({ id: E(2), task: 'Build', start: '2026-09-11T09:00:00Z' });
  await seedEntry({
    id: E(3),
    task: 'Build',
    start: '2026-09-12T09:00:00Z',
    rateOverride: 200,
  });

  const res = await json(
    await preview(
      req('/invoices/preview', {
        clientId: CLIENT,
        ...PERIOD,
        groupingMode: 'summary',
        summaryText: '  Software consulting services ',
      }),
    ),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.body.lineItems.map((li: any) => [
      li.description,
      li.quantity,
      li.unitPrice,
    ]),
    [
      ['Software consulting services', 3, 150],
      ['Software consulting services', 1, 200],
    ],
  );
});

test('a summary is refused without its text', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1) });

  for (const summaryText of [undefined, '   ']) {
    const res = await json(
      await create(
        req('/invoices', {
          clientId: CLIENT,
          ...PERIOD,
          groupingMode: 'summary',
          summaryText,
        }),
      ),
    );
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'VALIDATION_FAILED');
  }
  const { rows } = await pool.query('select count(*)::int n from invoices');
  assert.equal(rows[0].n, 0);
});

test('an invoice id that is not a uuid is 404, not 500', async () => {
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  const id = 'not-an-id';
  const res = await json(
    await detail(req(`/invoices/${id}`), { params: Promise.resolve({ id }) }),
  );
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'ENTRY_NOT_FOUND');
});

test('any record id that is not a uuid is 404, not 500', async () => {
  const { GET: entry } = await import(
    '../src/app/api/v1/entries/[id]/route.ts'
  );
  const id = 'not-an-id';
  const res = await json(
    await entry(req(`/entries/${id}`), { params: Promise.resolve({ id }) }),
  );
  assert.equal(res.status, 404);
  assert.equal(res.body.code, 'ENTRY_NOT_FOUND');
});

test('a summary invoice stores its text and reads back as issued', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  await seedEntry({ id: E(1), hours: 2 });

  const res = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        groupingMode: 'summary',
        summaryText: 'Professional services',
      }),
    ),
  );
  assert.equal(res.status, 201);
  assert.equal(res.body.groupingMode, 'summary');
  assert.equal(res.body.summaryText, 'Professional services');

  const read = await json(
    await detail(req(`/invoices/${res.body.id}`), {
      params: Promise.resolve({ id: res.body.id }),
    }),
  );
  assert.equal(read.body.summaryText, 'Professional services');
  assert.deepEqual(
    read.body.lineItems.map((li: any) => li.description),
    ['Professional services'],
  );
});

test('each summary line keeps the text typed for its rate', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: detail, PATCH: edit } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  await seedEntry({ id: E(1), hours: 2, rateOverride: 100 });
  await seedEntry({
    id: E(2),
    hours: 1,
    rateOverride: 150,
    start: '2026-09-11T09:00:00Z',
  });
  const body = {
    clientId: CLIENT,
    ...PERIOD,
    groupingMode: 'summary',
    summaryText: 'Services',
    summaryTexts: [{ rate: 150, text: 'Rush work' }],
  };
  const lines = (b: any) =>
    b.lineItems.map((li: any) => [li.description, li.unitPrice]);

  const res = await json(await create(req('/invoices', body)));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.deepEqual(res.body.summaryTexts, [{ rate: 150, text: 'Rush work' }]);
  assert.deepEqual(lines(res.body), [
    ['Services', 100],
    ['Rush work', 150],
  ]);

  // An edit replaces them, and the other rate prints the one text again.
  const params = { params: Promise.resolve({ id: res.body.id }) };
  const edited = await json(
    await edit(
      req(
        `/invoices/${res.body.id}`,
        { ...body, summaryTexts: [{ rate: 100, text: 'Support' }] },
        'PATCH',
      ),
      params,
    ),
  );
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const read = await json(
    await detail(req(`/invoices/${res.body.id}`), params),
  );
  assert.deepEqual(read.body.summaryTexts, [{ rate: 100, text: 'Support' }]);
  assert.deepEqual(lines(read.body), [
    ['Support', 100],
    ['Services', 150],
  ]);
});

test('a blank summary line previews blank and is refused at generation', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), hours: 2, rateOverride: 100 });
  await seedEntry({
    id: E(2),
    hours: 1,
    rateOverride: 150,
    start: '2026-09-11T09:00:00Z',
  });
  const body = {
    clientId: CLIENT,
    ...PERIOD,
    groupingMode: 'summary',
    summaryText: 'Services',
    summaryTexts: [{ rate: 150, text: '' }],
  };
  const shown = await json(await preview(req('/invoices/preview', body)));
  assert.equal(shown.status, 200, JSON.stringify(shown.body));
  assert.deepEqual(
    shown.body.lineItems.map((li: any) => [li.description, li.unitPrice]),
    [
      ['Services', 100],
      ['', 150],
    ],
  );
  const res = await json(await create(req('/invoices', body)));
  assert.equal(res.status, 422);
});

test('the summary text belongs to a summary invoice only', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1) });

  const res = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        groupingMode: 'task',
        summaryText: 'Ignored',
      }),
    ),
  );
  assert.equal(res.body.summaryText, null);
  await assert.rejects(
    pool.query(`update invoices set summary_text = 'X' where id = $1`, [
      res.body.id,
    ]),
    /invoices_summary_text/,
  );
});

// ── supporting detail ──────────────────────────────────────────────
const SUMMARY = {
  groupingMode: 'summary',
  summaryText: 'Software consulting services',
};

test('a preview carries every schedule, whatever the grouping', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await seedEntry({ id: E(1), hours: 2 });
  await seedEntry({ id: E(2), start: '2026-09-15T15:00:00Z', hours: 1 });

  const res = await json(
    await preview(
      req('/invoices/preview', { clientId: CLIENT, ...PERIOD, ...SUMMARY }),
    ),
  );
  assert.deepEqual(res.body.schedules.project, [
    { project: 'Lifecycle', hours: 3 },
  ]);
  assert.equal(res.body.schedules.week.length, 2);
  assert.equal(res.body.schedules.date.length, 2);
  assert.equal(res.body.schedules.totalHours, 3);

  const task = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(task.body.schedules.totalHours, 3);
});

test('a schedule the grouping already prints is refused; another is kept', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1) });
  const make = async (schedules: string[]) =>
    json(
      await create(
        req('/invoices', {
          clientId: CLIENT,
          ...PERIOD,
          groupingMode: 'project',
          schedules,
        }),
      ),
    );
  const refused = await make(['project']);
  assert.equal(refused.status, 422);
  assert.equal(refused.body.code, 'VALIDATION_FAILED');

  const kept = await make(['week']);
  assert.equal(kept.status, 201);
  assert.deepEqual(Object.keys(kept.body.supportingDetail).sort(), [
    'totalHours',
    'week',
  ]);
});

test('a summary of charges alone attaches no detail, even ticked', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const res = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        ...SUMMARY,
        manualLines: [{ description: 'Setup fee', amount: 250 }],
        schedules: ['project'],
      }),
    ),
  );
  assert.equal(res.status, 201);
  assert.equal(res.body.supportingDetail, null);
});

test('an invoice freezes only the ticked schedules', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), hours: 2 });
  const res = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        ...SUMMARY,
        schedules: ['week', 'project'],
      }),
    ),
  );
  assert.equal(res.status, 201);
  // jsonb orders keys its own way; the PDF prints project, week, date.
  assert.deepEqual(Object.keys(res.body.supportingDetail).sort(), [
    'project',
    'totalHours',
    'week',
  ]);
  assert.equal(res.body.total, 300, 'the detail never changes the total');

  const { rows } = await pool.query(
    'select supporting_detail from invoices where id = $1',
    [res.body.id],
  );
  assert.deepEqual(rows[0].supporting_detail.project, [
    { project: 'Lifecycle', hours: 2 },
  ]);
});

test('frozen detail survives a project rename and a void', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 2 });
  const inv = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        ...SUMMARY,
        schedules: ['project', 'date'],
      }),
    ),
  );
  const params = { params: Promise.resolve({ id: inv.body.id }) };

  // Sent first: a draft is priced only from the work it holds, and changes
  // only through POST /invoices/:id/work or a saved edit.
  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), params);
  await pool.query(`update projects set name = 'Renamed' where id = $1`, [
    PROJECT,
  ]);
  await setStatus(req('/s', { status: 'void' }, 'PATCH'), params);

  const read = await json(
    await detail(req(`/invoices/${inv.body.id}`), params),
  );
  assert.deepEqual(read.body.supportingDetail, inv.body.supportingDetail);
  assert.equal(read.body.supportingDetail.project[0].project, 'Lifecycle');
});

test('supporting detail prints from page 2', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: pdf } = await import(
    '../src/app/api/v1/invoices/[id]/pdf/route.ts'
  );
  const pages = async (schedules: string[]) => {
    // One open draft per client and date: the last one goes, releasing its work.
    await pool.query('delete from invoices');
    const inv = await json(
      await create(
        req('/invoices', {
          clientId: CLIENT,
          ...PERIOD,
          ...SUMMARY,
          schedules,
        }),
      ),
    );
    const res = await pdf(req('/pdf'), {
      params: Promise.resolve({ id: inv.body.id }),
    });
    const text = Buffer.from(await res.arrayBuffer()).toString('latin1');
    return text.match(/\/Type \/Page\b/g)?.length;
  };
  await seedEntry({ id: E(1), hours: 2 });

  assert.equal(await pages([]), 1);
  assert.equal(await pages(['project', 'week', 'date']), 2);
});

const TEMPLATES = ['standard', 'modern', 'classic', 'creative'] as const;

for (const template of TEMPLATES)
  test(`${template}: every page is US Letter, and no detail page overflows`, async () => {
    const { renderInvoicePdf, detailRowsPerPage } = await import(
      '../src/lib/invoice-pdf.tsx'
    );
    const DETAIL_ROWS_PER_PAGE = detailRowsPerPage(template);
    const { paginateSchedules } = await import('@stint/core');
    // All three tables on one page is the tallest a detail page gets: each
    // table's margin is room the row count does not charge for.
    const supportingDetail = {
      project: [
        { project: 'Design', hours: 2 },
        { project: 'Build', hours: 1 },
      ],
      week: [{ start: '2026-09-07', end: '2026-09-13', hours: 3 }],
      date: Array.from({ length: 2 * DETAIL_ROWS_PER_PAGE }, () => ({
        date: '2026-09-30',
        project: 'Design',
        hours: 1,
      })),
      totalHours: 3,
    };
    const pdf = await renderInvoicePdf({
      invoiceNumber: 'INV-0042',
      status: 'issued',
      issueDate: '2026-10-01',
      dueDate: null,
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      currency: 'USD',
      subtotal: 300,
      taxRate: 0,
      taxAmount: 0,
      expensesSubtotal: 0,
      total: 300,
      notes: null,
      paymentTerms: null,
      business: {
        name: 'Sam Rivera',
        address: null,
        email: null,
        logoUrl: null,
      },
      client: { name: 'Northwind', email: null, address: null },
      lineItems: [],
      supportingDetail,
      template,
    });
    const text = Buffer.from(pdf).toString('latin1');
    const boxes = text.match(/\/MediaBox \[[^\]]*\]/g) ?? [];

    // A page the renderer adds for an overflowing row is one more than planned.
    const planned =
      1 + paginateSchedules(supportingDetail, DETAIL_ROWS_PER_PAGE).length;
    assert.equal(boxes.length, planned);
    for (const box of boxes) assert.equal(box, '/MediaBox [0 0 612 792]');
  });

// ── reference ──────────────────────────────────────────────────────
test('a reference is trimmed and stored, and a blank one is none', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const make = async (reference?: string) => {
    await pool.query('delete from invoices');
    return json(
      await create(
        req('/invoices', { clientId: CLIENT, ...PERIOD, reference }),
      ),
    );
  };
  await seedEntry({ id: E(1) });

  const set = await make('  ICA dated Aug 5, 2026 · Exhibit A SOW ');
  assert.equal(set.body.reference, 'ICA dated Aug 5, 2026 · Exhibit A SOW');
  assert.equal((await make('   ')).body.reference, null);
  assert.equal((await make()).body.reference, null);

  const long = await make('x'.repeat(201));
  assert.equal(long.status, 422);
});

// ── status ─────────────────────────────────────────────────────────
test('status moves draft -> sent -> paid', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const ctx = { params: Promise.resolve({ id: inv.body.id }) };

  const sent = await json(
    await setStatus(req('/s', { status: 'sent' }, 'PATCH'), ctx),
  );
  assert.equal(sent.body.status, 'sent');
  assert.ok(sent.body.sentAt);

  const paid = await json(
    await setStatus(req('/s', { status: 'paid' }, 'PATCH'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );
  assert.equal(paid.body.status, 'paid');
  assert.ok(paid.body.paidAt);
});

test('an invoice cannot return to draft once issued', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), {
    params: Promise.resolve({ id: inv.body.id }),
  });
  const back = await json(
    await setStatus(req('/s', { status: 'draft' }, 'PATCH'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );

  assert.equal(back.status, 422);
  assert.deepEqual(back.body, refusals.transition('sent', 'draft'));
});

test('voiding releases the entries so they can be re-billed', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), {
    params: Promise.resolve({ id: inv.body.id }),
  });
  const voided = await json(
    await setStatus(req('/s', { status: 'void' }, 'PATCH'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );
  assert.equal(voided.body.status, 'void');

  const { rows } = await pool.query(
    'select invoice_id from time_entries where id=$1',
    [E(1)],
  );
  assert.equal(rows[0].invoice_id, null, 'the entry is free again');

  // And the voided number stays on record, so numbering has no gap.
  const { rows: inv2 } = await pool.query(
    'select invoice_number from invoices where id=$1',
    [inv.body.id],
  );
  assert.equal(inv2[0].invoice_number, 'INV-0001');
});

test('of two overlapping status changes, the later is refused as stale', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const ctx = () => ({ params: Promise.resolve({ id: inv.body.id }) });
  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), ctx());

  // The void holds the row while the route reads `sent`, finds paid allowed
  // from there, and waits on the lock to write it.
  const other = await pool.connect();
  await other.query('begin');
  await other.query(`update invoices set status = 'void' where id = $1`, [
    inv.body.id,
  ]);
  const paying = setStatus(req('/s', { status: 'paid' }, 'PATCH'), ctx());
  while (
    (
      await pool.query(
        `select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
      )
    ).rowCount === 0
  )
    await new Promise((r) => setTimeout(r, 10));
  await other.query('commit');
  other.release();

  const paid = await json(await paying);
  assert.equal(paid.status, 409, 'the lost race is reported, not absorbed');
  assert.equal(paid.body.code, 'INVOICE_STATUS_CHANGED');
  const { rows } = await pool.query(
    `select status, (select invoice_id from time_entries where id = $2) as entry
       from invoices where id = $1`,
    [inv.body.id, E(1)],
  );
  assert.deepEqual(rows[0], { status: 'void', entry: null });
});

// ── deletion ───────────────────────────────────────────────────────
test('a draft can be deleted, and its work stays unbilled', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { DELETE: del } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  const res = await json(
    await del(req('/i', undefined, 'DELETE'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );
  assert.equal(res.status, 204);

  const { rows } = await pool.query(
    'select invoice_id from time_entries where id=$1',
    [E(1)],
  );
  assert.equal(rows[0].invoice_id, null);
});

test('an issued invoice cannot be deleted — it must be voided', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { DELETE: del } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), {
    params: Promise.resolve({ id: inv.body.id }),
  });

  // `guard_issued_invoice_delete` refuses only `authenticated`, the role a
  // signed-in caller reaches the database as, so the delete runs as it.
  const asCaller = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    options: `-c role=authenticated -c request.jwt.claim.sub=${USER}`,
  });
  (globalThis as any).__TEST_DB__ = makeDb(asCaller, USER);
  const res = await json(
    await del(req('/i', undefined, 'DELETE'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  ).finally(() => asCaller.end());

  assert.equal(res.status, 422);
  assert.deepEqual(res.body, refusals.issuedDelete);
  const { rows } = await pool.query(
    'select invoice_id from time_entries where id = $1',
    [E(1)],
  );
  assert.equal(rows[0].invoice_id, inv.body.id, 'the entry stays billed');
});

// ── detail & listing ───────────────────────────────────────────────
test('detail returns the frozen line items with the client', async () => {
  const { POST: create, GET: list } = await import(
    '../src/app/api/v1/invoices/route.ts'
  );
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  await seedEntry({ id: E(1), task: 'Design', hours: 2 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  const res = await json(
    await detail(req('/i'), { params: Promise.resolve({ id: inv.body.id }) }),
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.billTo.name, 'Northwind');
  assert.equal(res.body.lineItems.length, 1);
  assert.equal(res.body.lineItems[0].quantity, 2);
  assert.equal(res.body.lineItems[0].unitPrice, 150);

  const all = await json(await list(req('/invoices', undefined, 'GET')));
  assert.equal(all.body.invoices.length, 1);
});

test('a missing invoice is 404', async () => {
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  const res = await json(
    await detail(req('/i'), {
      params: Promise.resolve({ id: 'ff000000-0000-4000-8000-0000000000ff' }),
    }),
  );
  assert.equal(res.status, 404);
});

// ── pdf ────────────────────────────────────────────────────────────
test('the PDF renders from the frozen line items', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: pdf } = await import(
    '../src/app/api/v1/invoices/[id]/pdf/route.ts'
  );
  await seedEntry({ id: E(1), task: 'Design work', hours: 2 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  const res = await pdf(req('/pdf'), {
    params: Promise.resolve({ id: inv.body.id }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(
    res.headers.get('content-disposition'),
    'inline; filename="INV-0001 Sam Rivera.pdf"',
  );

  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.ok(
    bytes.length > 1000,
    `expected a real PDF, got ${bytes.length} bytes`,
  );
  assert.deepEqual(
    [...bytes.slice(0, 5)],
    [0x25, 0x50, 0x44, 0x46, 0x2d],
    'starts with %PDF-',
  );
});

/* Standard only: the other templates embed their faces, which draw glyph
   ids `pdfText` cannot read. The shell draws the footer for every template. */
test('every page of a long invoice shows its footer at the bottom', async () => {
  const { renderInvoicePdf } = await import('../src/lib/invoice-pdf.tsx');
  const pdf = await renderInvoicePdf({
    template: 'standard',
    invoiceNumber: 'INV-0042',
    status: 'issued',
    issueDate: '2026-10-01',
    dueDate: null,
    periodStart: null,
    periodEnd: null,
    currency: 'USD',
    subtotal: 6000,
    taxRate: 0,
    taxAmount: 0,
    expensesSubtotal: 0,
    total: 6000,
    notes: null,
    paymentTerms: null,
    business: {
      name: 'Sam Rivera',
      address: null,
      email: null,
      logoUrl: null,
    },
    client: { name: 'Northwind', email: null, address: null },
    lineItems: Array.from({ length: 60 }, (_, i) => ({
      description: `Design work ${i + 1}`,
      unit: 'hour' as const,
      quantity: 1,
      unitPrice: 100,
      amount: 100,
    })),
  });

  const pages = pdfText(pdf);
  assert.ok(pages.length > 1, `expected several pages, got ${pages.length}`);
  pages.forEach((runs, i) => {
    const page = `Page ${i + 1} of ${pages.length}`;
    for (const text of ['INV-0042', page]) {
      // 48 is the page's bottom padding; the footer belongs inside it.
      const lowest = Math.min(
        ...runs.filter((r) => r.text === text).map((r) => r.y),
      );
      assert.ok(lowest < 48, `${page}: "${text}" drawn at y=${lowest}`);
    }
  });
});

// ── marking sent ───────────────────────────────────────────────────
// The app does not email invoices; `PATCH /status` is how a user records
// that they sent one themselves.
test('an invoice is marked sent through the status route', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  const sent = await json(
    await setStatus(req('/s', { status: 'sent' }, 'PATCH'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );
  assert.equal(sent.body.status, 'sent');
  assert.ok(sent.body.sentAt);
});

test('a send date can be backdated', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  const when = '2026-09-05T14:00:00.000Z';
  const sent = await json(
    await setStatus(req('/s', { status: 'sent', sentAt: when }, 'PATCH'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );
  assert.equal(new Date(sent.body.sentAt).toISOString(), when);
});

/* The date the money actually arrived, not the date the user happened to
   click "mark paid" — otherwise `paid_at` measures the user's habits rather
   than the client's payment behaviour, and every average built on it
   (days-to-pay, collected-by-month) is wrong. */
test('a paid date can be backdated to any time after it was sent', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  // Backdate the send too, so a paid date well before "now" still lands
  // after it — sending and paying can both be recorded after the fact.
  await setStatus(
    req('/s', { status: 'sent', sentAt: '2026-09-01T00:00:00.000Z' }, 'PATCH'),
    { params: Promise.resolve({ id: inv.body.id }) },
  );

  const when = '2026-09-03T00:00:00.000Z';
  const paid = await json(
    await setStatus(req('/s', { status: 'paid', paidAt: when }, 'PATCH'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );
  assert.equal(paid.body.status, 'paid');
  assert.equal(new Date(paid.body.paidAt).toISOString(), when);
});

test('an unspecified paid date falls back to now', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), {
    params: Promise.resolve({ id: inv.body.id }),
  });

  const before = Date.now();
  const paid = await json(
    await setStatus(req('/s', { status: 'paid' }, 'PATCH'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );
  const paidAt = new Date(paid.body.paidAt).getTime();
  assert.ok(paidAt >= before && paidAt <= Date.now());
});

/* A payment cannot be recorded as arriving before the invoice was even
   sent — that would report a negative days-to-pay, and the only way to
   produce one client-side would be an interface bug, not a real payment. */
test('a paid date earlier than the invoice was sent is rejected', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await setStatus(
    req('/s', { status: 'sent', sentAt: '2026-09-10T00:00:00.000Z' }, 'PATCH'),
    { params: Promise.resolve({ id: inv.body.id }) },
  );

  const res = await json(
    await setStatus(
      req(
        '/s',
        { status: 'paid', paidAt: '2026-09-05T00:00:00.000Z' },
        'PATCH',
      ),
      { params: Promise.resolve({ id: inv.body.id }) },
    ),
  );
  assert.equal(res.status, 422);
  assert.equal(res.body.code, 'VALIDATION_FAILED');
});

/* A payment cannot be recorded as arriving in the future — the date field
   is a record of what already happened, not a reminder to set. */
test('a paid date in the future is rejected', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), {
    params: Promise.resolve({ id: inv.body.id }),
  });

  const future = new Date(Date.now() + 24 * 3600_000).toISOString();
  const res = await json(
    await setStatus(req('/s', { status: 'paid', paidAt: future }, 'PATCH'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );
  assert.equal(res.status, 422);
  assert.equal(res.body.code, 'VALIDATION_FAILED');
});

// ── payment details ────────────────────────────────────────────────
test('the payment details chosen on the form are the ones frozen', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const DEFAULT = 'dd000000-0000-4000-8000-000000000001';
  const WIRE = 'dd000000-0000-4000-8000-000000000002';
  const GONE = 'dd000000-0000-4000-8000-000000000003';
  await pool.query(
    `insert into payment_profiles (id,user_id,name,is_default,bank_name,archived_at)
     values ($1,$4,'USD ACH',true,'First Republic',null),
            ($2,$4,'International wire',false,'Wise',null),
            ($3,$4,'Old account',false,'Gone Bank',now())`,
    [DEFAULT, WIRE, GONE, USER],
  );
  await seedEntry({ id: E(1) });
  const make = async (paymentProfileId?: string) => {
    await pool.query('delete from invoices');
    return json(
      await create(
        req('/invoices', { clientId: CLIENT, ...PERIOD, paymentProfileId }),
      ),
    );
  };

  // Each profile is told apart by its bank, the one field they differ in.
  const bank = async (id?: string) =>
    (await make(id)).body.paymentDetails.fields[0].value;
  assert.equal(await bank(WIRE), 'Wise');
  assert.equal(await bank(), 'First Republic');

  for (const id of [GONE, 'dd000000-0000-4000-8000-0000000000ff']) {
    const res = await make(id);
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'VALIDATION_FAILED');
  }
});

test('an invoice freezes the payment profile at generation', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );

  await pool.query(
    `insert into payment_profiles (id,user_id,name,is_default,account_holder_name,
       bank_name,account_number,routing_number,account_type)
     values ($1,$2,'USD ACH',true,'Sam Rivera','First Republic','1234567890','021000021','checking')`,
    ['dd000000-0000-4000-8000-000000000001', USER],
  );
  await seedEntry({ id: E(1), hours: 1 });

  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(inv.status, 201);

  const { rows } = await pool.query(
    'select payment_details from invoices where id=$1',
    [inv.body.id],
  );
  const frozen = rows[0].payment_details;
  assert.ok(frozen, 'the snapshot is written at generation');
  // JSONB comes back untyped from pg.
  type Field = { label: string; value: string };
  const labels = (frozen.fields as Field[]).map((f) => f.label);
  assert.deepEqual(labels, [
    'Account holder',
    'Bank',
    'Account number',
    'Routing number (ACH)',
    'Account type',
    'Payment reference',
  ]);
  assert.equal(
    (frozen.fields as Field[]).find((f) => f.label === 'Payment reference')!
      .value,
    'INV-0001',
    'the invoice number is the reference',
  );

  // Changing the profile must not alter an issued invoice.
  await pool.query(
    `update payment_profiles set account_number='9999999999' where id=$1`,
    ['dd000000-0000-4000-8000-000000000001'],
  );
  const after = await json(
    await detail(req('/i'), { params: Promise.resolve({ id: inv.body.id }) }),
  );
  const acct = (after.body.paymentDetails.fields as Field[]).find(
    (f) => f.label === 'Account number',
  )!;
  assert.equal(acct.value, '1234567890', 'the frozen snapshot did not move');
});

test('an invoice freezes the business and client details at generation', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  const { GET: pdf } = await import(
    '../src/app/api/v1/invoices/[id]/pdf/route.ts'
  );

  await pool.query(
    `update user_settings set business_address='1 Old St', business_email='old@me.test'
     where user_id=$1`,
    [USER],
  );
  await pool.query(`update clients set address='9 Bay Rd' where id=$1`, [
    CLIENT,
  ]);
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(inv.status, 201);

  await pool.query(
    `update user_settings set business_name='Renamed LLC', business_address='2 New Ave',
       business_email='new@me.test'
     where user_id=$1`,
    [USER],
  );
  await pool.query(
    `update clients set name='Southwind', email='new@southwind.test', address='5 Moved Ln'
     where id=$1`,
    [CLIENT],
  );

  const params = { params: Promise.resolve({ id: inv.body.id }) };
  const read = await json(await detail(req('/i'), params));
  assert.deepEqual(read.body.business, {
    name: 'Sam Rivera',
    address: '1 Old St',
    email: 'old@me.test',
    logoUrl: null,
  });
  assert.deepEqual(read.body.billTo, {
    name: 'Northwind',
    email: 'ap@northwind.test',
    address: '9 Bay Rd',
  });

  const printed = pdfText(
    new Uint8Array(await (await pdf(req('/pdf'), params)).arrayBuffer()),
  )
    .flat()
    .map((r) => r.text)
    .join('');
  for (const kept of ['Sam Rivera', '1 Old St', 'Northwind', '9 Bay Rd'])
    assert.ok(printed.includes(kept), `the PDF still prints ${kept}`);
  for (const edited of ['Renamed LLC', '2 New Ave', 'Southwind', '5 Moved Ln'])
    assert.ok(!printed.includes(edited), `the PDF never prints ${edited}`);
});

test('a client profile preference overrides the user default', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');

  await pool.query(
    `insert into payment_profiles (id,user_id,name,is_default,account_number)
     values ($1,$2,'Default',true,'111'), ($3,$2,'EUR wire',false,'222')`,
    [
      'dd000000-0000-4000-8000-000000000001',
      USER,
      'dd000000-0000-4000-8000-000000000002',
    ],
  );
  await pool.query('update clients set payment_profile_id=$1 where id=$2', [
    'dd000000-0000-4000-8000-000000000002',
    CLIENT,
  ]);
  await seedEntry({ id: E(1), hours: 1 });

  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const { rows } = await pool.query(
    'select payment_details from invoices where id=$1',
    [inv.body.id],
  );
  assert.equal(rows[0].payment_details.fields[0].value, '222');
});

test('an invoice generates fine with no payment profile configured', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), hours: 1 });

  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(inv.status, 201, 'payment details are useful, not required');

  const { rows } = await pool.query(
    'select payment_details from invoices where id=$1',
    [inv.body.id],
  );
  assert.equal(rows[0].payment_details, null);
});

test('only one payment profile can be the default', async () => {
  const { POST: createProfile } = await import(
    '../src/app/api/v1/payment-profiles/route.ts'
  );

  const first = await json(
    await createProfile(req('/pp', { name: 'ACH', accountNumber: '111' })),
  );
  assert.equal(first.status, 201);
  assert.equal(
    first.body.isDefault,
    true,
    'the first profile becomes the default',
  );

  const second = await json(
    await createProfile(
      req('/pp', { name: 'Wire', accountNumber: '222', isDefault: true }),
    ),
  );
  assert.equal(second.status, 201);

  const { rows } = await pool.query(
    'select count(*)::int n from payment_profiles where is_default and archived_at is null',
  );
  assert.equal(rows[0].n, 1, 'the partial unique index holds');
});

/**
 * The `[id]` handlers had no tests at all until now, and PATCH is the one
 * that costs money: it is the only path that can change which bank details
 * an invoice renders.
 */
const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;

test('a profile can be read back by id', async () => {
  const { POST: createProfile } = await import(
    '../src/app/api/v1/payment-profiles/route.ts'
  );
  const { GET } = await import(
    '../src/app/api/v1/payment-profiles/[id]/route.ts'
  );

  const made = await json(
    await createProfile(
      req('/pp', {
        name: 'ACH',
        accountNumber: '111',
        routingNumber: '021000021',
      }),
    ),
  );
  const got = await json(await GET(req('/pp'), ctx(made.body.id)));

  assert.equal(got.status, 200);
  assert.equal(got.body.name, 'ACH');
  /* The camelCase boundary is `rows.ts`, and nothing type-checks it for
     payment profiles — a renamed column surfaces as undefined here. */
  assert.equal(got.body.accountNumber, '111');
  assert.equal(got.body.routingNumber, '021000021');
});

test('an unknown profile id is 404, not an empty 200', async () => {
  const { GET } = await import(
    '../src/app/api/v1/payment-profiles/[id]/route.ts'
  );
  const res = await json(
    await GET(req('/pp'), ctx('018f0000-0000-7000-8000-0000000000ff')),
  );
  assert.equal(res.status, 404);
});

test('promoting a profile demotes the one that was default', async () => {
  const { POST: createProfile } = await import(
    '../src/app/api/v1/payment-profiles/route.ts'
  );
  const { PATCH } = await import(
    '../src/app/api/v1/payment-profiles/[id]/route.ts'
  );

  const ach = await json(
    await createProfile(req('/pp', { name: 'ACH', accountNumber: '111' })),
  );
  const wire = await json(
    await createProfile(req('/pp', { name: 'Wire', accountNumber: '222' })),
  );
  assert.equal(ach.body.isDefault, true, 'the first profile is the default');
  assert.equal(wire.body.isDefault, false);

  const promoted = await json(
    await PATCH(req('/pp', { isDefault: true }, 'PATCH'), ctx(wire.body.id)),
  );
  assert.equal(promoted.status, 200);
  assert.equal(promoted.body.isDefault, true);

  /* Exactly one, and it is the RIGHT one. Asserting only the count would
     pass if the handler demoted both and promoted neither. */
  const { rows } = await pool.query(
    'select id from payment_profiles where is_default and archived_at is null',
  );
  assert.equal(rows.length, 1, 'promoting demotes the previous default');
  assert.equal(rows[0].id, wire.body.id);
});

test('editing a profile leaves an already-issued invoice alone', async () => {
  const { POST: createProfile } = await import(
    '../src/app/api/v1/payment-profiles/route.ts'
  );
  const { PATCH } = await import(
    '../src/app/api/v1/payment-profiles/[id]/route.ts'
  );
  const { POST: createInvoice } = await import(
    '../src/app/api/v1/invoices/route.ts'
  );

  const profile = await json(
    await createProfile(
      req('/pp', {
        name: 'ACH',
        accountNumber: '111',
        routingNumber: '021000021',
      }),
    ),
  );
  await seedEntry({ id: E(1) });
  const inv = await json(
    await createInvoice(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(inv.status, 201);

  await PATCH(
    req('/pp', { accountNumber: '222', routingNumber: '011000015' }, 'PATCH'),
    ctx(profile.body.id),
  );

  /* The frozen snapshot is the whole point: the client was told to pay
     account 111, and re-downloading the PDF a year later must still say so. */
  const { rows } = await pool.query(
    'select payment_details from invoices where id=$1',
    [inv.body.id],
  );
  type Field = { label: string; value: string };
  const value = (label: string) =>
    (rows[0].payment_details.fields as Field[]).find((f) => f.label === label)
      ?.value;
  assert.equal(value('Account number'), '111');
  assert.equal(value('Routing number (ACH)'), '021000021');
});

test('archiving the default hands the default to a survivor', async () => {
  const { POST: createProfile } = await import(
    '../src/app/api/v1/payment-profiles/route.ts'
  );
  const { DELETE } = await import(
    '../src/app/api/v1/payment-profiles/[id]/route.ts'
  );

  const ach = await json(
    await createProfile(req('/pp', { name: 'ACH', accountNumber: '111' })),
  );
  await createProfile(req('/pp', { name: 'Wire', accountNumber: '222' }));

  const res = await DELETE(req('/pp', undefined, 'DELETE'), ctx(ach.body.id));
  assert.equal(res.status, 204);

  /* Archiving the default cleared `is_default` and stopped there, leaving a
     user with a live profile and no default — so `loadPaymentProfile` fell
     through to null and the next invoice rendered no bank details at all.
     One profile left means it is the default; there is nothing to choose. */
  const { rows } = await pool.query(
    'select id, is_default from payment_profiles where archived_at is null',
  );
  assert.equal(rows.length, 1, 'the survivor is still live');
  assert.equal(
    rows[0].is_default,
    true,
    'a lone surviving profile is the default',
  );
});

test('the last profile cannot be un-defaulted into silence', async () => {
  const { POST: createProfile } = await import(
    '../src/app/api/v1/payment-profiles/route.ts'
  );
  const { PATCH } = await import(
    '../src/app/api/v1/payment-profiles/[id]/route.ts'
  );

  const only = await json(
    await createProfile(req('/pp', { name: 'ACH', accountNumber: '111' })),
  );

  await json(
    await PATCH(req('/pp', { isDefault: false }, 'PATCH'), ctx(only.body.id)),
  );

  /* PATCH must not take away the guarantee `POST` makes. */
  const { rows } = await pool.query(
    'select count(*)::int n from payment_profiles where is_default and archived_at is null',
  );
  assert.equal(rows[0].n, 1, 'the only profile stays the default');
});

test('the list excludes archived profiles unless asked', async () => {
  const { POST: createProfile, GET: list } = await import(
    '../src/app/api/v1/payment-profiles/route.ts'
  );
  const { DELETE } = await import(
    '../src/app/api/v1/payment-profiles/[id]/route.ts'
  );

  const ach = await json(
    await createProfile(req('/pp', { name: 'ACH', accountNumber: '111' })),
  );
  await createProfile(req('/pp', { name: 'Wire', accountNumber: '222' }));
  await DELETE(req('/pp', undefined, 'DELETE'), ctx(ach.body.id));

  const live = await json(await list(req('/payment-profiles')));
  assert.equal(live.status, 200);
  assert.deepEqual(
    live.body.paymentProfiles.map((p: { name: string }) => p.name),
    ['Wire'],
  );

  const all = await json(
    await list(req('/payment-profiles?includeArchived=true')),
  );
  assert.equal(all.body.paymentProfiles.length, 2);
});

test('the default sorts first, then by name', async () => {
  const { POST: createProfile, GET: list } = await import(
    '../src/app/api/v1/payment-profiles/route.ts'
  );

  // Created in an order that neither alphabetical nor insertion order fixes.
  await createProfile(req('/pp', { name: 'Zelle', accountNumber: '111' }));
  await createProfile(req('/pp', { name: 'ACH', accountNumber: '222' }));
  await createProfile(req('/pp', { name: 'Mercury', accountNumber: '333' }));

  /* Zelle was created first, so it is the default and leads despite sorting
     last alphabetically — the picker's first entry is the one that applies
     when nothing is chosen. */
  const res = await json(await list(req('/payment-profiles')));
  assert.deepEqual(
    res.body.paymentProfiles.map((p: { name: string }) => p.name),
    ['Zelle', 'ACH', 'Mercury'],
  );
});

test('the PDF renders the payment block', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: pdf } = await import(
    '../src/app/api/v1/invoices/[id]/pdf/route.ts'
  );

  await pool.query(
    `insert into payment_profiles (id,user_id,name,is_default,account_number,routing_number)
     values ($1,$2,'USD ACH',true,'1234567890','021000021')`,
    ['dd000000-0000-4000-8000-000000000001', USER],
  );
  await seedEntry({ id: E(1), hours: 1 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  const res = await pdf(req('/pdf'), {
    params: Promise.resolve({ id: inv.body.id }),
  });
  assert.equal(res.status, 200);
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.ok(bytes.length > 1000);
});

test('the invoice detail response matches what the browser expects', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: getInvoice } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  await seedEntry({ id: E(1), task: 'Design', hours: 2 });

  const made = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(made.status, 201);

  const res = await json(
    await getInvoice(req(`/invoices/${made.body.id}`), {
      params: Promise.resolve({ id: made.body.id }),
    }),
  );
  assert.equal(res.status, 200);

  /* THE SHAPE, not just the values. This route shipped returning the invoice
     FLAT while `api.ts` declared `{ invoice, lineItems, client }`, so
     `data.invoice.status` threw and every invoice detail page rendered the
     error boundary. Nothing caught it: the route tests never asserted the
     envelope, and the UI test stubbed the same wrong shape the component
     read, so both were wrong together and passed.

     Asserting the contract here is what makes that class of bug impossible
     to reintroduce silently. */
  assert.equal(
    res.body.invoice,
    undefined,
    'the invoice is flat, matching every other detail route',
  );
  assert.equal(typeof res.body.invoiceNumber, 'string');
  assert.equal(typeof res.body.status, 'string');
  assert.ok(Array.isArray(res.body.lineItems), 'line items travel alongside');
  assert.equal(typeof res.body.billTo?.name, 'string', 'so does who it bills');

  /* A frozen line has no `rateSource`: it is read back from the database and
     there is no `rate_source` column. The preview and generation paths do
     carry it, which is why the schema marks it optional — asserting the
     difference keeps that honest. */
  assert.equal(res.body.lineItems[0].rateSource, undefined);
  assert.equal(res.body.lineItems[0].unitPrice, 150);
});

// ── expenses ───────────────────────────────────────────────────────
const X = (n: number) => `018f0000-0000-7000-9000-00000000000${n}`;
const OTHER_CLIENT = 'cc000000-0000-4000-8000-000000000002';

/** Seeds an unbilled expense for the main client; a recurring one is undated. */
async function seedExpense(opts: {
  id: string;
  spentOn?: string;
  description?: string;
  amount?: number;
  clientId?: string;
  recurring?: boolean;
}) {
  const recurring = opts.recurring ?? false;
  await pool.query(
    `insert into expenses (id,user_id,client_id,recurring,spent_on,description,amount)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [
      opts.id,
      USER,
      opts.clientId ?? CLIENT,
      recurring,
      recurring ? null : (opts.spentOn ?? '2026-09-12'),
      opts.description ?? 'JetBrains license',
      opts.amount ?? 199,
    ],
  );
}

const expenseCtx = (id: string) => ({ params: Promise.resolve({ id }) });

test('recording an expense is idempotent on its id', async () => {
  const { POST: create } = await import('../src/app/api/v1/expenses/route.ts');
  const body = {
    id: X(1),
    clientId: CLIENT,
    spentOn: '2026-09-12',
    description: 'JetBrains license',
    amount: 249,
  };

  const first = await json(await create(req('/expenses', body)));
  assert.equal(first.status, 201);
  assert.equal(first.body.amount, 249);
  assert.equal(first.body.invoiceId, null);
  assert.equal(first.body.invoiceNumber, null);

  const retry = await json(await create(req('/expenses', body)));
  assert.equal(retry.status, 200, 'a retry returns what is stored');
  assert.equal(retry.body.id, X(1));
  const { rows } = await pool.query('select count(*)::int n from expenses');
  assert.equal(rows[0].n, 1, 'the cost is recorded once');
});

test('an expense under a client that is not the caller’s is refused as no such client', async () => {
  const { POST: create } = await import('../src/app/api/v1/expenses/route.ts');
  const res = await json(
    await create(
      req('/expenses', {
        id: X(9),
        clientId: 'cc000000-0000-4000-8000-0000000000ff',
        spentOn: '2026-09-12',
        description: 'Borrowed',
        amount: 1,
      }),
    ),
  );
  assert.equal(res.status, 422);
  assert.equal(res.body.message, refusals.noSuchClient.message);
});

test('an expense is more than zero, described, and dated unless recurring', async () => {
  const { POST: create } = await import('../src/app/api/v1/expenses/route.ts');
  const base = {
    clientId: CLIENT,
    spentOn: '2026-09-12',
    description: 'License',
    amount: 10,
  };
  const status = async (body: object) =>
    (await json(await create(req('/expenses', body)))).status;

  assert.equal(await status({ ...base, id: X(1), amount: 0 }), 422);
  assert.equal(await status({ ...base, id: X(2), description: '  ' }), 422);
  assert.equal(
    await status({ ...base, id: X(3), spentOn: undefined }),
    422,
    'a one-off needs the day it was paid',
  );
  assert.equal(
    await status({ ...base, id: X(4), recurring: true }),
    422,
    'a recurring expense has no single date',
  );

  const { rows } = await pool.query('select count(*)::int n from expenses');
  assert.equal(rows[0].n, 0);

  assert.equal(
    await status({ ...base, id: X(5), recurring: true, spentOn: null }),
    201,
  );
});

test('the expense list is open by default: recurring first, then oldest, by client', async () => {
  const { GET: list } = await import('../src/app/api/v1/expenses/route.ts');
  await pool.query(
    `insert into clients (id,user_id,name) values ($1,$2,'Acme')`,
    [OTHER_CLIENT, USER],
  );
  await seedExpense({ id: X(1), spentOn: '2026-09-20', description: 'Flight' });
  await seedExpense({ id: X(2), spentOn: '2026-08-05', description: 'Figma' });
  await seedExpense({
    id: X(3),
    clientId: OTHER_CLIENT,
    description: 'Acme license',
  });
  await seedExpense({ id: X(4), recurring: true, description: 'Claude' });

  const names = (body: { expenses: { description: string }[] }) =>
    body.expenses.map((e) => e.description);

  const all = await json(await list(req('/expenses')));
  assert.deepEqual(names(all.body), [
    'Claude',
    'Figma',
    'Acme license',
    'Flight',
  ]);
  assert.equal(all.body.expenses[0].spentOn, null);

  const one = await json(await list(req(`/expenses?clientId=${CLIENT}`)));
  assert.deepEqual(names(one.body), ['Claude', 'Figma', 'Flight']);
});

test('an unbilled expense can be edited and deleted; a missing one is 404', async () => {
  const { PATCH, DELETE } = await import(
    '../src/app/api/v1/expenses/[id]/route.ts'
  );
  await seedExpense({ id: X(1) });

  const edited = await json(
    await PATCH(req('/e', { amount: 199.5 }, 'PATCH'), expenseCtx(X(1))),
  );
  assert.equal(edited.status, 200);
  assert.equal(edited.body.amount, 199.5);

  const recurring = await json(
    await PATCH(req('/e', { recurring: true }, 'PATCH'), expenseCtx(X(1))),
  );
  assert.equal(recurring.status, 200);
  assert.equal(recurring.body.spentOn, null, 'checking the box drops the date');
  const undated = await json(
    await PATCH(req('/e', { recurring: false }, 'PATCH'), expenseCtx(X(1))),
  );
  assert.equal(undated.status, 422, 'a one-off needs a date back');

  const gone = await DELETE(req('/e', undefined, 'DELETE'), expenseCtx(X(1)));
  assert.equal(gone.status, 204);

  const missing = await json(
    await PATCH(req('/e', { amount: 5 }, 'PATCH'), expenseCtx(X(1))),
  );
  assert.equal(missing.status, 404);
});

test('the preview takes every unbilled expense up to the period end, less the excluded', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await seedEntry({ id: E(1), task: 'Design', hours: 2 }); // 300
  await seedExpense({ id: X(1), spentOn: '2026-08-20', description: 'August' });
  await seedExpense({ id: X(2), spentOn: '2026-09-12', amount: 50 });
  await seedExpense({ id: X(3), spentOn: '2026-10-01', description: 'After' });
  await seedExpense({
    id: X(4),
    spentOn: '2026-09-15',
    description: 'Left off',
  });

  const res = await json(
    await preview(
      req('/invoices/preview', {
        clientId: CLIENT,
        ...PERIOD,
        excludedExpenseIds: [X(4)],
      }),
    ),
  );
  assert.equal(res.status, 200);
  const expenseLines = res.body.lineItems.filter(
    (li: { unit: string }) => li.unit === 'expense',
  );
  assert.deepEqual(
    expenseLines.map((li: { expenseId: string }) => li.expenseId),
    [X(1), X(2)],
    'an earlier month joins; after the period and excluded do not',
  );
  assert.equal(expenseLines[0].spentOn, '2026-08-20');
  assert.equal(res.body.subtotal, 300, 'services only');
  assert.equal(res.body.expensesSubtotal, 249);
  assert.equal(res.body.total, 549);
});

test('sending freezes expense lines, claims only what it billed, and needs no time', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: getInvoice } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  await seedExpense({
    id: X(1),
    spentOn: '2026-09-05',
    description: 'Claude',
    amount: 200,
  });
  await seedExpense({
    id: X(2),
    spentOn: '2026-09-15',
    description: 'Left off',
  });

  const made = await json(
    await create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        excludedExpenseIds: [X(2)],
      }),
    ),
  );
  assert.equal(made.status, 201, 'an invoice of expenses alone generates');
  assert.equal(made.body.expensesSubtotal, 200);
  assert.equal(made.body.subtotal, 0);
  assert.equal(made.body.total, 200);
  await send(made.body.id);

  const { rows: lines } = await pool.query(
    `select unit, quantity::float q, amount::float a, spent_on
       from invoice_line_items where invoice_id=$1`,
    [made.body.id],
  );
  assert.deepEqual(lines, [
    { unit: 'expense', q: 1, a: 200, spent_on: '2026-09-05' },
  ]);

  const { rows: billed } = await pool.query(
    'select id, invoice_id from expenses order by id',
  );
  assert.equal(billed[0].invoice_id, made.body.id);
  assert.equal(billed[1].invoice_id, null, 'the excluded one keeps waiting');

  const read = await json(
    await getInvoice(req(`/invoices/${made.body.id}`), {
      params: Promise.resolve({ id: made.body.id }),
    }),
  );
  assert.equal(read.body.expensesSubtotal, 200);
  assert.equal(read.body.lineItems[0].spentOn, '2026-09-05');
});

/** A draft for PERIOD, through the route. */
async function makeDraft() {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const made = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.id as string;
}

/** `send_draft` as Mark sent calls it, billing `entries` and `expenses`. */
function sendDraftRpc(
  id: string,
  ids: { entries?: readonly string[]; expenses?: readonly string[] },
) {
  const db = (globalThis as any).__TEST_DB__;
  return db.rpc('send_draft', {
    p_invoice_id: id,
    p_invoice: {
      subtotal: 200,
      tax_rate: 0,
      tax_amount: 0,
      expenses_subtotal: 0,
      total: 200,
      issue_date: '2026-10-01',
      due_date: '2026-10-31',
      tz: 'UTC',
      lines: [
        {
          description: 'Work',
          unit: 'hour',
          quantity: 2,
          unit_price: 100,
          amount: 200,
        },
      ],
    },
    p_entry_ids: ids.entries ?? [],
    p_expense_ids: ids.expenses ?? [],
    p_sent_at: '2026-10-01T12:00:00Z',
  });
}

/** Moves a row onto another invoice, already sent. */
async function claimElsewhere(table: 'time_entries' | 'expenses', id: string) {
  const other = 'ff000000-0000-4000-8000-000000000009';
  await pool.query(
    `insert into invoices (id,user_id,client_id,invoice_number,sequence_no,status,period_start,period_end)
     values ($1,$2,$3,'INV-0900',900,'sent','2026-01-01','2026-01-31')
     on conflict do nothing`,
    [other, USER, CLIENT],
  );
  await pool.query(`update ${table} set invoice_id = $1 where id = $2`, [
    other,
    id,
  ]);
}

/** The draft is as it was: unsent, with no line written. */
async function untouched(id: string) {
  const { rows } = await pool.query(
    `select status, (select count(*)::int from invoice_line_items where invoice_id = $1) n
       from invoices where id = $1`,
    [id],
  );
  assert.deepEqual(rows, [{ status: 'draft', n: 0 }]);
}

test('an expense another invoice took rolls the send back', async () => {
  await seedExpense({ id: X(1) });
  const draft = await makeDraft();
  // The race, frozen at its worst moment: computed as unbilled, claimed since.
  await claimElsewhere('expenses', X(1));

  const { error } = await sendDraftRpc(draft, { expenses: [X(1)] });

  const { dbCode } = await import('../src/lib/errors.ts');
  assert.equal(dbCode(error), 'EXPENSE_ALREADY_INVOICED');
  await untouched(draft);
});

test('an entry another invoice took rolls the send back', async () => {
  await seedEntry({ id: E(1), hours: 2 });
  const draft = await makeDraft();
  await claimElsewhere('time_entries', E(1));

  const { error } = await sendDraftRpc(draft, { entries: [E(1)] });

  const { dbCode } = await import('../src/lib/errors.ts');
  assert.equal(dbCode(error), 'ENTRY_ALREADY_INVOICED');
  await untouched(draft);
});

test('an entry marked billed elsewhere since it was computed rolls the send back', async () => {
  await seedEntry({ id: E(1), hours: 2 });
  const draft = await makeDraft();
  await pool.query(
    'update time_entries set invoiced_elsewhere = true where id = $1',
    [E(1)],
  );

  const { error } = await sendDraftRpc(draft, { entries: [E(1)] });

  const { dbCode } = await import('../src/lib/errors.ts');
  assert.equal(dbCode(error), 'ENTRY_ALREADY_INVOICED');
  await untouched(draft);
});

test('an entry deleted since it was computed rolls the send back too', async () => {
  await seedEntry({ id: E(1), hours: 2 });
  const draft = await makeDraft();
  await pool.query('delete from time_entries where id=$1', [E(1)]);

  const { error } = await sendDraftRpc(draft, { entries: [E(1)] });

  const { dbCode } = await import('../src/lib/errors.ts');
  assert.equal(dbCode(error), 'ENTRY_ALREADY_INVOICED');
  await untouched(draft);
});

/* The race an edit can win: the route read what the draft held, then a save
   moved it to another draft before `send_draft` took the draft's lock. */
for (const [table, code, ids] of [
  ['time_entries', 'ENTRY_ALREADY_INVOICED', { entries: [E(1)] }],
  ['expenses', 'EXPENSE_ALREADY_INVOICED', { expenses: [X(1)] }],
] as const)
  test(`work another draft holds since it was computed rolls the send back: ${table}`, async () => {
    await seedEntry({ id: E(1), hours: 2 });
    await seedExpense({ id: X(1) });
    const draft = await makeDraft();
    const other = 'ff000000-0000-4000-8000-000000000008';
    await pool.query(
      `insert into invoices (id,user_id,client_id,invoice_number,sequence_no,period_start,period_end)
       values ($1,$2,$3,'INV-0800',800,'2026-09-01','2026-09-30')`,
      [other, USER, CLIENT],
    );
    await pool.query(`update ${table} set draft_id = $1`, [other]);

    const { error } = await sendDraftRpc(draft, ids);

    const { dbCode } = await import('../src/lib/errors.ts');
    assert.equal(dbCode(error), code);
    await untouched(draft);
  });

// ── refusals the database names ──────────────────────────────────

test('sending a draft that was sent meanwhile is INVOICE_STATUS_CHANGED', async () => {
  await seedEntry({ id: E(1) });
  const draft = await makeDraft();
  await pool.query(`update invoices set status = 'sent' where id = $1`, [
    draft,
  ]);

  const { error } = await sendDraftRpc(draft, {});
  const { dbCode } = await import('../src/lib/errors.ts');
  assert.equal(dbCode(error), 'INVOICE_STATUS_CHANGED');
});

test('every same-owner key and the one-timer index name an API code', async () => {
  const { dbCode } = await import('../src/lib/errors.ts');
  const { rows } = await pool.query(
    `select conname as name from pg_constraint where conname like '%\\_same\\_owner'
     union all select 'one_running_timer_per_user'`,
  );
  assert.ok(rows.length > 1);
  for (const { name } of rows)
    assert.ok(
      dbCode({ message: `violates constraint "${name}"` }),
      `${name} is missing from CONSTRAINT_CODES`,
    );
});

test('an expense never counts as earned or unbilled work; awaiting includes it', async () => {
  const { GET: stats } = await import('../src/app/api/v1/stats/route.ts');
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedEntry({ id: E(1), hours: 1 }); // 150 unbilled

  const before = await json(await stats(req('/stats?tz=UTC')));
  await seedExpense({ id: X(1), amount: 199 });
  const after = await json(await stats(req('/stats?tz=UTC')));
  assert.deepEqual(after.body.unbilled, before.body.unbilled);
  assert.deepEqual(after.body.month, before.body.month);
  assert.equal(after.body.earnedToday, before.body.earnedToday);

  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), {
    params: Promise.resolve({ id: inv.body.id }),
  });
  const sent = await json(await stats(req('/stats?tz=UTC')));
  assert.equal(sent.body.awaitingPayment, 349, 'the client owes both');
});

test('an expense on an issued invoice is locked; on a draft it is not', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  const { PATCH, DELETE } = await import(
    '../src/app/api/v1/expenses/[id]/route.ts'
  );
  await seedExpense({ id: X(1), amount: 199 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  // A draft: the expense stays editable, and the draft shows the edit.
  const draftEdit = await json(
    await PATCH(req('/e', { amount: 210 }, 'PATCH'), expenseCtx(X(1))),
  );
  assert.equal(draftEdit.status, 200);
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  const shown = await json(
    await detail(req('/invoices/x?tz=UTC'), {
      params: Promise.resolve({ id: inv.body.id }),
    }),
  );
  assert.equal(shown.body.expensesSubtotal, 210);

  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), {
    params: Promise.resolve({ id: inv.body.id }),
  });

  const edit = await json(
    await PATCH(req('/e', { amount: 1 }, 'PATCH'), expenseCtx(X(1))),
  );
  assert.equal(edit.status, 409);
  assert.equal(edit.body.code, 'EXPENSE_LOCKED');
  const del = await json(
    await DELETE(req('/e', undefined, 'DELETE'), expenseCtx(X(1))),
  );
  assert.equal(del.status, 409);
  assert.equal(del.body.code, 'EXPENSE_LOCKED');

  // The database holds the lock, not the route.
  await assert.rejects(
    pool.query('update expenses set amount = 1 where id=$1', [X(1)]),
    /billed on a sent invoice/,
  );
  const { rows } = await pool.query(
    'select amount::float a from expenses where id=$1',
    [X(1)],
  );
  assert.equal(rows[0].a, 210);
});

test('voiding releases expenses and keeps the voided lines as sent', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  const { PATCH } = await import('../src/app/api/v1/expenses/[id]/route.ts');
  await seedExpense({ id: X(1), amount: 199 });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const ctx = { params: Promise.resolve({ id: inv.body.id }) };
  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), ctx);
  await setStatus(req('/s', { status: 'void' }, 'PATCH'), {
    params: Promise.resolve({ id: inv.body.id }),
  });

  const edited = await json(
    await PATCH(req('/e', { amount: 5 }, 'PATCH'), expenseCtx(X(1))),
  );
  assert.equal(edited.status, 200, 'released, so editable again');
  assert.equal(edited.body.invoiceId, null);

  const { rows } = await pool.query(
    'select amount::float a from invoice_line_items where invoice_id=$1',
    [inv.body.id],
  );
  assert.equal(rows[0].a, 199, 'the voided record keeps what was sent');
});

test('deleting a draft leaves its expenses unbilled', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { DELETE: remove } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  await seedExpense({ id: X(1) });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );

  const res = await remove(req('/i', undefined, 'DELETE'), {
    params: Promise.resolve({ id: inv.body.id }),
  });
  assert.equal(res.status, 204);
  const { rows } = await pool.query('select invoice_id from expenses');
  assert.equal(rows[0].invoice_id, null);
});

test('the open list keeps a billed expense until its invoice is paid', async () => {
  const { GET: list } = await import('../src/app/api/v1/expenses/route.ts');
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedExpense({ id: X(1) });
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const ctx = () => ({ params: Promise.resolve({ id: inv.body.id }) });
  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), ctx());

  const sent = await json(await list(req('/expenses')));
  assert.equal(sent.body.expenses.length, 1);
  assert.equal(sent.body.expenses[0].invoiceNumber, inv.body.invoiceNumber);
  assert.equal(sent.body.expenses[0].invoiceStatus, 'sent');
  const unbilled = await json(await list(req('/expenses?status=unbilled')));
  assert.equal(unbilled.body.expenses.length, 0);

  await setStatus(req('/s', { status: 'paid' }, 'PATCH'), ctx());
  const paid = await json(await list(req('/expenses')));
  assert.equal(paid.body.expenses.length, 0, 'paid, it leaves the card');
});

// New invoice shows only what its draft would bill, so it needs the holder.
test('the unbilled list says which draft holds each expense', async () => {
  const { GET: list } = await import('../src/app/api/v1/expenses/route.ts');
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedExpense({ id: X(1) });
  const free = await json(await list(req('/expenses?status=unbilled')));
  assert.equal(free.body.expenses[0].draftId, null);
  const inv = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const held = await json(await list(req('/expenses?status=unbilled')));
  assert.equal(held.body.expenses[0].draftId, inv.body.id);
});

// ── recurring expenses ─────────────────────────────────────────────
const expenseLines = (body: {
  lineItems: { unit: string; spentOn?: string; amount: number }[];
}) => body.lineItems.filter((li) => li.unit === 'expense');

test('a recurring expense is on every invoice, dated the period end, never attached', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedExpense({ id: X(1), recurring: true, amount: 200 });

  const sept = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.deepEqual(
    expenseLines(sept.body).map((l) => [l.spentOn, l.amount]),
    [['2026-09-30', 200]],
  );

  const made = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(made.status, 201);
  const { rows } = await pool.query('select invoice_id from expenses');
  assert.equal(rows[0].invoice_id, null, 'it bills again next time');

  const oct = await json(
    await preview(
      req('/invoices/preview', {
        clientId: CLIENT,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
      }),
    ),
  );
  assert.deepEqual(
    expenseLines(oct.body).map((l) => l.spentOn),
    ['2026-10-31'],
  );
});

test('changing or deleting a recurring expense reaches only later invoices', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { PATCH, DELETE } = await import(
    '../src/app/api/v1/expenses/[id]/route.ts'
  );
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  await seedExpense({ id: X(1), recurring: true, amount: 200 });
  const made = await json(
    await create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await setStatus(req('/s', { status: 'sent' }, 'PATCH'), {
    params: Promise.resolve({ id: made.body.id }),
  });
  const frozen = async () =>
    (
      await pool.query(
        `select amount::float a from invoice_line_items
          where invoice_id=$1 and unit='expense'`,
        [made.body.id],
      )
    ).rows.map((r) => r.a);

  const edited = await json(
    await PATCH(req('/e', { amount: 250 }, 'PATCH'), expenseCtx(X(1))),
  );
  assert.equal(edited.status, 200, 'never locked: it was never attached');
  const next = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.deepEqual(
    expenseLines(next.body).map((l) => l.amount),
    [250],
  );
  assert.deepEqual(await frozen(), [200], 'the sent invoice keeps its line');

  await DELETE(req('/e', undefined, 'DELETE'), expenseCtx(X(1)));
  const after = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(expenseLines(after.body).length, 0);
  assert.deepEqual(await frozen(), [200]);

  await setStatus(req('/s', { status: 'void' }, 'PATCH'), {
    params: Promise.resolve({ id: made.body.id }),
  });
  assert.deepEqual(await frozen(), [200], 'voiding keeps the record');
});

test('a recurring expense can be left off one invoice', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await seedExpense({ id: X(1), recurring: true });
  const res = await json(
    await preview(
      req('/invoices/preview', {
        clientId: CLIENT,
        ...PERIOD,
        excludedExpenseIds: [X(1)],
      }),
    ),
  );
  assert.equal(expenseLines(res.body).length, 0);
});

test('the database refuses to attach a recurring expense', async () => {
  await seedExpense({ id: X(1), recurring: true });
  const { rows } = await pool.query(
    `insert into invoices (user_id,client_id,invoice_number,sequence_no,status,
       issue_date,period_start,period_end,subtotal,total,currency)
     values ($1,$2,'T-1',1,'draft','2026-09-30','2026-09-01','2026-09-30',0,0,'USD')
     returning id`,
    [USER, CLIENT],
  );
  await assert.rejects(
    pool.query('update expenses set invoice_id=$1 where id=$2', [
      rows[0].id,
      X(1),
    ]),
    /recurring_never_billed/,
  );
});

// ── rounding: the invoice and the home screen state the same cent ──

test('a half-cent entry bills the cent the Unbilled card shows', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  // 3603 s at $150/h is exactly $150.125. Postgres numeric rounds it to
  // 150.13; JS floating point lands a hair under and rounds to 150.12 — or
  // the reverse, depending on the pair. One in six timer durations at $150
  // is a half-cent case, so this is the common path, not a corner.
  await seedEntry({ id: E(1), hours: 3603 / 3600 });

  const res = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 200);

  const { rows } = await pool.query(
    'select amount from unbilled_by_client($1)',
    [USER],
  );
  assert.equal(
    res.body.total,
    Number(rows[0].amount),
    'the invoice and the home screen disagree about the same work',
  );
});

test('the default grouping totals what the Unbilled card shows', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  // Three 20-minute entries at $100 under distinct names, each its own line
  // in the default `entry` grouping (or `task`, with distinct names). Both
  // sides price each entry's printed 0.33 h: 3 × $33.00 = $99.00. This
  // guards against the rollup rounding once per (client, rate), which said
  // $100.00 beside an invoice's $99.99. The parity test never sees it because
  // it groups by project under one task name.
  for (const [n, task] of [
    [1, 'Design'],
    [2, 'Review'],
    [3, 'Deploy'],
  ] as const) {
    await seedEntry({ id: E(n), task, hours: 1 / 3, rateOverride: 100 });
  }

  const res = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  const { rows } = await pool.query(
    'select amount from unbilled_by_client($1)',
    [USER],
  );
  assert.equal(
    res.body.total,
    Number(rows[0].amount),
    'grouping mode changed the total; Unbilled could not have known',
  );
});

/** One more six-minute entry than PostgREST's `max_rows` returns to one read. */
const fillSeptember = () =>
  fill(pool, {
    userId: USER,
    projectId: PROJECT,
    from: '2026-09-01T08:00:00Z',
    n: 1001,
    minutes: 6,
  });

test('an invoice bills every entry in its period, past a thousand', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await fillSeptember();

  const res = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.entryCount, 1001);
  // 1001 x 0.1 h x $150.
  assert.equal(res.body.total, 15015);
});

test('an invoice bills every expense in its period, past a thousand', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await pool.query(
    `insert into expenses (user_id,client_id,spent_on,description,amount)
     select $1, $2, '2026-09-12', 'Postage', 1 from generate_series(1, 1001)`,
    [USER, CLIENT],
  );

  const res = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.expensesSubtotal, 1001);
});

test('an issued invoice reads back every line, past a thousand', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  await fillSeptember();

  const res = await json(
    await create(
      req('/invoices', { clientId: CLIENT, ...PERIOD, groupingMode: 'entry' }),
    ),
  );
  assert.equal(res.status, 201);

  const read = await json(
    await detail(req(`/invoices/${res.body.id}`), {
      params: Promise.resolve({ id: res.body.id }),
    }),
  );
  assert.equal(read.body.lineItems.length, 1001);
});

test('an invoice made in the evening west of UTC is dated today, not tomorrow', async () => {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  await seedEntry({ id: E(1), hours: 1 });

  // 8pm on the 29th in Los Angeles is already the 30th in UTC.
  mock.timers.enable({
    apis: ['Date'],
    now: new Date('2026-09-30T03:00:00Z'),
  });
  try {
    const res = await json(
      await create(
        req('/invoices', {
          clientId: CLIENT,
          ...PERIOD,
          tz: 'America/Los_Angeles',
        }),
      ),
    );
    assert.equal(res.status, 201);
    assert.equal(res.body.issueDate, '2026-09-29');
  } finally {
    mock.timers.reset();
  }
});

// ── the paid tier: the document ───────────────────────────────────
const configureBilling = () => {
  process.env.BILLING_LIVE = 'true';
  process.env.STRIPE_SECRET_KEY = 'sk_test_unused';
  process.env.STRIPE_PRICE_ID = 'price_yearly';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
};

/** The stored subscription mirror the webhook writes, at `status`. */
const subscribe = (status: string) =>
  pool.query(
    `insert into subscriptions (user_id, stripe_customer_id,
       stripe_subscription_id, status, current_period_end)
     values ($1, 'cus_me', 'sub_me', $2, now() + interval '1 year')
     on conflict (user_id) do update set status = excluded.status`,
    [USER, status],
  );

let entryNo = 0;
/** A fresh invoice, generated under whatever plan the user has now. */
async function generate(): Promise<string> {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const n = ++entryNo;
  const day = `2026-09-${String(n).padStart(2, '0')}`;
  await seedEntry({
    id: `018f0000-0000-7000-8000-0000000f${String(n).padStart(4, '0')}`,
    start: `${day}T09:00:00Z`,
  });
  // A day each, since two open drafts can't share one.
  const res = await json(
    await create(
      req('/invoices', { clientId: CLIENT, periodStart: day, periodEnd: day }),
    ),
  );
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

/** Both dispositions, and what the detail route tells the screen. */
async function opens(id: string) {
  const { GET: pdf } = await import(
    '../src/app/api/v1/invoices/[id]/pdf/route.ts'
  );
  const { GET: detail } = await import(
    '../src/app/api/v1/invoices/[id]/route.ts'
  );
  const params = { params: Promise.resolve({ id }) };
  const inline = await pdf(req(`/invoices/${id}/pdf`), params);
  const saved = await pdf(req(`/invoices/${id}/pdf?download=1`), params);
  const read = await json(await detail(req(`/invoices/${id}`), params));
  return {
    inline: inline.status,
    download: saved.status,
    code: inline.status === 402 ? (await inline.json()).code : null,
    canDownload: read.body.canDownload,
  };
}

const OPEN = { inline: 200, download: 200, code: null, canDownload: true };
const LOCKED = {
  inline: 402,
  download: 402,
  code: 'PAYMENT_REQUIRED',
  canDownload: false,
};

test('with billing not set up, or during beta, every invoice opens', async () => {
  for (const beta of [false, true]) {
    if (beta) {
      configureBilling();
      delete process.env.BILLING_LIVE;
    }
    const id = await generate();
    assert.deepEqual(await opens(id), OPEN, beta ? 'beta' : 'not set up');
  }
});

test('a free user cannot open the document, saved or viewed', async () => {
  configureBilling();
  const id = await generate();
  assert.deepEqual(await opens(id), LOCKED);
});

test('previewing and generating stay free', async () => {
  configureBilling();
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await seedEntry({ id: E(1) });
  const res = await preview(
    req('/invoices/preview', { clientId: CLIENT, ...PERIOD }),
  );
  assert.equal(res.status, 200);
  await generate();
});

test('a missing invoice is not found, not a paywall', async () => {
  configureBilling();
  const { GET: pdf } = await import(
    '../src/app/api/v1/invoices/[id]/pdf/route.ts'
  );
  const res = await pdf(req('/pdf'), {
    params: Promise.resolve({ id: 'cc000000-0000-4000-8000-0000000000ff' }),
  });
  assert.equal(res.status, 404);
});

test('a paying user opens invoices generated before they paid', async () => {
  configureBilling();
  const id = await generate();
  for (const status of ['active', 'past_due']) {
    await subscribe(status);
    assert.deepEqual(await opens(id), OPEN, status);
  }
});

test('canceling never locks an invoice generated while paying', async () => {
  configureBilling();
  await subscribe('active');
  const whilePaid = await generate();
  await subscribe('canceled');
  const afterwards = await generate();

  assert.deepEqual(await opens(whilePaid), OPEN);
  assert.deepEqual(await opens(afterwards), LOCKED);
});

// ── live drafts ───────────────────────────────────────────────────
/* A draft is the user's choices and the work it holds; its lines are priced
   on every read, which writes nothing, and it bills its work only when sent.
   Work in its period it doesn't hold is offered, never taken silently, and
   work dated in a period already sent is surfaced. */

const live = async () => ({
  create: (await import('../src/app/api/v1/invoices/route.ts')).POST,
  list: (await import('../src/app/api/v1/invoices/route.ts')).GET,
  detail: (await import('../src/app/api/v1/invoices/[id]/route.ts')).GET,
  pdf: (await import('../src/app/api/v1/invoices/[id]/pdf/route.ts')).GET,
  setStatus: (await import('../src/app/api/v1/invoices/[id]/status/route.ts'))
    .PATCH,
  addWork: (await import('../src/app/api/v1/invoices/[id]/work/route.ts')).POST,
});
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const D = (n: number) =>
  `018f0000-0000-7000-8000-0000000d${String(n).padStart(4, '0')}`;

/** Every row a draft could write, and when each last changed. */
async function footprint() {
  const { rows } = await pool.query(
    `select
       (select json_agg(json_build_object('id', id, 'invoice', invoice_id, 'at', updated_at) order by id) from time_entries) entries,
       (select json_agg(json_build_object('id', id, 'invoice', invoice_id, 'at', updated_at) order by id) from expenses) expenses,
       (select json_agg(json_build_object('id', id, 'at', updated_at, 'total', total) order by id) from invoices) invoices,
       (select count(*)::int from invoice_line_items) lines`,
  );
  return rows[0];
}

// ── sub-clients ───────────────────────────────────────────────────
const SUB_CLIENT = 'cc000000-0000-4000-8000-0000000000a1';
const SUB_PROJECT = 'bb000000-0000-4000-8000-0000000000a1';

/** Acme under Northwind at its own $165, with a project. */
async function seedSubClient() {
  await pool.query(
    `insert into sub_clients (id,user_id,client_id,name,hourly_rate)
     values ($1,$2,$3,'Acme',165)`,
    [SUB_CLIENT, USER, CLIENT],
  );
  await pool.query(
    `insert into projects (id,user_id,client_id,sub_client_id,name)
     values ($1,$2,$3,$4,'Storefront')`,
    [SUB_PROJECT, USER, CLIENT, SUB_CLIENT],
  );
}

const moveProject = async (subClientId: string | null) => {
  const { PATCH } = await import('../src/app/api/v1/projects/[id]/route.ts');
  const res = await PATCH(req('/projects/x', { subClientId }, 'PATCH'), {
    params: Promise.resolve({ id: PROJECT }),
  });
  assert.equal(res.status, 200);
};

test("an invoice for a client bills its sub-clients' time and its own, by sub-client when asked, frozen at send", async () => {
  const r = await live();
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await seedSubClient();
  await seedEntry({ id: D(1), hours: 2 });
  await seedEntry({ id: D(2), start: '2026-09-11T09:00:00Z' });
  await seedEntry({ id: D(3), start: '2026-09-12T09:00:00Z' });
  await seedEntry({
    id: D(4),
    start: '2026-09-13T09:00:00Z',
    rateOverride: 200,
  });
  await pool.query(
    'update time_entries set project_id = $1 where id = any($2)',
    [SUB_PROJECT, [D(2), D(3), D(4)]],
  );
  const lines = (body: { lineItems: any[] }) =>
    body.lineItems.map((li) => [
      li.description,
      li.quantity,
      li.unitPrice,
      li.rateSource,
    ]);
  const bySubClient = [
    ['Acme', 2, 165, 'sub_client'],
    ['Acme', 1, 200, 'entry'],
    ['Northwind', 2, 150, 'client'],
  ];
  const body = { clientId: CLIENT, ...PERIOD, groupingMode: 'sub_client' };

  const previewed = await json(await preview(req('/invoices/preview', body)));
  assert.equal(previewed.status, 200, JSON.stringify(previewed.body));
  assert.deepEqual(lines(previewed.body), bySubClient);
  assert.equal(previewed.body.total, 830);

  const inv = await json(await r.create(req('/invoices', body)));
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  assert.equal(inv.body.groupingMode, 'sub_client');
  await send(inv.body.id);
  const sent = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );

  // Renamed, re-rated and moved after the send: the invoice holds its own.
  await pool.query(
    `update sub_clients set name = 'Renamed', hourly_rate = 1 where id = $1`,
    [SUB_CLIENT],
  );
  await moveProject(SUB_CLIENT);
  const frozen = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );
  assert.deepEqual(
    frozen.body.lineItems.map((li: any) => [
      li.description,
      li.quantity,
      li.unitPrice,
    ]),
    bySubClient.map((l) => l.slice(0, 3)),
  );
  assert.deepEqual(frozen.body.lineItems, sent.body.lineItems);
  assert.equal(frozen.body.total, 830);
  assert.equal(frozen.body.billTo.name, 'Northwind');
});

test("moving a held project under its client's sub-client and back keeps its entries in the draft", async () => {
  const r = await live();
  await seedSubClient();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const draft = async () => {
    const { rows } = await pool.query(
      'select draft_id from time_entries where id = $1',
      [D(1)],
    );
    const got = await json(
      await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
    );
    return [rows[0].draft_id, got.body.total];
  };
  assert.deepEqual(await draft(), [inv.body.id, 300]);

  // Priced on read, so its time takes the sub-client's rate.
  await moveProject(SUB_CLIENT);
  assert.deepEqual(await draft(), [inv.body.id, 330]);
  await moveProject(null);
  assert.deepEqual(await draft(), [inv.body.id, 300]);
});

test('a draft holds what it was built with; later work is offered until added', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(inv.body.total, 300);

  await seedEntry({ id: D(2), start: '2026-09-30T20:00:00Z', hours: 1 });
  await seedEntry({ id: D(3), start: '2026-10-01T09:00:00Z', hours: 5 });
  await seedExpense({ id: D(10), amount: 40 });

  const got = await json(
    await r.detail(req(`/invoices/x?tz=UTC`), at(inv.body.id)),
  );
  assert.equal(got.status, 200);
  assert.equal(got.body.total, 300, 'later work does not join on its own');
  assert.equal(got.body.entryCount, 1);
  assert.deepEqual(
    got.body.newWork,
    { entries: 1, expenses: 1, hours: 1, amount: 190 },
    'the entry after the period is not its',
  );
  const listed = await json(await r.list(req('/invoices?tz=UTC')));
  assert.equal(listed.body.invoices[0].total, 300);

  const added = await r.addWork(req('/w?tz=UTC', {}), at(inv.body.id));
  assert.equal(added.status, 204);
  const after = await json(
    await r.detail(req(`/invoices/x?tz=UTC`), at(inv.body.id)),
  );
  assert.equal(after.body.total, 490);
  assert.equal(after.body.newWork, null);
});

test('work one draft holds is never built into another', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const first = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await seedEntry({ id: D(2), start: '2026-09-12T09:00:00Z', hours: 1 });
  const second = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(second.status, 201, 'two drafts may cover the same dates');
  assert.equal(second.body.total, 150, 'only the work the first did not hold');
  const firstNow = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(first.body.id)),
  );
  assert.equal(firstNow.body.newWork, null, 'nothing left to offer');

  await pool.query('delete from invoices where id = $1', [first.body.id]);
  const released = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(second.body.id)),
  );
  assert.equal(released.body.newWork.entries, 1, 'deleting a draft lets go');
});

test('an entry moved to another client leaves its draft', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  await seedEntry({ id: D(2), start: '2026-09-12T09:00:00Z', hours: 1 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await pool.query(
    `insert into clients (id, user_id, name) values ($1, $2, 'Other')`,
    [D(90), USER],
  );
  await pool.query(
    `insert into projects (id, user_id, client_id, name) values ($1, $2, $3, 'Other work')`,
    [D(91), USER, D(90)],
  );
  await pool.query('update time_entries set project_id = $1 where id = $2', [
    D(91),
    D(2),
  ]);
  const { rows } = await pool.query(
    'select draft_id from time_entries where id = $1',
    [D(2)],
  );
  assert.equal(rows[0].draft_id, null);
  const got = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );
  assert.equal(got.body.total, 300);
});

test('a project moved to another client takes its held entries out of the draft', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD }));
  await pool.query(
    `insert into clients (id, user_id, name) values ($1, $2, 'Other')`,
    [D(90), USER],
  );
  await pool.query('update projects set client_id = $1 where id = $2', [
    D(90),
    PROJECT,
  ]);
  const { rows } = await pool.query(
    'select draft_id from time_entries where id = $1',
    [D(1)],
  );
  assert.equal(rows[0].draft_id, null, 'free for the other client’s drafts');
});

test("an entry re-dated out of its draft's period leaves it", async () => {
  const r = await live();
  const { PATCH: edit } = await import(
    '../src/app/api/v1/entries/[id]/route.ts'
  );
  const october = { periodStart: '2026-10-01', periodEnd: '2026-10-31' };
  await seedEntry({ id: D(1), start: '2026-10-05T15:00:00Z' });
  await seedEntry({ id: D(2), start: '2026-10-06T15:00:00Z' });
  await r.create(req('/invoices', { clientId: CLIENT, ...october }));
  const redate = async (id: string, startedAt: string) => {
    const res = await edit(
      req(
        '/entries/x',
        { startedAt, endedAt: startedAt.replace('T15', 'T16') },
        'PATCH',
      ),
      at(id),
    );
    assert.equal(res.status, 200, JSON.stringify(await res.json()));
  };
  await redate(D(1), '2026-09-28T15:00:00Z');
  await redate(D(2), '2026-10-31T15:00:00Z');

  const { rows } = await pool.query(
    'select draft_id from time_entries where id = any($1) order by id',
    [[D(1), D(2)]],
  );
  assert.equal(rows[0].draft_id, null, 'September is outside the draft');
  assert.notEqual(rows[1].draft_id, null, 'still in October, still held');
});

test('reading a draft writes nothing', async () => {
  const r = await live();
  const { GET: stats } = await import('../src/app/api/v1/stats/route.ts');
  const { GET: exported } = await import(
    '../src/app/api/v1/exports/invoices/route.ts'
  );
  await seedEntry({ id: D(1), hours: 2 });
  await seedExpense({ id: D(10), amount: 40 });
  const inv = await json(
    await r.create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        manualLines: [{ description: 'Setup', amount: 200 }],
      }),
    ),
  );
  await seedEntry({ id: D(2), start: '2026-09-12T09:00:00Z', hours: 1 });
  const before = await footprint();
  assert.equal(before.lines, 1, 'a draft stores only its charges');
  assert.ok(
    before.entries.every((e: { invoice: string | null }) => !e.invoice) &&
      before.expenses.every((e: { invoice: string | null }) => !e.invoice),
    'and claims nothing',
  );

  for (const res of [
    await r.list(req('/invoices?tz=UTC')),
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
    await stats(req('/stats?tz=UTC')),
    await exported(req('/exports/invoices?tz=UTC')),
  ])
    assert.equal(res.status, 200);
  assert.deepEqual(await footprint(), before);
});

test("a draft follows its entries' edits, deletes and billable changes", async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  await seedEntry({ id: D(2), start: '2026-09-11T09:00:00Z', hours: 1 });
  await seedEntry({ id: D(3), start: '2026-09-12T09:00:00Z', hours: 1 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(inv.body.total, 600);

  await pool.query(
    `update time_entries set ended_at = started_at + interval '3 hours' where id = $1`,
    [D(1)],
  );
  await pool.query(
    'update time_entries set is_billable = false where id = $1',
    [D(2)],
  );
  await pool.query('delete from time_entries where id = $1', [D(3)]);

  const got = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );
  assert.equal(got.body.total, 450);
});

test('choices made on New invoice hold on every read', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        groupingMode: 'summary',
        summaryText: 'September retainer',
        schedules: ['project'],
        reference: 'PO-1',
        notes: 'Thanks',
        manualLines: [{ description: 'Setup', amount: 200 }],
      }),
    ),
  );
  await seedEntry({ id: D(2), start: '2026-09-12T09:00:00Z', hours: 1 });
  await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id));
  const got = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );

  assert.equal(got.body.summaryText, 'September retainer');
  assert.equal(got.body.reference, 'PO-1');
  assert.equal(got.body.notes, 'Thanks');
  assert.deepEqual(
    got.body.lineItems.map((l: { description: string; amount: number }) => [
      l.description,
      l.amount,
    ]),
    [
      ['September retainer', 300],
      ['Setup', 200],
    ],
  );
  assert.equal(got.body.supportingDetail.totalHours, 2);
  assert.ok(got.body.supportingDetail.project, 'the same tables are attached');
  assert.equal(got.body.total, 500);
});

test('marking a draft sent claims exactly the work it holds, and freezes it', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  await seedEntry({ id: D(3), start: '2026-10-02T09:00:00Z', hours: 1 });
  await seedExpense({ id: D(10), amount: 40 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await seedEntry({ id: D(2), start: '2026-09-12T09:00:00Z', hours: 1 });

  const read = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );
  const sent = await json(
    await r.setStatus(
      req('/s?tz=UTC', { status: 'sent' }, 'PATCH'),
      at(inv.body.id),
    ),
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.status, 'sent');
  assert.equal(sent.body.total, read.body.total);

  const { rows: claimed } = await pool.query(
    `select id from time_entries where invoice_id = $1
     union all select id from expenses where invoice_id = $1 order by id`,
    [inv.body.id],
  );
  assert.deepEqual(
    claimed.map((x) => x.id),
    [D(1), D(10)].sort(),
    'what it held, not the entry after its period or one it never took',
  );
  const { rows: held } = await pool.query(
    `select count(*)::int n from time_entries where draft_id is not null`,
  );
  assert.equal(held[0].n, 0, 'sending lets go of what it held');

  await seedEntry({ id: D(4), start: '2026-09-13T09:00:00Z', hours: 1 });
  const frozen = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );
  assert.deepEqual(frozen.body.lineItems, read.body.lineItems);
  assert.equal(frozen.body.total, read.body.total);
});

test('sending dates the invoice: issued that day where it was sent, due by its terms', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const termed = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const sent = await json(
    await r.setStatus(
      req('/s', { status: 'sent', sentAt: '2026-11-01T02:00:00Z' }, 'PATCH'),
      at(termed.body.id),
    ),
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.issueDate, '2026-11-01');
  assert.equal(sent.body.dueDate, '2026-12-01', 'Net 30 from the send');

  await seedEntry({ id: D(2), start: '2026-10-10T09:00:00Z', hours: 1 });
  // Pinned to the send, so the typed due date never falls in the past.
  const late = await on('2026-11-01', async () => {
    const typed = await json(
      await r.create(
        req('/invoices', {
          clientId: CLIENT,
          periodStart: '2026-10-01',
          periodEnd: '2026-10-31',
          tz: 'America/Los_Angeles',
          dueDate: '2026-11-15',
        }),
      ),
    );
    return json(
      await r.setStatus(
        req('/s', { status: 'sent', sentAt: '2026-11-01T02:00:00Z' }, 'PATCH'),
        at(typed.body.id),
      ),
    );
  });
  assert.equal(late.body.issueDate, '2026-10-31', 'the evening before, in LA');
  assert.equal(late.body.dueDate, '2026-11-15', 'the date the user typed');
});

test('a typed due date the issue date has passed is refused, not printed', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await on('2026-10-01', async () =>
    json(
      await r.create(
        req('/invoices', {
          clientId: CLIENT,
          ...PERIOD,
          dueDate: '2026-10-05',
        }),
      ),
    ),
  );
  assert.equal(inv.status, 201, JSON.stringify(inv.body));

  const shown = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );
  assert.deepEqual(
    shown.body.dueBeforeIssue,
    { download: true, send: true },
    'the client is told first',
  );
  const { GET: stats } = await import('../src/app/api/v1/stats/route.ts');
  const [stale] = (await json(await stats(req('/stats?tz=UTC')))).body.attention
    .staleDrafts;
  assert.deepEqual(
    stale.refuses,
    { download: true, send: true },
    'its Inbox row offers neither',
  );

  const pdf = await json(
    await r.pdf(req('/pdf?tz=UTC&download=1'), at(inv.body.id)),
  );
  assert.equal(pdf.status, 422);
  assert.equal(pdf.body.details.field, 'dueDate');

  const sent = await json(
    await r.setStatus(
      req('/s?tz=UTC', { status: 'sent' }, 'PATCH'),
      at(inv.body.id),
    ),
  );
  assert.equal(sent.status, 422);
  assert.equal(sent.body.details.field, 'dueDate');
  const { rows } = await pool.query('select status from invoices');
  assert.equal(rows[0].status, 'draft');
});

test('a PDF downloaded before its typed due date still sends after it', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await on('2026-10-01', async () =>
    json(
      await r.create(
        req('/invoices', {
          clientId: CLIENT,
          ...PERIOD,
          dueDate: '2026-10-05',
        }),
      ),
    ),
  );
  const pdf = await on('2026-10-02', () =>
    r.pdf(req('/pdf?tz=UTC&download=1'), at(inv.body.id)),
  );
  assert.equal(pdf.status, 200);

  const shown = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );
  assert.deepEqual(
    shown.body.dueBeforeIssue,
    { download: true, send: false },
    'the client holds a PDF due after it was issued',
  );
  assert.deepEqual(shown.body.refuses, { download: true, send: false });
  const sent = await json(
    await r.setStatus(
      req('/s?tz=UTC', { status: 'sent' }, 'PATCH'),
      at(inv.body.id),
    ),
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.issueDate, '2026-10-02');
  assert.equal(sent.body.dueDate, '2026-10-05');
});

test('sending keeps the dates the downloaded PDF printed', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const shown = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );
  await r.pdf(req('/pdf?tz=UTC&download=1'), at(inv.body.id));

  const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const sent = await json(
    await r.setStatus(
      req('/s', { status: 'sent', sentAt: later }, 'PATCH'),
      at(inv.body.id),
    ),
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.issueDate, shown.body.issueDate, 'as the PDF says');
  assert.equal(sent.body.dueDate, shown.body.dueDate);
});

// ── templates ──────────────────────────────────────────────────────
/** The template a PDF was drawn in, from the faces it embeds. */
function drawnIn(pdf: ArrayBuffer | Uint8Array) {
  const text = Buffer.from(pdf as ArrayBuffer).toString('latin1');
  if (text.includes('Outfit')) return 'modern';
  if (text.includes('EBGaramond')) return 'classic';
  if (text.includes('SpaceGrotesk')) return 'creative';
  return 'standard';
}
const chooseTemplate = (t: string) =>
  pool.query('update user_settings set invoice_template=$2 where user_id=$1', [
    USER,
    t,
  ]);

/* Each row is one draft sent: the templates its PDF was drawn in, in order
   (any read records the last, as a download does), the one chosen when Mark
   sent is pressed, and the one that freezes. */
test('a draft renders in the chosen template; Mark sent freezes the one its PDF was drawn in', async () => {
  const r = await live();
  const drawn = async (id: string) =>
    drawnIn(await (await r.pdf(req('/pdf?tz=UTC'), at(id))).arrayBuffer());

  for (const [n, month, what, viewed, chosen, frozen] of [
    [
      1,
      '09',
      'drawn in each, last Classic, then Modern chosen',
      ['standard', 'modern', 'creative', 'classic'],
      'modern',
      'classic',
    ],
    [2, '10', 'never drawn', [], 'creative', 'creative'],
  ] as const) {
    await seedEntry({
      id: D(n),
      start: `2026-${month}-10T09:00:00Z`,
      hours: 2,
    });
    const inv = await json(
      await r.create(
        req('/invoices', {
          clientId: CLIENT,
          periodStart: `2026-${month}-01`,
          periodEnd: `2026-${month}-30`,
        }),
      ),
    );
    const id = inv.body.id;
    assert.equal(inv.body.template, null, `${what}: a draft has none`);
    for (const t of viewed) {
      await chooseTemplate(t);
      assert.equal(await drawn(id), t, `${what}: a draft follows a change`);
    }
    await chooseTemplate(chosen);

    assert.equal((await send(id)).template, frozen, what);
    await chooseTemplate('standard');
    assert.equal(await drawn(id), frozen, `${what}: a sent invoice keeps it`);
    await assert.rejects(
      pool.query("update invoices set template='modern' where id=$1", [id]),
      what,
    );
  }
});

test('Mark sent refuses a draft with nothing on it', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await pool.query('delete from time_entries');

  const refused = await json(
    await r.setStatus(
      req('/s?tz=UTC', { status: 'sent' }, 'PATCH'),
      at(inv.body.id),
    ),
  );
  assert.equal(refused.status, 422);
  assert.equal(refused.body.code, 'VALIDATION_FAILED');
  await untouched(inv.body.id);
});

test('a draft downloaded, then given new work, is sent as it holds', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await r.pdf(req('/pdf?tz=UTC&download=1'), at(inv.body.id));
  await seedEntry({ id: D(2), start: '2026-09-12T09:00:00Z', hours: 1 });

  const sent = await json(
    await r.setStatus(
      req('/s?tz=UTC', { status: 'sent' }, 'PATCH'),
      at(inv.body.id),
    ),
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.total, 300);
});

test('unbilled work dated in a sent period is late; billed, unbillable or voided is not', async () => {
  const r = await live();
  const { GET: stats } = await import('../src/app/api/v1/stats/route.ts');
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await r.setStatus(
    req('/s?tz=UTC', { status: 'sent' }, 'PATCH'),
    at(inv.body.id),
  );

  await seedEntry({
    id: D(2),
    start: '2026-09-20T15:00:00Z',
    task: 'Forgot',
    hours: 1.5,
  });
  await seedEntry({
    id: D(3),
    start: '2026-09-21T15:00:00Z',
    billable: false,
  });
  await seedEntry({ id: D(4), start: '2026-10-02T15:00:00Z' });

  const late = async () =>
    (await json(await stats(req('/stats?tz=UTC')))).body.attention.lateEntries;
  assert.deepEqual(await late(), [
    {
      entryId: D(2),
      taskName: 'Forgot',
      startedAt: '2026-09-20T15:00:00.000Z',
      hours: 1.5,
      clientId: CLIENT,
      clientName: 'Northwind',
      invoiceId: inv.body.id,
      invoiceNumber: inv.body.invoiceNumber,
      ...PERIOD,
    },
  ]);

  await r.setStatus(req('/s', { status: 'void' }, 'PATCH'), at(inv.body.id));
  assert.deepEqual(await late(), []);
});

/* The rule's cases are core's table (`live-draft.test.ts`); this holds what
   the route adds: the clients and drafts it loads. */
test('/stats lists clients ready to invoice, from the clients, entries and drafts it loads', async () => {
  const r = await live();
  const { GET: stats } = await import('../src/app/api/v1/stats/route.ts');
  const { PATCH: setStatus } = await import(
    '../src/app/api/v1/invoices/[id]/status/route.ts'
  );
  const { lastEndedPeriod, localDateKey, addDays } = await import(
    '@stint/core'
  );
  const period = lastEndedPeriod(localDateKey(new Date(), 'UTC'), {
    period: 'monthly',
  });
  await pool.query(`update clients set billing_period = 'monthly'`);
  const day = addDays(period.periodStart, 1);
  await seedEntry({ id: D(1), start: `${day}T12:00:00Z`, hours: 2 });

  const due = async () =>
    (await json(await stats(req('/stats?tz=UTC')))).body.attention.unbilledDue;
  const row = {
    clientId: CLIENT,
    clientName: 'Northwind',
    amount: 300,
    currency: 'USD',
    ...period,
  };
  assert.deepEqual(await due(), [row]);

  await pool.query(`update clients set hourly_rate = 0, currency = 'EUR'`);
  assert.deepEqual(
    await due(),
    [{ ...row, amount: 0, currency: 'EUR' }],
    "a $0 rate counts as $0, in the client's currency",
  );
  await pool.query(`update clients set hourly_rate = 150, currency = null`);

  await pool.query(`update clients set archived_at = now()`);
  assert.deepEqual(await due(), [], 'an archived client is never due');
  await pool.query(`update clients set archived_at = null`);

  const draft = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...period })),
  );
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  assert.deepEqual(await due(), [], 'a draft it loads covers it');

  const setTo = async (id: string, status: string) => {
    const res = await setStatus(req('/s', { status }, 'PATCH'), {
      params: Promise.resolve({ id }),
    });
    assert.equal(res.status, 200);
  };
  await setTo(draft.body.id, 'sent');
  await setTo(draft.body.id, 'void');
  assert.deepEqual(await due(), [row], 'voiding brings it back');

  const billed = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...period })),
  );
  await setTo(billed.body.id, 'sent');
  await setTo(billed.body.id, 'paid');
  await seedEntry({ id: D(2), start: `${day}T15:00:00Z`, hours: 1 });
  assert.deepEqual(await due(), [], 'a paid invoice stops it');
});

/* The evening after the period in UTC is its last day in Los Angeles: read
   in the device's zone, the row would miss work its invoice bills. */
test('/stats reads clients ready to invoice in the billing zone', async () => {
  const { GET: stats } = await import('../src/app/api/v1/stats/route.ts');
  const { lastEndedPeriod, localDateKey, addDays } = await import(
    '@stint/core'
  );
  await pool.query(
    `update user_settings set billing_time_zone='America/Los_Angeles' where user_id=$1`,
    [USER],
  );
  const period = lastEndedPeriod(
    localDateKey(new Date(), 'America/Los_Angeles'),
    { period: 'monthly' },
  );
  await pool.query(`update clients set billing_period = 'monthly'`);
  await seedEntry({
    id: D(1),
    start: `${addDays(period.periodEnd, 1)}T03:00:00Z`,
    hours: 1,
  });

  const res = await json(await stats(req('/stats?tz=UTC')));
  assert.deepEqual(res.body.attention.unbilledDue, [
    {
      clientId: CLIENT,
      clientName: 'Northwind',
      amount: 150,
      currency: 'USD',
      ...period,
    },
  ]);
});

// ── reminder emails ────────────────────────────────────────────────
/* The day after September ends: the month is ready to invoice, and an
   invoice due Sep 23 turns overdue past the inbox's 7-day grace. Which
   items count, and their words, are core's table (`reminders.test.ts`);
   this holds the reads, the secret and the once-only claim. */
const REMINDER_DAY = '2026-10-01T15:00:00Z';

/** The reminder job's answer to a run, and the `kind:ref` and subject of
 *  each email the mail service took. `answer` is its reply to each send.
 *  It reads as `service_role`, as `serviceClient()` does in production,
 *  so a missing grant fails here. */
async function runReminders(
  auth = 'Bearer cron-test',
  answer = (_n: number) => new Response('{}'),
) {
  const { GET } = await import('../src/app/api/v1/cron/reminders/route.ts');
  const mailed: string[] = [];
  const subjects: string[] = [];
  let n = 0;
  (globalThis as any).__TEST_MAIL__ = async (_: string, init: RequestInit) => {
    const res = answer(n++);
    const key =
      (init.headers as Record<string, string>)['idempotency-key'] ?? '';
    if (res.ok) {
      mailed.push(key.slice(USER.length + 1));
      subjects.push(JSON.parse(String(init.body)).subject);
    }
    return res;
  };
  const asServer = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    options: '-c role=service_role',
  });
  (globalThis as any).__TEST_DB__ = makeDb(asServer, null);
  const res = await json(
    await GET(
      new Request('http://t/api/v1/cron/reminders', {
        headers: { authorization: auth, 'x-stint-now': REMINDER_DAY },
      }),
    ),
  ).finally(() => asServer.end());
  return { ...res, mailed, subjects };
}

async function seedReminders() {
  process.env.CRON_SECRET = 'cron-test';
  process.env.RESEND_API_KEY = 're_test';
  await pool.query('delete from private.reminders_sent');
  await pool.query(`update clients set billing_period = 'monthly'`);
  await seedEntry({ id: E(1), hours: 2 });
  // The late invoice's client has no unbilled time to take a name from.
  await pool.query(
    `insert into clients (id,user_id,name) values ($1,$2,'Fabrikam')`,
    [LATE_CLIENT, USER],
  );
  await pool.query(
    `insert into invoices
       (id,user_id,client_id,client_name,invoice_number,sequence_no,status,
        issue_date,due_date,period_start,period_end,subtotal,tax_rate,
        tax_amount,total,currency,grouping_mode)
     values ($3,$1,$2,'Fabrikam',
       'INV-0042',42,'sent','2026-08-24','2026-09-23','2026-08-01',
       '2026-08-31',1200,0,0,1200,'USD','entry')`,
    [USER, LATE_CLIENT, OVERDUE_INVOICE],
  );
  // Another account, reminders off, with its own late invoice: only a read
  // that forgets its account would mail it.
  await pool.query(
    `insert into auth.users (id,email) values ($1,'other@test') on conflict do nothing`,
    [OTHER_USER],
  );
  await pool.query(
    'update user_settings set invoice_reminders = false where user_id = $1',
    [OTHER_USER],
  );
  await pool.query(
    `insert into clients (id,user_id,name) values ($1,$2,'Contoso')`,
    [OTHERS_CLIENT, OTHER_USER],
  );
  await pool.query(
    `insert into invoices
       (id,user_id,client_id,client_name,invoice_number,sequence_no,status,
        issue_date,due_date,period_start,period_end,subtotal,tax_rate,
        tax_amount,total,currency,grouping_mode)
     values ('ff000000-0000-4000-8000-0000000000f9',$1,$2,'Contoso',
       'INV-0007',7,'sent','2026-08-24','2026-09-23','2026-08-01',
       '2026-08-31',500,0,0,500,'USD','entry')`,
    [OTHER_USER, OTHERS_CLIENT],
  );
}

const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const OTHERS_CLIENT = 'cc000000-0000-4000-8000-0000000000f3';
const LATE_CLIENT = 'cc000000-0000-4000-8000-0000000000f2';
const OVERDUE_INVOICE = 'ff000000-0000-4000-8000-000000000001';
const DUE_KEY = `due:${CLIENT}:2026-09-01`;
const OVERDUE_KEY = `overdue:${OVERDUE_INVOICE}`;

test('the reminder job answers only the scheduler', async () => {
  await seedReminders();
  assert.equal((await runReminders('Bearer wrong')).status, 401);
  delete process.env.CRON_SECRET;
  const unset = await runReminders('Bearer ');
  assert.equal(unset.status, 401, 'no secret refuses everyone');
  assert.deepEqual(unset.mailed, []);
});

test('each fresh due and overdue item is emailed once, however often the job runs', async () => {
  await seedReminders();
  const first = await runReminders();
  assert.deepEqual(first.body, { sent: 2 });
  assert.deepEqual(first.mailed, [DUE_KEY, OVERDUE_KEY], 'only its own');
  assert.match(
    first.subjects[1] ?? '',
    /to Fabrikam/,
    'named from the invoice',
  );
  assert.deepEqual((await runReminders()).mailed, [], 'never a second time');
});

test('a send that fails stops only itself, and is tried again on the next run', async () => {
  await seedReminders();
  for (const [what, fail, went] of [
    ['the service refuses one', true, [OVERDUE_KEY]],
    ['no mail service is set', false, []],
  ] as const) {
    await pool.query('delete from private.reminders_sent');
    if (!fail) delete process.env.RESEND_API_KEY;
    try {
      const first = await runReminders(undefined, (n) =>
        fail && n === 0
          ? new Response('down', { status: 500 })
          : new Response('{}'),
      );
      assert.equal(first.status, 500, what);
      assert.deepEqual(first.mailed, went, `${what}: the rest still go`);
    } finally {
      process.env.RESEND_API_KEY = 're_test';
    }
    assert.deepEqual(
      (await runReminders()).mailed,
      [DUE_KEY, OVERDUE_KEY].filter((k) => !went.includes(k as never)),
      `${what}: tried again`,
    );
  }
});

test('no reminder past the daily limit, nor to an account that turned them off', async () => {
  await seedReminders();
  await pool.query(
    `insert into private.reminders_sent (user_id,kind,ref)
     select $1, 'due', 'earlier:' || n from generate_series(1, 50) n`,
    [USER],
  );
  assert.deepEqual((await runReminders()).mailed, [], '50 in 24 hours');

  await pool.query('delete from private.reminders_sent');
  await pool.query(
    'update user_settings set invoice_reminders = false where user_id = $1',
    [USER],
  );
  try {
    assert.deepEqual((await runReminders()).mailed, [], 'turned off');
  } finally {
    await pool.query(
      'update user_settings set invoice_reminders = true where user_id = $1',
      [USER],
    );
  }
});

test('a draft is stale by its period end, at the total of the work it holds', async () => {
  const r = await live();
  const { GET: stats } = await import('../src/app/api/v1/stats/route.ts');
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await seedEntry({ id: D(2), start: '2026-09-12T09:00:00Z', hours: 1 });
  // Generated today, for a period that ended long ago.
  const stale = (await json(await stats(req('/stats?tz=UTC')))).body.attention
    .staleDrafts;
  assert.deepEqual(
    stale.map((d: { invoiceId: string; amount: number }) => [
      d.invoiceId,
      d.amount,
    ]),
    [[inv.body.id, 300]],
  );
  assert.deepEqual(stale[0].refuses, { download: false, send: false });
});

test('an unrated entry shows on the draft by name; its PDF and Mark sent refuse', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await pool.query('update clients set hourly_rate = null');
  await pool.query('update user_settings set default_hourly_rate = null');

  const got = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(inv.body.id)),
  );
  assert.equal(got.status, 200);
  assert.deepEqual(
    got.body.unratedEntries.map(
      (e: { id: string; taskName: string; startedAt: string }) => [
        e.id,
        e.taskName,
        Date.parse(e.startedAt),
      ],
    ),
    [[D(1), 'Work', Date.parse('2026-09-10T09:00:00Z')]],
  );
  assert.equal(got.body.total, 0, 'never the total it was generated with');

  for (const res of [
    await r.pdf(req('/pdf?tz=UTC'), at(inv.body.id)),
    await r.setStatus(
      req('/s?tz=UTC', { status: 'sent' }, 'PATCH'),
      at(inv.body.id),
    ),
  ]) {
    const body = await json(res);
    assert.equal(body.status, 400);
    assert.equal(body.body.code, 'NO_RATE_CONFIGURED');
  }
  await untouched(inv.body.id);
  const { rows } = await pool.query(
    'select downloaded_snapshot from invoices where id = $1',
    [inv.body.id],
  );
  assert.equal(rows[0].downloaded_snapshot, null, 'no render was recorded');
});

test('a draft with no zone is sent only with one, and keeps it', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await pool.query('update invoices set tz = null');

  const refused = await json(
    await r.setStatus(req('/s', { status: 'sent' }, 'PATCH'), at(inv.body.id)),
  );
  assert.equal(refused.status, 422);
  assert.equal(refused.body.code, 'VALIDATION_FAILED');
  await untouched(inv.body.id);

  const sent = await json(
    await r.setStatus(
      req('/s?tz=America/New_York', { status: 'sent' }, 'PATCH'),
      at(inv.body.id),
    ),
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const { rows } = await pool.query('select tz from invoices');
  assert.deepEqual(rows, [{ tz: 'America/New_York' }]);
});

/* The zone decides which entries a draft bills, so a typo coerced to UTC
   would show and send the wrong work. */
test('an invalid timezone is rejected on every route that derives a draft', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  const inv = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  await pool.query('update invoices set tz = null');
  const q = '?tz=Mars/Olympus_Mons';

  for (const res of [
    await r.list(req(`/invoices${q}`)),
    await r.detail(req(`/invoices/x${q}`), at(inv.body.id)),
    await r.pdf(req(`/invoices/x/pdf${q}`), at(inv.body.id)),
    await r.setStatus(
      req(`/s${q}`, { status: 'sent' }, 'PATCH'),
      at(inv.body.id),
    ),
  ]) {
    const body = await json(res);
    assert.equal(body.status, 422, JSON.stringify(body.body));
    assert.equal(body.body.code, 'VALIDATION_FAILED');
  }
  const { rows } = await pool.query('select tz, status from invoices');
  assert.deepEqual(rows, [{ tz: null, status: 'draft' }]);
});

test('a draft built beside an open one is what its preview showed, on its first read', async () => {
  const r = await live();
  await seedEntry({ id: D(1), start: '2026-08-10T09:00:00Z', hours: 1 });
  await seedEntry({ id: D(2), hours: 1 });
  const august = await json(
    await r.create(
      req('/invoices', {
        clientId: CLIENT,
        periodStart: '2026-08-01',
        periodEnd: '2026-08-31',
      }),
    ),
  );
  await seedExpense({ id: D(10), spentOn: '2026-08-20', amount: 40 });

  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  const approved = await json(
    await preview(req('/invoices/preview', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(approved.body.total, 190, 'the preview is what generates');
  const september = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  assert.equal(
    september.body.total,
    190,
    'the expense logged after August was built is free to take',
  );
  const read = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(september.body.id)),
  );
  assert.equal(read.body.total, 190);
  const aug = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(august.body.id)),
  );
  assert.equal(aug.body.total, 150);
  assert.equal(aug.body.newWork, null, 'September holds it now');
});

// ── billing time zone ──────────────────────────────────────────────
/** Generates an invoice from a device in `device`, returning its entry ids
 *  and the zone it stored. */
async function generateFrom(
  device: string,
  period: { periodStart: string; periodEnd: string } = PERIOD,
) {
  const { POST: create } = await import('../src/app/api/v1/invoices/route.ts');
  const res = await json(
    await create(req('/invoices', { clientId: CLIENT, ...period, tz: device })),
  );
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { rows } = await pool.query('select tz from invoices where id=$1', [
    res.body.id,
  ]);
  return {
    id: res.body.id as string,
    issueDate: res.body.issueDate as string,
    entryIds: (res.body.lineItems as { entryIds: string[] }[])
      .flatMap((l) => l.entryIds)
      .sort(),
    tz: rows[0].tz as string,
  };
}

const billIn = (zone: string | null) =>
  pool.query('update user_settings set billing_time_zone=$1 where user_id=$2', [
    zone,
    USER,
  ]);

/* The issue's case: work at 11:30 PM Sep 30 Pacific is Oct 1 in Lisbon, so
   an invoice read in the device's zone left it out of September there and
   out of October back home. */
test('an invoice covers the same entries wherever it is generated', async () => {
  await billIn('America/Los_Angeles');
  await seedEntry({ id: E(1), start: '2026-10-01T06:30:00Z' }); // Sep 30, 11:30 PM PDT
  await seedEntry({ id: E(2), start: '2026-09-01T06:30:00Z' }); // Aug 31, 11:30 PM PDT

  const lisbon = await generateFrom('Europe/Lisbon');
  assert.deepEqual(lisbon.entryIds, [E(1)]);
  assert.equal(lisbon.tz, 'America/Los_Angeles');

  await pool.query('delete from invoices');
  const home = await generateFrom('America/Los_Angeles');
  assert.deepEqual(home.entryIds, lisbon.entryIds);
});

test('the period and issue date are read in the billing zone, not the device’s', async () => {
  await billIn('America/New_York');
  // Oct 1 in New York, Sep 30 on the Los Angeles device.
  await seedEntry({ id: E(1), start: '2026-10-01T04:30:00Z' });

  const oct = await generateFrom('America/Los_Angeles', OCTOBER);
  assert.equal(oct.tz, 'America/New_York');
  assert.deepEqual(oct.entryIds, [E(1)]);

  const { localDateKey } = await import('@stint/core');
  assert.equal(oct.issueDate, localDateKey(new Date(), 'America/New_York'));
});

/* Drafts generated before drafts stored a zone have none: read in the
   device's, they kept the gap this closes. */
test('a draft with no zone of its own is read and sent in the billing zone', async () => {
  const r = await live();
  await billIn('America/Los_Angeles');
  await seedEntry({ id: E(1), start: '2026-10-01T06:30:00Z' }); // Sep 30, 11:30 PM PDT
  const { id } = await generateFrom('America/Los_Angeles');
  await pool.query('update invoices set tz = null');

  const read = await json(await r.list(req('/invoices?tz=Europe/Lisbon')));
  assert.equal(read.body.invoices[0].total, 150);
  const sent = await json(
    await r.setStatus(
      req('/s?tz=Europe/Lisbon', { status: 'sent' }, 'PATCH'),
      at(id),
    ),
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const { rows } = await pool.query('select tz from invoices');
  assert.deepEqual(rows, [{ tz: 'America/Los_Angeles' }]);
});

test('an edit from another zone keeps the draft in the billing zone', async () => {
  await billIn('America/Los_Angeles');
  await seedEntry({ id: E(1), start: '2026-10-01T06:30:00Z' }); // Sep 30, 11:30 PM PDT
  const { id } = await generateFrom('America/Los_Angeles');
  const { PATCH } = await import('../src/app/api/v1/invoices/[id]/route.ts');
  const res = await json(
    await PATCH(
      req(
        '/invoices/x',
        { clientId: CLIENT, ...PERIOD, tz: 'Europe/Lisbon' },
        'PATCH',
      ),
      at(id),
    ),
  );
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.total, 150);
  const { rows } = await pool.query('select tz from invoices');
  assert.deepEqual(rows, [{ tz: 'America/Los_Angeles' }]);
});

test('the preview reads the same zone the invoice will', async () => {
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await billIn('America/Los_Angeles');
  await seedEntry({ id: E(1), start: '2026-10-01T06:30:00Z' });
  const res = await json(
    await preview(
      req('/invoices/preview', {
        clientId: CLIENT,
        ...PERIOD,
        tz: 'Europe/Lisbon',
      }),
    ),
  );
  assert.equal(res.body.entryCount, 1);
});

// ── editing a draft ───────────────────────────────────────────────
const edit = async (id: string, body: unknown) => {
  const { PATCH } = await import('../src/app/api/v1/invoices/[id]/route.ts');
  return json(await PATCH(req('/invoices/x', body, 'PATCH'), at(id)));
};

/* Each refusal, one row. */
test('an edit is refused for another client, or an issued or missing invoice', async () => {
  const r = await live();
  await seedEntry({ id: D(1), hours: 2 });
  await seedEntry({ id: D(2), start: '2026-10-05T09:00:00Z', hours: 1 });
  const september = await json(
    await r.create(req('/invoices', { clientId: CLIENT, ...PERIOD })),
  );
  const other = 'cc000000-0000-4000-8000-000000000002';
  await pool.query(
    `insert into clients (id,user_id,name) values ($1,$2,'Contoso')`,
    [other, USER],
  );
  const sent = await json(
    await r.create(
      req('/invoices', {
        clientId: CLIENT,
        periodStart: '2026-08-01',
        periodEnd: '2026-08-31',
        manualLines: [{ description: 'Deposit', amount: 50 }],
      }),
    ),
  );
  await send(sent.body.id);

  for (const [what, id, body, status, code] of [
    [
      'another client',
      september.body.id,
      { clientId: other, ...PERIOD },
      422,
      'VALIDATION_FAILED',
    ],
    [
      'an issued invoice',
      sent.body.id,
      { clientId: CLIENT, ...PERIOD },
      409,
      'INVOICE_STATUS_CHANGED',
    ],
    [
      'a missing invoice',
      D(99),
      { clientId: CLIENT, ...PERIOD },
      404,
      'ENTRY_NOT_FOUND',
    ],
  ] as const) {
    const res = await edit(id, body);
    assert.equal(res.status, status, what);
    assert.equal(res.body.code, code, what);
  }
});

/* Two edits of one draft: the first picks nothing, so the draft keeps its
   payment details; the second is every choice, which its preview (the draft's
   own held work included) totals before it is written. */
test('editing a draft writes every choice but its client, and keeps its number', async () => {
  const r = await live();
  const { POST: createProfile } = await import(
    '../src/app/api/v1/payment-profiles/route.ts'
  );
  const { POST: preview } = await import(
    '../src/app/api/v1/invoices/preview/route.ts'
  );
  await createProfile(req('/pp', { name: 'ACH', accountNumber: '111' }));
  await seedEntry({ id: D(1), hours: 2 });
  await seedEntry({ id: D(2), start: '2026-10-05T09:00:00Z', hours: 1 });
  await seedExpense({ id: D(10), spentOn: '2026-10-06', amount: 40 });
  await seedExpense({ id: D(11), spentOn: '2026-09-12', amount: 30 });
  const made = await json(
    await r.create(
      req('/invoices', {
        clientId: CLIENT,
        ...PERIOD,
        manualLines: [{ description: 'Setup', amount: 50 }],
      }),
    ),
  );
  const wire = await json(
    await createProfile(
      req('/pp', { name: 'Wire', accountNumber: '222', isDefault: true }),
    ),
  );

  const kept = await edit(made.body.id, { clientId: CLIENT, ...PERIOD });
  assert.deepEqual(kept.body.paymentDetails, made.body.paymentDetails);

  const choices = {
    clientId: CLIENT,
    periodStart: '2026-09-01',
    periodEnd: '2026-10-31',
    groupingMode: 'summary',
    summaryText: 'Consulting',
    schedules: ['project'],
    manualLines: [{ description: 'Deposit', amount: 25 }],
    excludedExpenseIds: [D(10)],
    dueDate: '2099-01-15',
    reference: 'PO-7',
    notes: 'Thanks',
    paymentProfileId: wire.body.id,
    tz: 'UTC',
  };
  const shown = await json(
    await preview(
      req('/invoices/preview', { ...choices, draftId: made.body.id }),
    ),
  );
  const edited = await edit(made.body.id, choices);
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.invoiceNumber, made.body.invoiceNumber);
  assert.equal(
    edited.body.total,
    505,
    'three hours, the deposit, the held expense',
  );
  assert.equal(shown.body.total, edited.body.total, 'as its preview showed');
  const fields = edited.body.paymentDetails.fields as {
    label: string;
    value: string;
  }[];
  assert.ok(fields.some((f) => f.value.endsWith('222')));
  assert.deepEqual(fields.at(-1), {
    label: 'Payment reference',
    value: made.body.invoiceNumber,
  });

  const read = await json(
    await r.detail(req('/invoices/x?tz=UTC'), at(made.body.id)),
  );
  assert.equal(read.body.periodEnd, '2026-10-31');
  assert.equal(read.body.summaryText, 'Consulting');
  assert.equal(read.body.reference, 'PO-7');
  assert.equal(read.body.notes, 'Thanks');
  assert.ok(read.body.supportingDetail.project);
  assert.deepEqual(read.body.choices, {
    dueDate: '2099-01-15',
    excludedExpenseIds: [D(10)],
    manualLines: [{ description: 'Deposit', amount: 25 }],
  });
  const { rows } = await pool.query(
    'select next_invoice_number n from user_settings where user_id = $1',
    [USER],
  );
  assert.equal(rows[0].n, 2, 'an edit takes no number');
});
