import { NextResponse } from 'next/server';
import { handle, ApiError } from '@/lib/errors';
import { requireSession } from '@/lib/auth';
import { parseBody } from '@/lib/validate';
import {
  billingScheduleColumns,
  CLIENT_COLUMNS,
  CLIENT_FIELDS,
  SUB_CLIENT_COLUMNS,
  toClient,
  withSubClients,
  toColumns,
} from '@/lib/rows';
import { UpdateClient } from '@stint/schema';

type Ctx = { params: Promise<{ id: string }> };
type Db = Awaited<ReturnType<typeof requireSession>>['db'];

/** One client as the list returns it, with its sub-clients. */
async function withItsSubClients(db: Db, row: Parameters<typeof toClient>[0]) {
  const { data, error } = await db
    .from('sub_clients')
    .select(SUB_CLIENT_COLUMNS)
    .eq('client_id', row.id)
    .order('name');
  if (error) throw error;
  return withSubClients([toClient(row)], data ?? [])[0];
}

export const GET = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;

  const { data, error } = await db
    .from('clients')
    .select(CLIENT_COLUMNS)
    .eq('id', id)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ApiError('ENTRY_NOT_FOUND', 'Client not found');

  return NextResponse.json(await withItsSubClients(db, data));
});

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;
  const patch = await parseBody(req, UpdateClient);

  const update = toColumns(patch, CLIENT_FIELDS);
  if (patch.billingSchedule !== undefined)
    Object.assign(update, billingScheduleColumns(patch.billingSchedule));
  if (patch.archived !== undefined) {
    update.archived_at = patch.archived ? new Date().toISOString() : null;
  }
  if (Object.keys(update).length === 0) {
    throw new ApiError('VALIDATION_FAILED', 'No fields to update');
  }

  const { data, error } = await db
    .from('clients')
    .update(update)
    .eq('id', id)
    .select(CLIENT_COLUMNS)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ApiError('ENTRY_NOT_FOUND', 'Client not found');

  return NextResponse.json(await withItsSubClients(db, data));
});

/**
 * Archives rather than deletes. Issued invoices reference this row, and a
 * financial record must not lose the name it was billed to.
 */
export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;

  const { data, error } = await db
    .from('clients')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ApiError('ENTRY_NOT_FOUND', 'Client not found');

  return new NextResponse(null, { status: 204 });
});
