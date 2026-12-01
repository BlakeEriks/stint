'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  formatCompact,
  formatClock,
  legendClients,
  localDateKey,
  PX_PER_HOUR,
} from '@stint/core';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { useCalendar, type PositionedEntry } from '@/lib/client/use-calendar';
import {
  useAllProjects,
  useClientsQuery,
  useProjectClients,
} from '@/lib/client/use-project-colors';
import { useMediaQuery } from '@/lib/client/use-media-query';
import { useScrollerFocus, XL } from '@/lib/client/use-scroller-focus';
import { useZoom } from '@/lib/client/use-zoom';
import { api } from '@/lib/client/api';
import { Listing, Page, useLoaded } from './page';
import { useEntryEditor } from './entry-editor';
import { KeyboardAdd } from './keyboard-add';
import {
  DayColumn,
  GUTTER_CLASS,
  GUTTER_PX,
  gutterMarks,
  HourGutter,
} from './day-column';
import { keys, appNow } from '@stint/client';
import { timeZone as tz } from '@/lib/client/use-timer';

/** The least room between labeled gridlines: every 3 hours at the default
    scale, which reads cleanly at both column widths. */
const LABEL_GAP_PX = 3 * PX_PER_HOUR;

/**
 * The day view's cap alone, at the default scale: there the PAGE scrolls,
 * and a long window would otherwise render taller than the uncropped day it
 * crops. A week is 24 hours and overflows the panel on purpose, which is the
 * panel's scroll to carry.
 */
const DAY_MAX_HEIGHT = 620;

/**
 * The narrowest a day gets before the grid scrolls sideways: room for a
 * block's task name and the heading's total.
 */
const MIN_DAY_PX = 120;

/**
 * A week of logged time, and where it gets corrected: seven `DayColumn`s,
 * zoomed by a pinch or a modified scroll over the grid.
 *
 * It visualizes what was tracked and does not schedule — the app's claim is
 * that the numbers on the invoice are the numbers you worked.
 */
export function Calendar() {
  /* One day on a phone. At 375px a week gives each day 42px, under the ~44px a
     finger needs; a single day gets ~295px. */
  const byDay = useMediaQuery('(max-width: 639px)');
  const scrollerFocus = useScrollerFocus('all');
  const cal = useCalendar(1, byDay);
  const { colorByProject, clientByProject } = useProjectClients();

  const projects = useQuery({
    queryKey: keys.projects(),
    queryFn: () => api.projects(),
  });
  const clients = useClientsQuery();
  const allProjects = useAllProjects();
  /* The week as `Listing` reads a query. A week change keeps the last week
     on screen (`keepPreviousData`), so only the first load waits. */
  const week = {
    data: cal.loaded ? cal.days : undefined,
    error: cal.error,
    isLoading: cal.isLoading,
  };
  const loaded = [week, projects, clients, allProjects] as const;
  const ready = useLoaded(...loaded);

  const { drag, edit, create, propose, dialog } = useEntryEditor(
    projects.data?.projects ?? [],
  );

  /* The window every column draws. In week view it is the whole day; in day
     view the hook has cropped it to the worked hours. Columns share one
     window, so the gutter's labels line up with every column's gridlines. */
  const from = cal.days[0]?.from ?? cal.weekStart;
  const to = cal.days[0]?.to ?? cal.weekEnd;

  /* The zoom sets how tall an hour is, one level shared with the dock's
     Today; the window sets how many hours the grid holds. A week is 24 and
     can run taller than the panel, which the panel's scroller carries. At
     `xl` that scroller is the card's remaining height and zooming out stops
     where the day fills it; below `xl` the page scrolls, the grid sets its
     own height, and the day view keeps its cap. */
  const windowHours = (to.getTime() - from.getTime()) / 3_600_000;
  const xl = useMediaQuery(XL);
  const zoom = useZoom(windowHours, { fill: xl });
  const marks = gutterMarks(from, to, zoom.pxPerHour, LABEL_GAP_PX);
  const px = zoom.pxPerHour;
  const gridHeight = byDay
    ? Math.min(
        (DAY_MAX_HEIGHT * px) / PX_PER_HOUR,
        Math.round(windowHours * px),
      )
    : Math.round(windowHours * px);

  /* Keyed to the period on screen, not to the data: a refetch must not yank
     the grid back, and neither must a drag. It changes only when the arrows
     move — the day in day view, the week otherwise, matching what the
     columns redraw. */
  const period = byDay
    ? localDateKey(cal.cursor, tz)
    : localDateKey(cal.weekStart, tz);
  const scroller = useScrollToFirstEntry(period, cal.days, gridHeight, px);
  const minWidth = GUTTER_PX + cal.days.length * MIN_DAY_PX;

  return (
    <Page flush fills workspace>
      {/* The screen is a column the height of the panel: the heading takes
          what it needs and the grid takes the rest. `min-h-0` at every link
          is what lets the grid shrink rather than push the column taller than
          the panel and hand the scroll back to the frame.

          It binds at `xl` for the same reason `fills` does — below it the
          column above owns the one gesture. */}
      <div className="flex min-h-0 flex-col xl:flex-1">
        <CalendarHeader
          byDay={byDay}
          cal={cal}
          seconds={ready ? cal.visibleSeconds : undefined}
        />

        {/* The grid IS the panel, not a card on it — nothing inside the panel
          is a card. It is a column that can shrink, so it measures against
          the panel the frame gives this route rather than the window. The day
          headings are the column's first child and the scroller its second,
          which is what keeps the headings in place while the hours move under
          them.

          The rules above and below are region separators: edge to edge, they
          cut the panel into heading, grid and legend.

          At `xl` it takes the rest of the panel whatever the zoom, so the
          scroller's height is the room the day has to fill (`useZoom`), not
          the day's own height. */}
        {/* The grid paints once, with its entries already in their clients'
            colors. */}
        <Listing query={loaded}>
          {() => (
            <>
              <div className="flex min-h-0 flex-col overflow-hidden border-t border-edge-subtle xl:flex-1">
                {/* One scroll container in both directions, so the hour gutter
              cannot drift from the grid and the day headings cannot drift
              from their columns. The headings are pinned to its top and the
              gutter to its left, on the panel's fill so the grid passes under
              them.

              **It scrolls vertically only at `xl`, where `fills` gives the
              column the panel's height for it to measure against.** Below
              that the column is sized by its content, so a vertical scroll
              here would have nothing to resolve against: the page owns that
              scroll, and the headings scroll with the hours. Sideways it
              scrolls at every width, once the days reach `MIN_DAY_PX`. */}
                <div
                  ref={scroller}
                  tabIndex={scrollerFocus}
                  className="overflow-x-auto xl:min-h-0 xl:flex-1 xl:overflow-y-auto"
                >
                  <div
                    className="sticky top-0 z-30 flex border-b border-edge-subtle bg-surface-primary"
                    style={{ minWidth }}
                  >
                    <div
                      className={`${GUTTER_CLASS} sticky left-0 bg-surface-primary`}
                    />
                    {cal.days.map((day) => (
                      <DayHeading
                        key={day.date}
                        date={day.date}
                        at={day.at}
                        seconds={day.totalSeconds}
                        nameless={byDay}
                        /* 09:00, because a day added from the heading has no clicked
                   position to take a time from and the start of a working day is
                   the likeliest intent. */
                        onAdd={() => {
                          const start = new Date(
                            day.at.getTime() + 9 * 3_600_000,
                          );
                          create(start, new Date(start.getTime() + 3_600_000));
                        }}
                      />
                    ))}
                  </div>

                  <div className="flex" ref={zoom.ref} style={{ minWidth }}>
                    <div className="sticky left-0 z-20 bg-surface-primary">
                      <HourGutter marks={marks} height={gridHeight} />
                    </div>

                    {cal.days.map((day) => (
                      <DayColumn
                        key={day.date}
                        positioned={day.positioned}
                        colors={colorByProject}
                        /* The window the column DRAWS, which a cropped day view makes
                     narrower than the day itself. Positions are fractions of
                     this, so the inverse math a click or drag uses has to take
                     the same pair — passing the full day here would put every
                     new entry at the wrong time. */
                        dayStart={day.from}
                        dayEnd={day.to}
                        marks={marks}
                        height={gridHeight}
                        drag={drag}
                        onEdit={edit}
                        onCreate={create}
                        proposals={day.proposals}
                        onPropose={propose}
                      />
                    ))}
                  </div>
                </div>

                {/* Keyed to what is on screen — the day in day view, the week
              otherwise — so it never names a color that is not showing. */}
                <Legend
                  days={cal.days}
                  clientByProject={clientByProject}
                  proposals={cal.days.some((d) => d.proposals.length > 0)}
                />
              </div>

              <CalendarStatus
                feedFailed={
                  cal.feed?.status === 'failed' ? cal.feed.reason : null
                }
                feedNotLoaded={cal.feedNotLoaded}
                isError={cal.isError}
                visibleSeconds={cal.visibleSeconds}
                byDay={byDay}
              />
            </>
          )}
        </Listing>
      </div>

      {dialog}
    </Page>
  );
}

/**
 * What is on screen, its total and the arrows that step it. `seconds` is
 * undefined until the grid is ready: a figure waits with the grid rather than
 * reading 0:00:00 first.
 */
function CalendarHeader({
  byDay,
  cal,
  seconds,
}: {
  byDay: boolean;
  cal: Pick<
    ReturnType<typeof useCalendar>,
    'cursor' | 'weekStart' | 'isCurrent' | 'prev' | 'today' | 'next'
  >;
  seconds: number | undefined;
}) {
  /* The heading names what is on screen, down to the day in day view. */
  const label = byDay
    ? new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        timeZone: tz,
      }).format(cal.cursor)
    : new Intl.DateTimeFormat('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: tz,
      }).format(cal.weekStart);

  return (
    /* The page is `flush`, so the regions carry the panel's inset themselves
       rather than inheriting a second one from `Page`. */
    <header className="flex flex-none flex-wrap items-center justify-between gap-3 px-4 pt-4 pb-3 sm:px-6">
      <div className="flex items-baseline gap-3">
        {/* `type-heading`, not `type-title`: the mono readout beside it is
            14px, and 24px over it reads as two unrelated sizes rather than a
            heading and its total. */}
        <h1 className="type-heading text-strong">{label}</h1>
        {/* The total matches the grid: this day on a phone, the week
            otherwise. */}
        {seconds === undefined ? null : (
          <span className="type-duration text-muted">
            {formatClock(seconds)}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1">
        {/* The arrows step whatever unit is on screen, so "back" always means
            "the previous one of these". The labels say which. */}
        <Button
          variant="ghost"
          size="sm"
          onClick={cal.prev}
          aria-label={byDay ? 'Previous day' : 'Previous week'}
        >
          ←
        </Button>
        <Button
          variant={cal.isCurrent ? 'default' : 'ghost'}
          size="sm"
          onClick={cal.today}
        >
          {byDay ? 'Today' : 'This week'}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={cal.next}
          aria-label={byDay ? 'Next day' : 'Next week'}
        >
          →
        </Button>
      </div>
    </header>
  );
}

/**
 * Scrolls the grid to an hour above the earliest entry on screen, and
 * sideways to today, once per `period`. Returns the ref for the scroll
 * container.
 *
 * A week of ordinary days opens on the morning rather than on midnight, which
 * is what makes 24 hours affordable: the empty small hours are above the fold
 * instead of squeezing the worked ones.
 */
function useScrollToFirstEntry(
  period: string,
  days: { positioned: PositionedEntry[] }[],
  gridHeight: number,
  pxPerHour: number,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const landed = useRef<string>('');
  // A fraction of the window; Infinity when nothing is logged.
  const firstTop = Math.min(
    ...days.flatMap((d) => d.positioned.map((p) => p.top)),
  );

  useEffect(() => {
    const el = scroller.current;
    if (!el || landed.current === period) return;
    /* Nothing logged: the window's own start is already the right place. */
    if (!Number.isFinite(firstTop)) return;
    landed.current = period;
    /* An hour above the first entry, so it does not sit against the top
       edge and the hour before it stays reachable without scrolling up. */
    el.scrollTop = Math.max(0, firstTop * gridHeight - pxPerHour);
  }, [period, firstTop, gridHeight, pxPerHour]);

  /* Sideways, a week too wide for the panel opens on today, just right of
     the pinned gutter; any other week opens on its first day. */
  const landedX = useRef<string>('');
  useEffect(() => {
    const el = scroller.current;
    if (!el || landedX.current === period) return;
    landedX.current = period;
    const today = el.querySelector<HTMLElement>('[data-today]');
    el.scrollLeft = today ? today.offsetLeft - GUTTER_PX : 0;
  });

  return scroller;
}

/** The line under the grid: a failed week, then emptiness. A rejected action
    is the mutation notice's to explain. */
function CalendarStatus({
  feedFailed,
  feedNotLoaded,
  isError,
  visibleSeconds,
  byDay,
}: {
  /** Why the calendar feed couldn't be read, when it couldn't. */
  feedFailed: string | null;
  /** A saved feed's events didn't load; the link isn't to blame. */
  feedNotLoaded: boolean;
  isError: boolean;
  visibleSeconds: number;
  byDay: boolean;
}) {
  const muted = 'px-4 pt-3 type-support text-subtle sm:px-6';
  /* First: a feed that fails silently reads as a week with no meetings, and
     they go unbilled. */
  if (feedFailed !== null) {
    return (
      <p className={muted}>
        Couldn’t read your calendar feed: {feedFailed}. Entries are unaffected.{' '}
        <Link
          href="/settings"
          className="text-strong underline underline-offset-2"
        >
          Check the link in Settings
        </Link>
      </p>
    );
  }
  if (feedNotLoaded) {
    return (
      <p className={muted}>
        Couldn’t load your calendar’s meetings. Entries are unaffected.
      </p>
    );
  }
  /* A later week that failed: the grid is still drawn and correct, it just
     has nothing in it. Neutral — a failed fetch is a condition, not a rejected
     action. */
  if (isError) {
    return <p className={muted}>Couldn’t load these entries. Try again.</p>;
  }
  /* Says what is actually empty. "Nothing logged this week" over a single
     day's grid would be wrong whenever the rest of the week has hours in it. */
  if (visibleSeconds === 0) {
    return (
      <p className={muted}>
        Nothing logged {byDay ? 'this day' : 'this week'}. Draw or click a time
        to add an entry.
      </p>
    );
  }
  return null;
}

/** Which client each color on the grid belongs to. */
function Legend({
  days,
  clientByProject,
  proposals,
}: {
  days: { positioned: PositionedEntry[] }[];
  /** Calendar-feed events show, so the dashed block is named. */
  proposals: boolean;
  clientByProject: Map<
    string,
    { id: string; name: string; color: string | null }
  >;
}) {
  /* Each entry whole, not its positioned block: a block is clipped to its
     day, so a long entry would be undercounted against its client. */
  const { clients, noClient } = legendClients(
    days.flatMap((day) => day.positioned.map((p) => p.entry)),
    clientByProject,
  );
  /* With nothing to name, the row holds only the hint, so it shows only
     where the hint does. */
  const empty = clients.length === 0 && !noClient && !proposals;

  return (
    <div
      className={`${empty ? 'hidden pointer-fine:flex' : 'flex'} flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-edge-subtle px-4 py-2.5`}
    >
      {clients.map((client) => (
        <LegendItem
          key={client.id}
          color={client.color ?? undefined}
          label={client.name}
        />
      ))}
      {noClient ? <LegendItem label="No client" /> : null}
      {proposals ? <LegendItem dashed label="From your calendar" /> : null}
      {/* Nothing else says the grid zooms. Only where a pointer can scroll:
          a touchscreen pinches, which needs no telling. */}
      <span className="ml-auto hidden items-center gap-1.5 type-support text-muted pointer-fine:flex">
        <Kbd>⌘</Kbd> scroll to zoom
      </span>
    </div>
  );
}

/**
 * `color` absent means work with no stripe on the grid: internal work, or a
 * client with no color.
 *
 * The swatch is then an outline rather than a fill — it shows what the absence
 * looks like instead of inventing a gray, which would read as a client of its
 * own. `use-project-colors.ts` refuses the same shared gray for the same
 * reason.
 */
function LegendItem({
  color,
  dashed = false,
  label,
}: {
  color?: string;
  /** A calendar-feed proposal's swatch, dashed as its block is. */
  dashed?: boolean;
  label: string;
}) {
  return (
    <span className="flex items-center gap-1.5 type-support text-muted">
      <span
        aria-hidden
        className={`size-2 flex-none rounded-[2px] ${
          dashed
            ? 'border border-dashed border-edge-control'
            : color
              ? ''
              : 'border border-edge-default'
        }`}
        style={color ? { backgroundColor: color } : undefined}
      />
      {label}
    </span>
  );
}

function DayHeading({
  date,
  at,
  seconds,
  onAdd,
  /** Day view: the `h1` already names this day, so the label would repeat it. */
  nameless = false,
}: {
  date: string;
  at: Date;
  seconds: number;
  onAdd: () => void;
  nameless?: boolean;
}) {
  const weekday = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    timeZone: tz,
  }).format(at);
  const dayNum = new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    timeZone: tz,
  }).format(at);

  const today = localDateKey(appNow(), tz) === date;

  const full = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: tz,
  }).format(at);

  return (
    <div
      data-today={today || undefined}
      className="min-w-0 flex-1 px-1 py-2 text-center"
    >
      {nameless ? null : (
        <>
          <div className="type-label text-subtle">{weekday}</div>
          {/* Today takes the heavier role as well as the stronger ink: one
              column out of seven has to be findable without reading. */}
          <div
            className={
              today ? 'type-heading text-strong' : 'type-body text-primary'
            }
          >
            {dayNum}
          </div>
        </>
      )}
      <div className="flex justify-center">
        <span className="relative type-meta text-subtle">
          {seconds > 0 ? formatCompact(seconds) : '—'}
          <KeyboardAdd
            label={`Add an entry on ${full}`}
            onClick={onAdd}
            side="right"
          />
        </span>
      </div>
    </div>
  );
}
