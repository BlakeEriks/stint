import { NextResponse } from 'next/server';
import { handle, ApiError } from '@/lib/errors';
import { requireSession } from '@/lib/auth';
import { parseBody } from '@/lib/validate';
import {
  PROJECT_COLUMNS,
  toProject,
  toColumns,
  PROJECT_FIELDS,
} from '@/lib/rows';
import { UpdateProject } from '@stint/schema';

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;

  const { data, error } = await db
    .from('projects')
    .select(PROJECT_COLUMNS)
    .eq('id', id)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ApiError('ENTRY_NOT_FOUND', 'Project not found');

  return NextResponse.json(toProject(data));
});

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;
  const patch = await parseBody(req, UpdateProject);

  // The same-client key can't refuse this: a null client skips it.
  if (patch.subClientId && patch.clientId === undefined) {
    const current = await db
      .from('projects')
      .select('client_id')
      .eq('id', id)
      .maybeSingle();
    if (current.error) throw current.error;
    if (current.data && !current.data.client_id)
      throw new ApiError('VALIDATION_FAILED', 'A sub-client needs its client');
  } else if (patch.subClientId && patch.clientId === null) {
    throw new ApiError('VALIDATION_FAILED', 'A sub-client needs its client');
  }

  const update = toColumns(patch, PROJECT_FIELDS);
  /* A project can't stay under a sub-client of a client it left, and a
     caller that doesn't know sub-clients sends only the client. */
  if (patch.clientId !== undefined && patch.subClientId === undefined)
    update.sub_client_id = null;
  if (patch.archived !== undefined) {
    update.archived_at = patch.archived ? new Date().toISOString() : null;
  }
  if (Object.keys(update).length === 0) {
    throw new ApiError('VALIDATION_FAILED', 'No fields to update');
  }

  const { data, error } = await db
    .from('projects')
    .update(update)
    .eq('id', id)
    .select(PROJECT_COLUMNS)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ApiError('ENTRY_NOT_FOUND', 'Project not found');

  return NextResponse.json(toProject(data));
});

/** Archives. Time entries and invoices reference this row. */
export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;

  const { data, error } = await db
    .from('projects')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new ApiError('ENTRY_NOT_FOUND', 'Project not found');

  return new NextResponse(null, { status: 204 });
});
