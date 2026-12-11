import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { localDateKey } from '@stint/core';
import { account, running } from '@/mocks/db';
import { entry, id, ids, withSubClients } from '@/mocks/fixtures';
import { ZONE } from '@/mocks/time.mts';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import {
  desktop,
  failing,
  light,
  macbook,
  macbook16,
  phone,
  screen,
  stalled,
  tablet,
  wide,
} from '@/mocks/screen';
import { Home } from './home';

const meta = {
  title: 'Screens/Home',
  component: Home,
  ...screen('/'),
} satisfies Meta<typeof Home>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Mid-month: the week half done, the month on pace, two invoices out. */
export const Desktop: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    // The count, never the worst of them: naming one drops the others.
    await expect(await page.findByText(/2 open invoices/)).toBeVisible();

    // Friday to Sunday are unworked: no bar, and an em-dash holds each caption.
    const week = await page.findByRole('img', { name: /FRI not yet worked/ });
    await expect(week.querySelectorAll('[data-bar]')).toHaveLength(4);
    await expect(within(week).getAllByText('—')).toHaveLength(3);

    // Mid-month, `today` clears both ends of the axis.
    const axis = within(
      (await page.findByText('today')).parentElement as HTMLElement,
    );
    await expect(axis.getByText('Sep 1')).toBeVisible();
    await expect(axis.getByText('Sep 30')).toBeVisible();
  },
};
export const Tablet: Story = { ...tablet };
/** Below `@2xl` the regions stack into one column, and the week's seven
 *  columns still keep each day's hours and money apart from its neighbor's. */
export const Phone: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    const week = await within(canvasElement).findByRole('img', {
      name: /FRI not yet worked/,
    });
    for (const selector of ['[data-hours]', '[data-money]']) {
      // The text's own box: a label's element is its column's width, and the
      // text overflows it.
      const boxes = [...week.querySelectorAll(selector)].map((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        return text.getBoundingClientRect();
      });
      await expect(boxes.length).toBeGreaterThan(1);
      for (const [i, box] of boxes.slice(1).entries())
        await expect(box.left).toBeGreaterThanOrEqual(
          (boxes[i] as DOMRect).right,
        );
    }
  },
};
export const Light: Story = { ...light };

/** A timer running: its task leads Today, and the timer bar counts it.
 *  Earned, the week's bar and the month count the session so far. */
export const Running: Story = { ...desktop, parameters: account('running') };

/** Work under sub-clients (US1 scenarios 3, 4 and 8): today's pips, the
 *  week's bars, the month's strip and legend, and the running timer's tag
 *  take the sub-client's color, the legend names each sub-client, and time
 *  directly under the client keeps the client's color and name. */
export const SubClients: Story = {
  ...desktop,
  parameters: account((db) => {
    withSubClients(db);
    const today = localDateKey(db.now, ZONE);
    db.entries.push(
      entry(9001, today, '12:45', 45, ids.planning, 'Quarterly roadmap'),
      running(db, '13:45', ids.rush, 'Checkout timeout fix'),
    );
  }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const cascade = 'rgb(66, 181, 154)';
    const pinecrest = 'rgb(211, 139, 89)';
    const northwind = 'rgb(110, 161, 226)';
    const one = (selector: string) =>
      canvasElement.querySelector(selector) as HTMLElement;

    const pip = (task: string) =>
      [...canvasElement.querySelectorAll('[data-task]')]
        .find((row) => row.textContent?.startsWith(task))
        ?.querySelector('span[aria-hidden][style]');
    await waitFor(async () => {
      await expect(pip('Filter panel and saved views')).toHaveStyle({
        backgroundColor: cascade,
      });
      await expect(pip('Quarterly roadmap')).toHaveStyle({
        backgroundColor: northwind,
      });
    });

    const tag = within(page.getByRole('region', { name: 'Timer' })).getByText(
      'Rush: peak season fixes',
    ).parentElement as HTMLElement;
    await expect(tag.querySelector('[aria-hidden]')).toHaveStyle({
      backgroundColor: pinecrest,
    });

    // Keyed by who the work is for: a sub-client's id, else the client's.
    for (const [key, color, name] of [
      [ids.cascade, cascade, 'Cascade Outfitters'],
      [ids.pinecrest, pinecrest, 'Pinecrest Foods'],
      [ids.northwind, northwind, 'Northwind Trading'],
    ] as const) {
      await expect(one(`[data-segment="${key}"]`)).toHaveStyle({
        backgroundColor: color,
      });
      await expect(one(`[data-band="${key}"]`)).toHaveStyle({
        backgroundColor: color,
      });
      const legend = one(`[data-legend-key="${key}"]`);
      await expect(legend).toHaveTextContent(name);
      await expect(legend.querySelector('[aria-hidden]')).toHaveStyle({
        backgroundColor: color,
      });
    }
  },
};

/** The fill as painted: 255 is opaque, whatever color syntax it computes to. */
function alpha(el: Element) {
  const paint = document.createElement('canvas').getContext('2d');
  if (!paint) throw new Error('No 2d canvas');
  paint.fillStyle = getComputedStyle(el).backgroundColor;
  paint.fillRect(0, 0, 1, 1);
  return paint.getImageData(0, 0, 1, 1).data[3];
}

async function scrollTo(top: number) {
  window.scrollTo(0, top);
  await new Promise(requestAnimationFrame);
}

/** On a phone the page scrolls between a pinned header and a floating timer
 *  bar, and nothing under either shows through, in either theme. */
export const RunningPhoneScrolled: Story = {
  ...phone,
  parameters: account('running'),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const bar = await page.findByRole('region', { name: 'Timer' });
    await within(bar).findByRole('button', { name: 'Stop timer' });
    const header = canvasElement.querySelector('header') as HTMLElement;
    const nav = page.getByRole('navigation', { name: 'Sections' });
    const gap = () => window.innerHeight - bar.getBoundingClientRect().bottom;

    await scrollTo(document.documentElement.scrollHeight / 2);
    await expect(header.getBoundingClientRect().top).toBe(0);
    await expect(nav.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      header.getBoundingClientRect().bottom,
    );
    await expect(nav.getBoundingClientRect().bottom).toBeLessThan(120);
    const html = document.documentElement;
    for (const theme of ['light', 'dark']) {
      html.dataset.theme = theme;
      for (const el of [header, nav, bar]) await expect(alpha(el)).toBe(255);
    }
    // Floating mid-scroll, by the gap it has at the end of the page.
    const floating = gap();
    await expect(floating).toBeGreaterThanOrEqual(12);
    await scrollTo(html.scrollHeight);
    await expect(Math.abs(gap() - floating)).toBeLessThanOrEqual(1);
  },
};

/** A Today row is a summary line: pressing it starts nothing. */
export const TodayRowInert: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await page.findByRole('button', { name: 'Start timer' });
    const [row] = await page.findAllByText(/^Filter panel and saved views/);
    await userEvent.click(row as HTMLElement);
    // Past the mock server's answer, so a start would have landed by now.
    await new Promise((r) => setTimeout(r, 1000));
    await expect(page.queryByRole('button', { name: 'Stop timer' })).toBeNull();
  },
};

/** Stop pressed and not yet answered: the bar and the hours have moved, and
 *  the money, which the client never predicts, pulses until the answer
 *  brings it. */
export const StopSettling: Story = {
  ...desktop,
  parameters: { ...account('running'), ...stalled('stopTimer') },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const panel = within(canvasElement);
    await panel.findByText(/^Today · /);
    await expect(canvasElement.querySelector('[data-settling]')).toBeNull();
    await userEvent.click(
      await page.findByRole('button', { name: 'Stop timer' }),
    );
    await page.findByRole('button', { name: 'Start timer' });
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll('[data-settling]').length,
      ).toBeGreaterThan(0),
    );
    await expect(
      canvasElement.querySelector('[data-money][data-settling]'),
    ).not.toBeNull();
  },
};

/** A timer on unrated work: its time counts, and Earned does not move. */
export const RunningUnrated: Story = {
  ...desktop,
  parameters: account('runningUnrated'),
};

/** On its way: the panel holds one quiet word, and none of its regions,
 *  until everything it draws has arrived. */
export const Loading: Story = {
  ...desktop,
  parameters: stalled('stats'),
  play: async ({ canvasElement }) => {
    const panel = within(canvasElement.querySelector('main') as HTMLElement);
    await expect(await panel.findByRole('status')).toHaveTextContent('Loading');
    await expect(panel.queryByText(/Today ·/)).toBeNull();
    await expect(
      panel.queryByRole('img', { name: /not yet worked/ }),
    ).toBeNull();
  },
};

/** The panel paints once: the first frame that has the week's bars already
 *  has them in their clients' colors, and the legend naming those clients. */
export const OneStep: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const week = await within(canvasElement).findByRole('img', {
      name: /not yet worked/,
    });
    // No waiting from here: what the bars first show is what they show.
    await expect(
      week.querySelectorAll('[data-segment]:not([data-segment="internal"])')
        .length,
    ).toBeGreaterThan(0);
    await expect(
      canvasElement.querySelectorAll(
        '[data-legend-key]:not([data-legend-key="internal"])',
      ).length,
    ).toBeGreaterThan(0);
  },
};

const noRate = account((db) => {
  db.settings.defaultHourlyRate = null;
});

/** No default rate: the Inbox asks for one, after the invoice rows and
 *  before the entry rows, and counts it. */
export const NoRate: Story = {
  ...desktop,
  parameters: noRate,
  play: async ({ canvasElement }) => {
    const inbox = within(
      await within(canvasElement).findByRole('region', { name: 'Inbox' }),
    );
    const row = (await inbox.findByText('Set your default rate')).closest('li');
    const rows = [...(row?.parentElement?.children ?? [])];
    const at = rows.indexOf(row as Element);
    await expect(
      rows[at - 1]?.querySelector('a[href^="/invoices/"]'),
    ).not.toBeNull();
    await expect(
      rows[at + 1]?.querySelector('a[href^="/invoices/"]'),
    ).toBeNull();
  },
};

const blockedDraft = account((db) => {
  const draft = db.invoices.find((i) => i.status === 'draft');
  if (!draft) return;
  draft.periodEnd = '2026-01-31';
  draft.unratedEntries = [
    { id: id(9002), taskName: 'Kickoff', startedAt: '2026-01-05T15:00:00Z' },
  ];
});

/** A stale draft that can't be sent as it stands says so and offers no
 *  Mark sent or Download, which would only be refused; its page says why. */
export const StaleDraftBlocked: Story = {
  ...desktop,
  parameters: blockedDraft,
  play: async ({ canvasElement }) => {
    const inbox = within(
      await within(canvasElement).findByRole('region', { name: 'Inbox' }),
    );
    const row = (await inbox.findByText(/can’t be sent yet/)).closest('li');
    await expect(row?.querySelector('a[href^="/invoices/"]')).not.toBeNull();
    await expect(
      within(row as HTMLElement).queryByRole('button', {
        name: /^Mark sent, /,
      }),
    ).toBeNull();
    await expect(
      within(row as HTMLElement).queryByRole('link', { name: /^Download, / }),
    ).toBeNull();
  },
};

const downloadedDraft = account((db) => {
  const draft = db.invoices.find((i) => i.status === 'draft');
  if (!draft) return;
  draft.periodEnd = '2026-01-31';
  draft.dueBeforeIssue = { download: true, send: false };
});

/** A stale draft downloaded before its typed due date still offers Mark
 *  sent, for the PDF the client holds, but no new Download. */
export const StaleDraftDownloaded: Story = {
  ...desktop,
  parameters: downloadedDraft,
  play: async ({ canvasElement }) => {
    const inbox = within(
      await within(canvasElement).findByRole('region', { name: 'Inbox' }),
    );
    const row = (await inbox.findByText(/^Draft, \d+d old$/)).closest('li');
    await expect(
      within(row as HTMLElement).getByRole('button', {
        name: /^Mark sent, /,
      }),
    ).toBeVisible();
    await expect(
      within(row as HTMLElement).queryByRole('link', { name: /^Download, / }),
    ).toBeNull();
  },
};

const staleDraft = account((db) => {
  const draft = db.invoices.find((i) => i.status === 'draft');
  if (!draft) return;
  draft.entryCount = 14;
});

/** A stale draft's Mark sent asks in the invoice page's dialog, which names
 *  what it fixes; Keep as draft keeps the row, and Mark sent takes it away. */
export const StaleDraftMarkSent: Story = {
  ...desktop,
  parameters: staleDraft,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const inbox = within(
      await within(canvasElement).findByRole('region', { name: 'Inbox' }),
    );
    const send = await inbox.findByRole('button', { name: /^Mark sent, / });

    await userEvent.click(send);
    let dialog = within(await body.findByRole('dialog'));
    await expect(
      dialog.getByText(
        'This records that you sent it. Its 14 entries, any expenses on it and its $2,787.60 total stop changing. To correct it later, void it and issue a new one.',
      ),
    ).toBeVisible();
    await userEvent.click(
      dialog.getByRole('button', { name: 'Keep as draft' }),
    );
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
    await expect(send).toBeVisible();

    await userEvent.click(send);
    dialog = within(await body.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Mark sent' }));
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(inbox.queryByRole('button', { name: /^Mark sent, / })).toBeNull(),
    );
  },
};

const oldTerms = account((db) => {
  db.legacyPaymentTerms = 'Payment by check, thanks';
});

/** Old terms the move to days couldn't read: the Inbox quotes them and asks
 *  for days, and saving takes the row away. */
export const TermsToCheck: Story = {
  ...desktop,
  parameters: oldTerms,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const inbox = within(await page.findByRole('region', { name: 'Inbox' }));
    await expect(
      await inbox.findByText(/You wrote “Payment by check, thanks”/),
    ).toBeVisible();
    const field = inbox.getByLabelText('Payment terms in days');
    await expect(field).toHaveValue('30');
    await userEvent.clear(field);
    await userEvent.type(field, '15');
    await userEvent.click(inbox.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(page.queryByText('Check your payment terms')).toBeNull(),
    );
  },
};

/** Saving a rate takes the row away at once, and Home prices its work. */
export const SaveRate: Story = {
  ...desktop,
  parameters: noRate,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const field = await page.findByRole('spinbutton', {
      name: 'Default hourly rate',
    });
    await userEvent.type(field, '125');
    await userEvent.click(page.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(page.queryByText('Set your default rate')).toBeNull(),
    );
  },
};

/** Saving a negative rate is refused on the row, before any request. */
export const RateInvalid: Story = {
  ...desktop,
  parameters: noRate,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.type(
      await page.findByRole('spinbutton', { name: 'Default hourly rate' }),
      '-5',
    );
    await userEvent.click(page.getByRole('button', { name: 'Save' }));
    await expect(
      await page.findByText('Enter a rate of zero or more, to the cent.'),
    ).toBeVisible();
    await expect(page.getByText('Set your default rate')).toBeVisible();
  },
};

/** The server refuses the rate: the row comes back holding it, and says why. */
export const RateRejected: Story = {
  ...desktop,
  parameters: { ...noRate, ...failing('updateSettings') },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.type(
      await page.findByRole('spinbutton', { name: 'Default hourly rate' }),
      '125',
    );
    await userEvent.click(page.getByRole('button', { name: 'Save' }));
    await expect(await page.findByRole('alert')).not.toBeEmptyDOMElement();
    await expect(
      page.getByRole('spinbutton', { name: 'Default hourly rate' }),
    ).toHaveValue(125);
  },
};

/** A new account: every figure is zero and nothing is extrapolated, dimmed
 *  behind a message asking for the first entry, which that entry lifts. */
export const Empty: Story = {
  ...desktop,
  parameters: account('empty'),
  play: async ({ canvasElement, loaded }) => {
    const page = within(canvasElement);
    await page.findByText('Unbilled');
    await loaded.settle();
    // No `$0.00 awaiting`: a figure standing in for the absence of one.
    await expect(page.queryByText(/open invoice/)).toBeNull();
    // One neutral band would say the month came from nobody.
    await expect(canvasElement.querySelector('[data-strip]')).toBeNull();

    // The day keeps its rows, and no pip: a ring would claim internal work.
    const rows = canvasElement.querySelectorAll('[data-entry-empty]');
    await expect(rows).toHaveLength(3);
    for (const row of rows)
      await expect(row.querySelector('[data-pip]')).toBeNull();

    await expect(await page.findByText('Add your first entry')).toBeVisible();
    await userEvent.click(
      await within(canvasElement.ownerDocument.body).findByRole('button', {
        name: 'Start timer',
      }),
    );
    await waitFor(() =>
      expect(page.queryByText('Add your first entry')).toBeNull(),
    );
  },
};

/** Tuesday's work has no rate anywhere in its chain: a bar, and no money. */
export const UnratedDay: Story = {
  ...desktop,
  parameters: account((db) => {
    db.settings.defaultHourlyRate = null;
    // Meridian inherits the default, so all of Tuesday is now unrated.
    for (const e of db.entries)
      if (
        e.isBillable &&
        localDateKey(new Date(e.startedAt), ZONE) === '2026-09-15'
      )
        e.projectId = ids.pipeline;
  }),
  play: async ({ canvasElement }) => {
    const week = await within(canvasElement).findByRole('img', {
      name: /TUE \d+h( \d+m)?, WED/,
    });
    const bar = week.querySelector('[data-bar="2026-09-15"]') as HTMLElement;
    await expect(bar.getBoundingClientRect().height).toBeGreaterThan(0);
    await expect(bar.textContent).toBe('');
  },
};

/** Internal work today: a hollow ring where a client's color would be. */
export const InternalToday: Story = {
  ...desktop,
  parameters: account((db) => {
    db.entries.push(
      entry(
        9001,
        localDateKey(db.now, ZONE),
        '14:00',
        30,
        ids.admin,
        'Invoicing and bookkeeping',
      ),
    );
  }),
  play: async ({ canvasElement }) => {
    const ring = (task: string) =>
      [...canvasElement.querySelectorAll('[data-task]')]
        .find((row) => row.textContent?.startsWith(task))
        ?.querySelector('[data-pip="internal"]');
    await waitFor(async () => {
      await expect(ring('Invoicing and bookkeeping')).toBeTruthy();
      await expect(ring('Filter panel and saved views')).toBeNull();
    });
  },
};

/** Six tasks today: the list scrolls, and the keyboard can reach it. */
export const TodayScrolls: Story = {
  ...desktop,
  parameters: account((db) => {
    const today = localDateKey(db.now, ZONE);
    for (const [i, task] of [
      'Standup',
      'Code review',
      'Release notes',
      'Client call',
      'Bug triage',
      'Planning',
    ].entries())
      db.entries.push(
        entry(9100 + i, today, `0${i}:00`, 30, ids.warehouse, task),
      );
  }),
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole('region', {
      name: "Today's tasks",
    });
    await waitFor(() =>
      expect(list.scrollHeight).toBeGreaterThan(list.clientHeight),
    );
    await expect(list).toHaveAttribute('tabindex', '0');
  },
};

/** The figures failed to load: the panel says so, never blank. */
export const Failed: Story = {
  ...desktop,
  parameters: failing('stats'),
  play: async ({ canvasElement }) => {
    // The panel's; the dock, which reads the same stats, says so too.
    const panel = within(canvasElement.querySelector('main') as HTMLElement);
    await expect(
      await panel.findByText('Couldn’t load this. Try again.'),
    ).toBeVisible();
  },
};

/** The panel shows whole, legend included, with no scroll; returns the
 *  scrolling panel. */
async function fitsWhole(canvasElement: HTMLElement) {
  const legend = await waitFor(() => {
    const found = canvasElement.querySelector('[data-legend="clients"]');
    if (!found) throw new Error('No legend yet');
    return found;
  });
  let panel = legend.parentElement;
  while (panel && getComputedStyle(panel).overflowY !== 'auto') {
    panel = panel.parentElement;
  }
  if (!panel) throw new Error('Home sits in no scrolling panel');
  await waitFor(() => {
    expect(panel.scrollHeight).toBeLessThanOrEqual(panel.clientHeight);
    expect(legend.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      panel.getBoundingClientRect().bottom,
    );
  });
  return panel;
}

/** Past `2xl` the frame is capped, and Home fits it whole. */
export const Wide: Story = {
  ...wide,
  play: async ({ canvasElement }) => {
    await fitsWhole(canvasElement);
  },
};

/** A 13-inch MacBook shows Home whole, even with a dozen clients in the
 *  legend: it keeps one row, and the keys that don't fit fold into
 *  `+N more`, which names them. */
export const MacBook: Story = {
  ...macbook,
  parameters: account((db) => {
    const today = localDateKey(db.now, ZONE);
    const [base] = db.clients;
    const [work] = db.projects;
    if (!base || !work) return;
    for (const [i, name] of [
      'Halvorsen Engineering',
      'Quill & Ledger',
      'Tidewater Logistics',
      'Bramble Health',
      'Ostrava Partners',
      'Pinecrest Schools',
      'Kestrel Analytics',
      'Larkspur Media',
      'Copperline Freight',
    ].entries()) {
      const client = { ...base, id: id(700 + i), name };
      const project = { ...work, id: id(800 + i), clientId: client.id };
      db.clients.push(client);
      db.projects.push(project);
      db.entries.push(entry(9200 + i, today, `0${i}:00`, 30, project.id, name));
    }
  }),
  play: async ({ canvasElement }) => {
    await fitsWhole(canvasElement);
    const more = await within(canvasElement).findByText(/^\+\d+ more/);
    await expect(more).toHaveAttribute(
      'title',
      expect.stringContaining('Copperline Freight'),
    );
  },
};

/** A 16-inch MacBook's taller frame: the charts grow until Home fills it,
 *  rather than leaving a gap beneath the legend. */
export const MacBook16: Story = {
  ...macbook16,
  play: async ({ canvasElement }) => {
    const panel = await fitsWhole(canvasElement);
    // The scroller's one child: Home's column.
    const content = panel.firstElementChild as HTMLElement;
    await expect(
      panel.clientHeight - content.getBoundingClientRect().height,
    ).toBeLessThan(24);
  },
};

/** Below `@2xl` the month stacks under the week rather than dropping out. */
export const PhoneMonth: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(/This month/),
    ).toBeInTheDocument();
  },
};

/** The month's second day: `Sep 1` gives way to `today` rather than touching it. */
export const MonthStart: Story = {
  ...desktop,
  parameters: { now: '2026-09-02T19:30:00.000Z' },
  play: async ({ canvasElement }) => {
    const axis = await within(canvasElement).findByText('today');
    await expect(
      within(axis.parentElement as HTMLElement).getByText('Sep 1'),
    ).not.toBeVisible();
  },
};

/** A client billed in euros: Unbilled totals the dollars alone and says
 *  other currencies are left out, rather than adding euros to dollars. */
export const OtherCurrency: Story = {
  ...desktop,
  parameters: account((db) => {
    for (const c of db.clients.slice(1)) c.currency = 'EUR';
  }),
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText('Other currencies not included'),
    ).toBeVisible();
  },
};

/** The month's first day: the axis is drawn with today's work as a dot, and
 *  the dash under On track for says when a projection starts. */
export const MonthFirst: Story = {
  ...desktop,
  parameters: { now: '2026-10-01T19:30:00.000Z' },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(
      await page.findByLabelText('Not projected yet'),
    ).toHaveTextContent('—');
    await expect(page.getByText('From Mon, Oct 5')).toBeVisible();
    await expect(page.getByText('today')).toBeVisible();
    await expect(page.queryByText(/business days/)).toBeNull();
  },
};

/** A Sunday 1st with nothing worked: the axis is drawn, unlabeled. */
export const MonthFirstEmpty: Story = {
  ...desktop,
  parameters: { ...account('empty'), now: '2026-11-01T19:30:00.000Z' },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('From Wed, Nov 4');
    const yAxis = canvasElement.querySelector('[data-axis="y"]');
    await expect(yAxis?.textContent).toBe('');
  },
};

/** The month's last day: `today` takes `Sep 30`'s place, flush with the axis's end. */
export const MonthEnd: Story = {
  ...desktop,
  parameters: { now: '2026-09-30T19:30:00.000Z' },
  play: async ({ canvasElement }) => {
    const axis = await within(canvasElement).findByText('today');
    await expect(
      within(axis.parentElement as HTMLElement).getByText('Sep 30'),
    ).not.toBeVisible();
  },
};

/** Late in the month: `today` takes `Sep 30`'s place, and `Sep 1` stays. */
export const MonthLate: Story = {
  ...desktop,
  parameters: { now: '2026-09-28T19:30:00.000Z' },
  play: async ({ canvasElement }) => {
    const axis = await within(canvasElement).findByText('today');
    const dates = within(axis.parentElement as HTMLElement);
    await expect(dates.getByText('Sep 1')).toBeVisible();
    await expect(dates.getByText('Sep 30')).not.toBeVisible();
  },
};
