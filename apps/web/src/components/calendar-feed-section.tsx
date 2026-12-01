'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { keys, useOptimisticMutation } from '@stint/client';
import { localDateKey } from '@stint/core';
import { Button } from '@/components/ui/button';
import { ApiError, api } from '@/lib/client/api';
import { timeZone } from '@/lib/client/use-timer';
import { Field, inputClass, Section } from './field';
import { shortDate } from './invoice-bits';

/**
 * The calendar feed whose meetings Week offers as entries. The link
 * is a credential, so once saved it shows only by its host: replacing it
 * means pasting a new one.
 */
export function CalendarFeedSection() {
  const { data } = useQuery({
    queryKey: keys.calendarFeed(),
    queryFn: api.calendarFeed,
  });
  const [url, setUrl] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Pending, not predicted: the server decides whether the link reads
     (Constitution VI), and a refusal says why under the field, which stays
     filled. Under `calendarFeed()`, so the week's proposals refetch too. */
  const save = useOptimisticMutation<string>({
    queryKey: () => keys.calendarFeed(),
    inline: true,
    mutationFn: (link) => api.saveCalendarFeed(link),
    onSuccess: () => {
      setUrl('');
      setReplacing(false);
    },
    onError: (e) =>
      setError(e instanceof ApiError ? e.message : 'Couldn’t save the link.'),
  });
  const remove = useOptimisticMutation({
    queryKey: () => keys.calendarFeed(),
    mutationFn: () =>
      api.removeCalendarFeed().catch((e: Error) => {
        throw new Error(`Couldn’t remove the calendar feed. ${e.message}`);
      }),
  });

  const feed = data?.feed;

  return (
    <Section
      title="Calendar feed"
      description="Your calendar’s meetings show on Week, ready to log. Paste its secret iCal address from Google, Outlook or iCloud."
    >
      {/* The page waits for this read, so no data means it failed. */}
      {!data ? (
        <p className="type-body text-subtle">
          Couldn’t load your calendar feed. Try again.
        </p>
      ) : feed && !replacing ? (
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="truncate type-control text-primary">{feed.host}</p>
            <p className="mt-0.5 type-meta text-subtle">
              Saved {shortDate(localDateKey(new Date(feed.savedAt), timeZone))}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={remove.isPending}
            onClick={() => setReplacing(true)}
          >
            Replace link
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {remove.isPending ? 'Removing…' : 'Remove'}
          </Button>
        </div>
      ) : (
        <form
          className="flex items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            save.mutate(url.trim());
          }}
        >
          <Field
            label="Feed link"
            htmlFor="calendar-feed-url"
            error={error ?? undefined}
            className="min-w-0 flex-1"
          >
            <input
              id="calendar-feed-url"
              type="url"
              required
              autoComplete="off"
              spellCheck={false}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
              className={inputClass}
            />
          </Field>
          {/* Level with the field, under its label. */}
          <div className="flex gap-2 pt-[22px]">
            {replacing ? (
              <Button
                type="button"
                variant="ghost"
                disabled={save.isPending}
                onClick={() => {
                  setReplacing(false);
                  setUrl('');
                  setError(null);
                }}
              >
                Cancel
              </Button>
            ) : null}
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Checking…' : 'Save link'}
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}
