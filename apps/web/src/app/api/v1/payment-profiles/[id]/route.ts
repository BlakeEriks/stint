import { NextResponse } from 'next/server';
import { handle, ApiError } from '@/lib/errors';
import { requireSession } from '@/lib/auth';
import { parseBody } from '@/lib/validate';
import {
  PAYMENT_PROFILE_COLUMNS,
  toPaymentProfile,
  toColumns,
  PAYMENT_PROFILE_FIELDS,
  type PaymentProfileRow,
} from '@/lib/rows';
import { UpdatePaymentProfile } from '@stint/schema';

type Ctx = { params: Promise<{ id: string }> };
type Db = Awaited<ReturnType<typeof requireSession>>['db'];

function found<T>(row: T | null): T {
  if (!row) throw new ApiError('ENTRY_NOT_FOUND', 'Payment profile not found');
  return row;
}

/* Demoting the only profile would leave the user with no default, and
   `loadPaymentProfile` then resolves to null — so the next invoice renders
   with no bank details and nothing says why. The index stops two defaults;
   nothing stopped zero. Creation guarantees the first profile is the
   default, and this keeps that true after an edit. */
async function keepsDefault(db: Db, id: string): Promise<boolean> {
  const { data, error } = await db
    .from('payment_profiles')
    .select('id')
    .is('archived_at', null)
    .neq('id', id);
  if (error) throw error;
  return (data ?? []).length > 0;
}

export const GET = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;

  const { data, error } = await db
    .from('payment_profiles')
    .select(PAYMENT_PROFILE_COLUMNS)
    .eq('id', id)
    .maybeSingle();

  if (error) throw error;
  return NextResponse.json(toPaymentProfile(found(data) as PaymentProfileRow));
});

/**
 * PATCH /api/v1/payment-profiles/:id
 *
 * Editing a profile never touches an already-issued invoice: those carry a
 * frozen snapshot. Only future invoices see the change.
 */
export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;
  const patch = await parseBody(req, UpdatePaymentProfile);

  const update = toColumns(patch, PAYMENT_PROFILE_FIELDS);
  if (patch.archived !== undefined) {
    update.archived_at = patch.archived ? new Date().toISOString() : null;
  }
  if (Object.keys(update).length === 0) {
    throw new ApiError('VALIDATION_FAILED', 'No fields to update');
  }

  // One default per user is a partial unique index; clear the old one first
  // so the update does not collide with it.
  if (patch.isDefault === true) {
    const { error: clearError } = await db
      .from('payment_profiles')
      .update({ is_default: false })
      .eq('is_default', true)
      .neq('id', id);
    if (clearError) throw clearError;
  }

  if (patch.isDefault === false && !(await keepsDefault(db, id))) {
    delete update.is_default;
  }

  // `is_default: false` may have been the only field, and an update with no
  // columns is not a request to reject — it is one already satisfied.
  const table = db.from('payment_profiles');
  const query =
    Object.keys(update).length === 0
      ? table.select(PAYMENT_PROFILE_COLUMNS)
      : table.update(update).select(PAYMENT_PROFILE_COLUMNS);
  const { data, error } = await query.eq('id', id).maybeSingle();

  if (error) throw error;
  return NextResponse.json(toPaymentProfile(found(data) as PaymentProfileRow));
});

/**
 * Archives rather than deletes. Clients may reference the profile, and
 * archiving keeps the row resolvable rather than silently orphaning them.
 */
export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const { db } = await requireSession(req);
  const { id } = await ctx.params;

  /* Read the flag BEFORE archiving: `returning` hands back the updated row,
     where `is_default` has already been cleared, so asking afterwards would
     say "not the default" every time and promote nobody. */
  const { data: before, error: beforeError } = await db
    .from('payment_profiles')
    .select('id, is_default')
    .eq('id', id)
    .maybeSingle();
  if (beforeError) throw beforeError;
  const { is_default: wasDefault } = found(before);

  const { data, error } = await db
    .from('payment_profiles')
    .update({ archived_at: new Date().toISOString(), is_default: false })
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  found(data);

  /* Archiving the default cleared the flag and stopped there, so a user with
     other live profiles was left with none of them default — and resolution
     falls through to null, putting an invoice out with no bank details. The
     default moves to a survivor rather than evaporating. */
  if (wasDefault) {
    const { data: survivors, error: survivorError } = await db
      .from('payment_profiles')
      .select('id')
      .is('archived_at', null)
      .order('name');
    if (survivorError) throw survivorError;

    const heir = (survivors ?? [])[0] as { id: string } | undefined;
    if (heir) {
      const { error: promoteError } = await db
        .from('payment_profiles')
        .update({ is_default: true })
        .eq('id', heir.id);
      if (promoteError) throw promoteError;
    }
  }

  return new NextResponse(null, { status: 204 });
});
