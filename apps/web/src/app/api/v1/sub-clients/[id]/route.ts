import { NextResponse } from 'next/server';
import { handle, ApiError } from '@/lib/errors';
import { requireSession } from '@/lib/auth';
import { parseBody } from '@/lib/validate';
import {
  SUB_CLIENT_COLUMNS,
  SUB_CLIENT_FIELDS,
  toColumns,
  toSubClient,
} from '@/lib/rows';
import { UpdateSubClient } from '@stint/schema';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;
  const patch = await parseBody(req, UpdateSubClient);

  const update = toColumns(patch, SUB_CLIENT_FIELDS);
  if (patch.archived !== undefined) {
    update.archived_at = patch.archived ? new Date().toISOString() : null;
  }
  if (Object.keys(update).length === 0) {
    throw new ApiError('VALIDATION_FAILED', 'No fields to update');
  }

  const { data, error } = await db
    .from('sub_clients')
    .update(update)
    .eq('id', id)
    .select(SUB_CLIENT_COLUMNS)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ApiError('ENTRY_NOT_FOUND', 'Sub-client not found');

  return NextResponse.json(toSubClient(data));
});

/** Archives rather than deletes: its projects' time stays on its client's
 *  invoices. */
export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;

  const { data, error } = await db
    .from('sub_clients')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ApiError('ENTRY_NOT_FOUND', 'Sub-client not found');

  return new NextResponse(null, { status: 204 });
});
