import { NextResponse } from 'next/server';
import { ApiError, handle } from '@/lib/errors';
import { requireSession } from '@/lib/auth';
import { parseBody } from '@/lib/validate';
import { checkFeed, feedHost, FeedUnreadable } from '@/lib/feed';
import { SaveCalendarFeed } from '@stint/schema';

/* The link is a credential, so no answer carries it: only its host and
   when it was saved. */
const shown = (row: { url: string; saved_at: string } | null) => ({
  feed: row
    ? {
        host: feedHost(row.url),
        savedAt: new Date(row.saved_at).toISOString(),
      }
    : null,
});

/** GET /api/v1/calendar-feed — the saved feed, by its host. */
export const GET = handle(async (req: Request) => {
  const { db } = await requireSession(req);
  const { data, error } = await db
    .from('calendar_feeds')
    .select('url, saved_at')
    .maybeSingle();
  if (error) throw error;
  return NextResponse.json(shown(data));
});

/** PUT /api/v1/calendar-feed — save or replace the link, once it reads as a
    calendar. */
export const PUT = handle(async (req: Request) => {
  const { userId, db } = await requireSession(req);
  const { url } = await parseBody(req, SaveCalendarFeed);
  try {
    await checkFeed(url);
  } catch (err) {
    if (err instanceof FeedUnreadable)
      throw new ApiError(
        'FEED_UNREADABLE',
        `Couldn’t read that link: ${err.reason}. Nothing was saved.`,
      );
    throw err;
  }
  const { data, error } = await db
    .from('calendar_feeds')
    .upsert(
      { user_id: userId, url, saved_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    )
    .select('url, saved_at')
    .single();
  if (error) throw error;
  return NextResponse.json(shown(data));
});

/** DELETE /api/v1/calendar-feed — forget the link. Entries made from it
    stay as they are. */
export const DELETE = handle(async (req: Request) => {
  const { userId, db } = await requireSession(req);
  const { error } = await db
    .from('calendar_feeds')
    .delete()
    .eq('user_id', userId);
  if (error) throw error;
  return NextResponse.json(shown(null));
});
