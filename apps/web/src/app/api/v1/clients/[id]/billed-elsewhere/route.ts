import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { billedElsewhere, billingZone, countEntries } from '@stint/core';
import { BilledElsewhereQuery, SetBilledElsewhere } from '@stint/schema';
import { requireSession } from '@/lib/auth';
import { ApiError, handle } from '@/lib/errors';
import { parseBody, parseQuery } from '@/lib/validate';
import { clientProjectIds, loadSettings } from '@/lib/drafts';
import { selectAll } from '@/lib/select-all';
import { ENTRY_COLUMNS, toEntry, type EntryRow } from '@/lib/rows';

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/v1/clients/:id/billed-elsewhere
 *
 * Writes nothing: the date the client reads as billed through, and what
 * `PUT` with `?through` would mark and unmark, for the confirmation that
 * counts them.
 */
export const GET = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { tz, through } = parseQuery(req, BilledElsewhereQuery);
  const scope = await clientScope(db, (await ctx.params).id, tz);
  return NextResponse.json(await read(scope, through ?? null));
});

/**
 * PUT /api/v1/clients/:id/billed-elsewhere
 *
 * Leaves the client's finished entries on no invoice marked exactly when
 * they start on or before `through`, so one date both marks and undoes.
 * Which entries change is `billedElsewhere`'s answer, the one `GET` counts,
 * written by id. Each update is idempotent and guarded by the flag it
 * flips and `invoice_id is null`, so an entry invoiced since the read is
 * left alone and a request that fails partway is finished by pressing
 * again. Answers `GET`'s shape, read after the write.
 */
export const PUT = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { tz } = parseQuery(req, BilledElsewhereQuery);
  const { through } = await parseBody(req, SetBilledElsewhere);
  const scope = await clientScope(db, (await ctx.params).id, tz);
  const { marks, unmarks } = billedElsewhere(
    await unbilled(scope),
    through,
    scope.zone,
  );
  await flag(db, marks, true);
  await flag(db, unmarks, false);
  return NextResponse.json(await read(scope, through));
});

/** Ids per update, so the filter stays well inside a URL's length. */
const CHUNK = 200;

async function flag(
  db: SupabaseClient,
  entries: readonly { id: string }[],
  invoicedElsewhere: boolean,
) {
  for (let i = 0; i < entries.length; i += CHUNK) {
    const { error } = await db
      .from('time_entries')
      .update({ invoiced_elsewhere: invoicedElsewhere })
      .in(
        'id',
        entries.slice(i, i + CHUNK).map((e) => e.id),
      )
      .is('invoice_id', null)
      .eq('invoiced_elsewhere', !invoicedElsewhere);
    if (error) throw error;
  }
}

/** The client's projects, which its entries are read by, and the zone its
 *  days are in. A client that isn't the caller's is a 404. */
async function clientScope(db: SupabaseClient, clientId: string, tz: string) {
  const { data, error } = await db
    .from('clients')
    .select('id')
    .eq('id', clientId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError('ENTRY_NOT_FOUND', 'Client not found');
  const [projectIds, settings] = await Promise.all([
    clientProjectIds(db, clientId),
    loadSettings(db),
  ]);
  return { db, projectIds, zone: billingZone(settings, tz) };
}
type Scope = Awaited<ReturnType<typeof clientScope>>;

/** The client's entries on no invoice. */
async function unbilled(scope: Scope) {
  const rows = await selectAll<EntryRow>(() =>
    scope.db
      .from('time_entries')
      .select(ENTRY_COLUMNS)
      .in('project_id', scope.projectIds)
      .is('invoice_id', null),
  );
  return rows.map(toEntry);
}

/** What the client reads as billed through, and what `through` would
 *  mark and unmark, by the rule `PUT` writes. */
async function read(scope: Scope, through: string | null) {
  const { marks, unmarks, ...now } = billedElsewhere(
    await unbilled(scope),
    through,
    scope.zone,
  );
  return { ...now, marks: countEntries(marks), unmarks: countEntries(unmarks) };
}
