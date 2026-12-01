import { z } from 'zod';
import { iso, timeZone } from './primitives.ts';

/**
 * A calendar's read-only feed link (#783). Saved, it is never sent back:
 * only its host and when it was saved.
 */
export const SaveCalendarFeed = z.object({
  /** Google, Outlook and iCloud offer `https:` or `webcal:`, which is
      `https:` by another name. */
  url: z
    .string()
    .trim()
    .max(2048)
    .refine((s) => /^(https|webcal):\/\/[^/]/i.test(s), {
      message: 'Paste the calendar’s https:// or webcal:// address',
    }),
});

export const CalendarFeed = z.object({
  feed: z.object({ host: z.string(), savedAt: iso }).nullable(),
});
export type CalendarFeed = z.infer<typeof CalendarFeed>;

export const FeedEventsQuery = z.object({
  from: iso,
  to: iso,
  /** Where a time with no zone of its own reads. */
  tz: timeZone,
});

export const FeedEvent = z.object({
  /** What an entry made from it stores as `calendarEvent`. */
  key: z.string().max(1024),
  title: z.string(),
  startedAt: iso,
  endedAt: iso,
});
export type FeedEvent = z.infer<typeof FeedEvent>;

/** `none`: no feed saved. `failed`: saved, and unreadable now; `reason`
    says why. */
export const FeedEvents = z.object({
  status: z.enum(['none', 'ok', 'failed']),
  reason: z.string().nullable(),
  events: z.array(FeedEvent),
});
export type FeedEvents = z.infer<typeof FeedEvents>;
