import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { ApiError, handle } from '@/lib/errors';
import { readsAt } from '@/lib/reads-at';
import { sendReminders } from '@/lib/reminders';
import { serviceClient } from '@/lib/supabase';

/** GET /api/v1/cron/reminders. **No session**: Vercel's cron calls it once a
 *  day (`apps/web/vercel.json`), on production only, with
 *  `Authorization: Bearer $CRON_SECRET`. */
export const GET = handle(async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || !matches(req.headers.get('authorization'), `Bearer ${secret}`))
    throw new ApiError('UNAUTHORIZED', 'Not the scheduler');
  const origin = process.env.NEXT_PUBLIC_APP_ORIGIN || new URL(req.url).origin;
  const sent = await sendReminders(serviceClient(), readsAt(req), origin);
  return NextResponse.json({ sent });
});

function matches(given: string | null, want: string): boolean {
  const a = Buffer.from(given ?? '');
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
