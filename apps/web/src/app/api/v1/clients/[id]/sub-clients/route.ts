import { NextResponse } from 'next/server';
import { handle } from '@/lib/errors';
import { requireSession } from '@/lib/auth';
import { parseBody } from '@/lib/validate';
import { SUB_CLIENT_COLUMNS, toSubClient } from '@/lib/rows';
import { uuidv7 } from '@stint/core';
import { CreateSubClient } from '@stint/schema';

type Ctx = { params: Promise<{ id: string }> };

/** A client that isn't the caller's fails `sub_client_client_same_owner`,
 *  which answers 404. */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const { userId, db } = await requireSession(req);
  const { id: clientId } = await ctx.params;
  const body = await parseBody(req, CreateSubClient);

  const { data, error } = await db
    .from('sub_clients')
    .insert({
      id: body.id ?? uuidv7(),
      user_id: userId,
      client_id: clientId,
      name: body.name,
      hourly_rate: body.hourlyRate ?? null,
      color: body.color ?? null,
    })
    .select(SUB_CLIENT_COLUMNS)
    .single();

  if (error) {
    // Replayed mutation: return what already exists.
    if (error.code === '23505' && body.id) {
      const { data: existing } = await db
        .from('sub_clients')
        .select(SUB_CLIENT_COLUMNS)
        .eq('id', body.id)
        .maybeSingle();
      if (existing) return NextResponse.json(toSubClient(existing));
    }
    throw error;
  }

  return NextResponse.json(toSubClient(data), { status: 201 });
});
