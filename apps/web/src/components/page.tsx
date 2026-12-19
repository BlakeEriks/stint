'use client';

import { BackLink } from './back-link';
import { useScrollerFocus } from '@/lib/client/use-scroller-focus';

/**
 * The panel's one spacing number, on all four sides of every region.
 *
 * It is the outer margin, the rules' own inset, and — because the pairing grid
 * carries no gutter — half the gap between two halves. Two regions side by side
 * sit apart by exactly twice what either sits from the panel's edge, which is
 * the spacing the outer margin already implies.
 *
 * A grid gutter on top of this is a second number governing the same gap, and
 * the two drift: at a 16px gutter the middle read 2.8x the margin.
 *
 * Off Tailwind's scale at 18px deliberately — 20 (`5`) leaves the middle wide,
 * 16 (`4`) crowds the panel's corner.
 */
const INSET = 'px-[18px]';

/**
 * The content column. No screen sets its own width; `wide` is for screens that
 * are a grid rather than a column.
 *
 * Its padding is `INSET` on every side, so a region's rule — which spans the
 * column — stops that far short of the panel's edges. A screen with a
 * `title` gets the frame's `TitleBar` above the region that scrolls.
 */
export function Page({
  title,
  actions,
  wide = false,
  flush = false,
  fills = false,
  workspace = false,
  children,
}: {
  /** The screen's title, in the frame's bar; none for a screen that draws
   *  its own heading or has none. */
  title?: string;
  /** What sits at the bar's right: the screen's action, or its tabs. */
  actions?: React.ReactNode;
  wide?: boolean;
  /**
   * For a screen whose content IS the panel rather than sitting on it.
   *
   * This padding is inset from the frame, and the panel is the frame's
   * surface — so on such a screen it lands INSIDE the panel and doubles
   * whatever inset the regions already carry. The panel owns its own.
   */
  flush?: boolean;
  /**
   * For a screen that owns a scroll of its own: the column takes the panel's
   * height instead of its content's, so a child measuring `flex-1` measures
   * against the panel. Opt-in, because a screen that reads as a column wants
   * the frame's single scroll and nothing else.
   *
   * It starts at `xl`, where the panel becomes a bounded scroller; below it
   * the panel is sized by its content inside a scrolling column, so a
   * full-height column here would resolve against nothing.
   */
  fills?: boolean;
  /**
   * For a screen that is a tool rather than a page to read: it takes the
   * column's whole width, with no measure.
   */
  workspace?: boolean;
  children: React.ReactNode;
}) {
  const measure = measureOf(workspace, wide);
  return (
    <main className={FILL}>
      {title ? (
        <TitleBar title={title} actions={actions} measure={measure} />
      ) : null}
      {/* The region that scrolls at `xl`; below it the column around the
          panel scrolls, and this is only a wrapper. Under a title bar its
          gutter is kept on both edges, so a scrollbar that takes room (macOS
          set to always show them, Windows) doesn't move the centered column
          off the title, which sits outside it. */}
      <div
        tabIndex={useScrollerFocus()}
        data-content-scroller
        className={`xl:min-h-0 xl:flex-1 xl:overflow-y-auto${title === undefined ? '' : ' xl:[scrollbar-gutter:stable_both-edges]'}`}
      >
        <div
          className={`mx-auto ${insetOf(flush, title !== undefined)}${measure}${fills ? ' xl:flex xl:h-full xl:min-h-0 xl:flex-col' : ''}`}
        >
          {children}
        </div>
      </div>
    </main>
  );
}

const measureOf = (workspace: boolean, wide: boolean) =>
  workspace ? 'max-w-none' : wide ? 'max-w-6xl' : 'max-w-3xl';

/** The column's inset: none when `flush`; under a title bar, below only,
 *  since the bar's rule already holds the top. */
const insetOf = (flush: boolean, titled: boolean) =>
  flush ? '' : `${INSET} ${titled ? 'pb-[18px]' : 'py-[18px]'} `;

/**
 * Where a heading pins under the frame's bar: the bar's 67px below `xl` —
 * the page's 18px inset, a 36px row, 12px under it and its rule — and the
 * scroller's own top at `xl`, where the bar sits outside it.
 */
export const UNDER_TITLE_BAR = 'sm:top-[67px] xl:top-0';

/**
 * A screen's title and what sits beside it, placed by the frame so every
 * screen places them alike (`.claude/rules/web-ui.md`). On a phone it does
 * not pin: the app header and nav already do, and a third pinned band would
 * leave little to read.
 */
function TitleBar({
  title,
  actions,
  measure,
}: {
  title: string;
  actions: React.ReactNode;
  /** The column's measure, so the title lines up with it: the inset goes
      inside the measure, as the column's does, or the two part by 18px once
      the window is wider than the measure. */
  measure: string;
}) {
  return (
    <header
      className={`z-20 border-b border-edge-subtle bg-surface-primary pt-[18px] pb-3 sm:sticky sm:top-0 xl:static xl:flex-none`}
    >
      {/* A 36px row whether or not an action fills it, so the bar is one
          height on every screen. */}
      <div
        className={`mx-auto flex min-h-9 items-center justify-between gap-3 ${INSET} ${measure}`}
      >
        <h1 className="type-title text-strong">{title}</h1>
        {actions}
      </div>
    </header>
  );
}

/** A column between `fills` and the region that scrolls, passing the height down. */
export const FILL = 'xl:flex xl:min-h-0 xl:flex-1 xl:flex-col';

/**
 * A detail screen: a back link, then the content. `back` is where this record
 * sits, and where the link goes when the reader came from there or from
 * outside the app; otherwise it returns to the section they came from.
 */
export function DetailPage({
  back,
  label,
  workspace = false,
  letter = false,
  fills = false,
  children,
}: {
  back: string;
  label: string;
  workspace?: boolean;
  /** `Page`'s, carried through the column so a child can own the scroll. */
  fills?: boolean;
  /** One centered column a Letter page wide (816px), the back link in it,
   *  for a screen whose subject is the page itself. */
  letter?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Page workspace={workspace} fills={fills}>
      <div
        className={`${letter ? 'mx-auto w-full max-w-[816px]' : ''}${fills ? ` ${FILL}` : ''}`}
      >
        <BackLink up={back} label={label} />
        <div className={`mt-4${fills ? ` ${FILL}` : ''}`}>{children}</div>
      </div>
    </Page>
  );
}
