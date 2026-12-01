import { NextResponse } from 'next/server';
import { handle } from '@/lib/errors';
import { requireSession } from '@/lib/auth';
import { parseQuery } from '@/lib/validate';
import { FeedUnreadable, readFeed } from '@/lib/feed';
import { feedEvents, NotACalendar } from '@stint/core/ics';
import { FeedEventsQuery, type FeedEvents } from '@stint/schema';

/**
 * GET /api/v1/calendar-feed/events — the feed's timed events in
 * `[from, to)`, read now. Nothing is stored; a feed that fails says why
 * rather than reading as an empty week.
 */
export const GET = handle(async (req: Request) => {
  const { email, db } = await requireSession(req);
  const q = parseQuery(req, FeedEventsQuery);
  const { data, error } = await db
    .from('calendar_feeds')
    .select('url')
    .maybeSingle();
  if (error) throw error;
  const answer = (body: FeedEvents) => NextResponse.json(body);
  if (!data) return answer({ status: 'none', reason: null, events: [] });

  try {
    const ics = await readFeed(data.url);
    const events = feedEvents(
      ics,
      { from: new Date(q.from), to: new Date(q.to) },
      { tz: q.tz, email },
    );
    return answer({ status: 'ok', reason: null, events });
  } catch (err) {
    if (err instanceof FeedUnreadable)
      return answer({ status: 'failed', reason: err.reason, events: [] });
    if (err instanceof NotACalendar)
      return answer({
        status: 'failed',
        reason: 'it isn’t a calendar',
        events: [],
      });
    throw err;
  }
});
