'use client';

import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  startOfLocalDay,
  startOfLocalWeek,
  startOfLocalDayOffset,
  localDateKey,
  splitByLocalDay,
  markProposals,
} from '@stint/core';
import type { FeedEvent } from '@stint/schema';
import { api, type CalendarDay, type TimeEntry } from './api';
import { timeZone as tz } from './use-timer';
import { keys, appNow, useInterval } from '@stint/client';

export interface PositionedEntry {
  entry: TimeEntry;
  /** Fraction of the day, 0–1, so the grid can be any height. */
  top: number;
  height: number;
  /** Side-by-side lanes for entries that overlap in time. */
  lane: number;
  lanes: number;
}

/** A calendar-feed event not yet logged, offered as an entry. */
export type Proposal = FeedEvent & { overlapping: boolean };

export interface PositionedProposal {
  proposal: Proposal;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

/**
 * A week of logged time.
 *
 * The server groups by local day — a late-night entry must not land on a
 * different day on a different device — so this only positions what it is
 * given.
 */
/**
 * @param byDay Step one DAY at a time instead of one week, as a phone does.
 *
 *   The FETCH stays weekly regardless, so stepping inside a week and switching
 *   between the two views cost no request — the day view is a lens over week
 *   data, not a second data path.
 */
export function useCalendar(weekStartsOn = 1, byDay = false) {
  /* ONE offset, counted in days from today, for both views: two offsets would
     drift apart the moment you crossed the breakpoint. */
  const [cursorDays, setCursorDays] = useState(0);

  // Negative `daysBack` steps forward. Going through the core helper rather
  // than adding 86_400_000 matters: a week containing a DST transition is 167
  // or 169 hours and a fall-back day is 25, so fixed-millisecond arithmetic
  // lands an hour off and silently mis-buckets the entries at the edges.
  const cursor = useMemo(
    () => startOfLocalDayOffset(startOfLocalDay(appNow(), tz), tz, -cursorDays),
    [cursorDays],
  );

  const weekStart = useMemo(
    () => startOfLocalWeek(cursor, tz, weekStartsOn),
    [cursor, weekStartsOn],
  );

  const weekEnd = useMemo(
    () => startOfLocalDayOffset(weekStart, tz, -7),
    [weekStart],
  );

  const { data, error, isLoading, isError } = useQuery({
    /* A week change keeps the last week until the next answers, so the grid
       stays put rather than going back to the loader. */
    placeholderData: keepPreviousData,
    queryKey: keys.calendar(weekStart.toISOString(), tz),
    queryFn: () =>
      api.calendar({
        from: weekStart.toISOString(),
        to: weekEnd.toISOString(),
        tz,
      }),
  });

  /* The calendar feed's events, beside the entries. Their own query, so a
     slow feed never holds the grid back; not kept across a week change,
     since last week's meetings would be drawn on this week's days. */
  const saved = useQuery({
    queryKey: keys.calendarFeed(),
    queryFn: api.calendarFeed,
  });
  const feed = useQuery({
    queryKey: keys.feedEvents(
      weekStart.toISOString(),
      weekEnd.toISOString(),
      tz,
    ),
    queryFn: () =>
      api.feedEvents({
        from: weekStart.toISOString(),
        to: weekEnd.toISOString(),
        tz,
      }),
  });

  const served = useMemo(() => {
    const proposals = markProposals(
      feed.data?.events ?? [],
      (data?.days ?? []).flatMap((d) => d.entries),
      appNow(),
    );
    const byDate = new Map((data?.days ?? []).map((d) => [d.date, d]));
    return Array.from({ length: 7 }, (_, i) => {
      const at = i === 0 ? weekStart : startOfLocalDayOffset(weekStart, tz, -i);
      const key = localDateKey(at, tz);
      const day: CalendarDay = byDate.get(key) ?? {
        date: key,
        totalSeconds: 0,
        entries: [],
      };
      /* Each day carries its OWN exclusive end, so a list filtered to one day
         still has it. A DST day is 23 or 25 hours, so this is the real next
         midnight rather than +24h — the fraction→instant math a drag depends
         on is wrong by an hour otherwise. */
      const next = startOfLocalDayOffset(weekStart, tz, -(i + 1));

      /* The hours the column draws. A phone crops to the worked range; the
         week view keeps all 24, since cropping one column would have to crop
         all seven to the busiest day's range, and a 03:00 entry or work past
         midnight would then fall outside it. A week is a bill: an hour that
         is hard to find goes unbilled. */
      const offered = proposals.filter(
        (p) => new Date(p.startedAt) < next && new Date(p.endedAt) > at,
      );
      const [from, to] = byDay
        ? workedWindow([...day.entries, ...offered], at, next)
        : [at, next];
      const laid = layout(day.entries, offered, from, to);

      return {
        at,
        end: next,
        /* What the column spans. Positions are fractions OF THIS, and so is
           the inverse math a drag uses. */
        from,
        to,
        ...day,
        positioned: laid.entries,
        proposals: laid.proposals,
      };
    });
  }, [data, feed.data, weekStart, byDay]);

  /* The server counts only stopped time; a running entry's part of each day
     is predicted here, to the same now `/stats` reads. */
  const running = data?.days
    .flatMap((d) => d.entries)
    .find((e) => e.endedAt == null);
  useInterval(running !== undefined, 1000);
  const live = new Map(
    running
      ? splitByLocalDay(new Date(running.startedAt), appNow(), tz).map((s) => [
          s.date,
          s.seconds,
        ])
      : [],
  );
  const days = served.map((d) => ({
    ...d,
    totalSeconds: d.totalSeconds + (live.get(d.date) ?? 0),
  }));

  const weekSeconds = days.reduce((sum, d) => sum + d.totalSeconds, 0);

  /* The day view renders exactly one of the week's columns — a filter over the
     same objects, not a second implementation. */
  const cursorKey = localDateKey(cursor, tz);
  const visible = byDay ? days.filter((d) => d.date === cursorKey) : days;

  /* What the header totals: the day on a phone, the week on a desktop.
     Labeling a week's hours over a single day's grid would misreport it. */
  const visibleSeconds = byDay ? (visible[0]?.totalSeconds ?? 0) : weekSeconds;

  const step = byDay ? 1 : 7;

  return {
    /** The columns to render — one day on a phone, seven otherwise. */
    days: visible,
    /** Always all seven, for anything that needs the week regardless. */
    weekDays: days,
    weekStart,
    // The exclusive end of the week, so the last column can compute its own
    // span — a DST day is not 24 hours and the fraction→instant math for a
    // drag needs the real one.
    weekEnd,
    weekSeconds,
    visibleSeconds,
    /** The selected day, which is also the week's anchor. */
    cursor,
    byDay,
    isLoading,
    isError,
    error,
    /** The calendar feed, if one is saved: `failed` with its reason when
        it couldn't be read. */
    feed: feed.data,
    /** A saved feed's events didn't load while the entries did. */
    feedNotLoaded: feed.isError && Boolean(saved.data?.feed) && !isError,
    /** A week has arrived, this one or (while it loads) the last. */
    loaded: data !== undefined,
    /* Whether the period on screen contains today, which is what the "Today" /
       "This week" button reflects. */
    isCurrent: byDay
      ? cursorKey === localDateKey(startOfLocalDay(appNow(), tz), tz)
      : localDateKey(weekStart, tz) ===
        localDateKey(startOfLocalWeek(appNow(), tz, weekStartsOn), tz),
    next: () => setCursorDays((d) => d + step),
    prev: () => setCursorDays((d) => d - step),
    today: () => setCursorDays(0),
  };
}

/** Hours of padding kept either side of the worked range. */
const WINDOW_PAD_HOURS = 1;

/** The window never shrinks below this, so a one-entry day is not a sliver. */
const MIN_WINDOW_HOURS = 10;

/** What an empty day shows: an ordinary working day, 07:00–19:00. */
const EMPTY_WINDOW = [7, 19] as const;

/**
 * The hours a single-day column should draw.
 *
 * Returns `[from, to]` as instants, snapped to whole hours so the gridlines
 * and their labels stay on the hour.
 *
 * **Derived from the entries, padded, floored.** The padding is room to drag a
 * block earlier or later; the floor stops a single 30-minute entry rendering
 * as a sliver.
 *
 * **It never crops past midnight in either direction**, so the window is
 * always a real subrange of the column's day and `instantAt` needs no special
 * case.
 *
 * A running entry counts up to now, matching how `position` draws it.
 *
 * Takes the ENTRIES rather than a `CalendarDay`: the dock draws the same
 * column from `keys.entries`, which has no day wrapper, and one answer to
 * "which hours does a day draw" is the point — two would drift, and the
 * dock's would be the one nobody notices is wrong.
 */
export function workedWindow(
  entries: { startedAt: string; endedAt: string | null }[],
  dayStart: Date,
  dayEnd: Date,
): [Date, Date] {
  const hourMs = 3_600_000;
  const at = (hours: number) =>
    new Date(Math.min(dayStart.getTime() + hours * hourMs, dayEnd.getTime()));

  if (entries.length === 0) return [at(EMPTY_WINDOW[0]), at(EMPTY_WINDOW[1])];

  /* Hours from the column's own start, not wall-clock hours: a DST day is 23
     or 25 hours long, and the column is measured in elapsed time. */
  const hoursFrom = (iso: string) =>
    (new Date(iso).getTime() - dayStart.getTime()) / hourMs;

  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const e of entries) {
    first = Math.min(first, hoursFrom(e.startedAt));
    last = Math.max(
      last,
      e.endedAt
        ? hoursFrom(e.endedAt)
        : (Date.now() - dayStart.getTime()) / hourMs,
    );
  }

  const span = (dayEnd.getTime() - dayStart.getTime()) / hourMs;
  let from = Math.max(0, Math.floor(first) - WINDOW_PAD_HOURS);
  let to = Math.min(span, Math.ceil(last) + WINDOW_PAD_HOURS);

  /* Grow to the floor, preferring to extend downward — later hours are the
     likelier place to add work, and growing upward first would reintroduce
     the empty early morning this exists to avoid. */
  if (to - from < MIN_WINDOW_HOURS) {
    to = Math.min(span, from + MIN_WINDOW_HOURS);
    from = Math.max(0, to - MIN_WINDOW_HOURS);
  }

  return [at(from), at(to)];
}

/**
 * Place entries in the day column.
 *
 * Overlaps get side-by-side lanes rather than stacking, so no entry is hidden
 * behind another — in a billing tool a block you cannot see is a block you
 * cannot check.
 */
export function position(
  entries: TimeEntry[],
  dayStart: Date,
  dayEnd: Date,
): PositionedEntry[] {
  return layout(entries, [], dayStart, dayEnd).entries;
}

/**
 * Entries and proposals in one column. A proposal takes a lane as an entry
 * does, so one overlapping an entry sits beside it with its title readable.
 */
export function layout(
  entries: TimeEntry[],
  proposals: Proposal[],
  dayStart: Date,
  dayEnd: Date,
): { entries: PositionedEntry[]; proposals: PositionedProposal[] } {
  const at = (start: string, end: Date) => ({
    ...placement(new Date(start), end, dayStart, dayEnd),
    lane: 0,
    lanes: 1,
  });
  const placed = entries.map((entry) => ({
    entry,
    // A running entry draws up to now; it has no end yet.
    ...at(
      entry.startedAt,
      entry.endedAt ? new Date(entry.endedAt) : new Date(),
    ),
  }));
  const offered = proposals.map((proposal) => ({
    proposal,
    ...at(proposal.startedAt, new Date(proposal.endedAt)),
  }));

  assignLanes([...placed, ...offered]);
  return { entries: placed, proposals: offered };
}

/**
 * Where `[start, end)` sits in a column, as fractions of it. Both ends are
 * clamped to the column first, so an entry from the day before is drawn only
 * from midnight on.
 */
export function placement(
  start: Date,
  end: Date,
  dayStart: Date,
  dayEnd: Date,
): { top: number; height: number } {
  // A DST day is 23 or 25 hours long, so the column's own span is the
  // denominator rather than a constant.
  const span = dayEnd.getTime() - dayStart.getTime();
  const at = (d: Date) => clamp((d.getTime() - dayStart.getTime()) / span);
  const top = at(start);
  // A minimum height keeps a two-minute entry clickable.
  return { top, height: Math.min(Math.max(at(end) - top, 0.012), 1 - top) };
}

/**
 * Greedy interval coloring: first lane whose last block has ended.
 *
 * **Narrowing is per CLUSTER, not per column.** A cluster is a run of blocks
 * that overlap transitively — A with B, B with C — and it ends at the first
 * block starting after everything before it has finished. Lane count is the
 * cluster's own width, so blocks line up with the ones they sit beside and a
 * block that overlaps nothing keeps the full column.
 *
 * A column-wide count is what a morning collision costs an afternoon entry:
 * it renders at half width against empty space, reading as though something
 * is there to avoid.
 */
function assignLanes(
  placed: { top: number; height: number; lane: number; lanes: number }[],
) {
  const sorted = [...placed].sort((a, b) => a.top - b.top);

  let cluster: typeof placed = [];
  let laneEnds: number[] = [];
  /* The cluster's furthest end, not the previous block's: B can end before A
     does, and C starting after B still overlaps A. */
  let clusterEnd = Number.NEGATIVE_INFINITY;

  /* Tolerance for a block that starts exactly where another ends — floating
     point, and touching is not overlapping. */
  const EPS = 1e-9;

  const close = () => {
    const lanes = Math.max(1, laneEnds.length);
    for (const item of cluster) item.lanes = lanes;
  };

  for (const item of sorted) {
    if (item.top + EPS >= clusterEnd) {
      close();
      cluster = [];
      laneEnds = [];
      clusterEnd = Number.NEGATIVE_INFINITY;
    }

    let lane = laneEnds.findIndex((end) => end <= item.top + EPS);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    laneEnds[lane] = item.top + item.height;
    item.lane = lane;
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.top + item.height);
  }

  close();
}

const clamp = (v: number) => Math.max(0, Math.min(1, v));
