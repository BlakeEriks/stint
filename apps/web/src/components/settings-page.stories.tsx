import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, spyOn, userEvent, waitFor, within } from 'storybook/test';
import { account, getDb } from '@/mocks/db';
import {
  desktop,
  failing,
  light,
  phone,
  screen,
  stalled,
  expectOpen,
  expectTitlePinned,
} from '@/mocks/screen';
import { localDateKey } from '@stint/core';
import { timeZone } from '@/lib/client/use-timer';
import { shortDate } from './invoice-bits';
import { SettingsPage } from './settings-page';

const meta = {
  title: 'Screens/Settings',
  component: SettingsPage,
  ...screen('/settings'),
} satisfies Meta<typeof SettingsPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** No save button: every field saves as it changes. One
    payment profile is the default, and only the other offers Make default. */
export const Desktop: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const heading = await within(canvasElement).findByRole('heading', {
      name: 'Payment details',
    });
    const payment = within(heading.closest('section') as HTMLElement);
    const rows = await payment.findAllByRole('listitem');
    const row = (name: string) =>
      within(rows.find((r) => r.textContent?.includes(name)) as HTMLElement);
    await expect(row('Business checking').getByText('Default')).toBeVisible();
    await expect(payment.getAllByText('Default')).toHaveLength(1);
    await expect(
      row('International wire').getByRole('button', { name: 'Make default' }),
    ).toBeVisible();
    await expect(
      payment.getAllByRole('button', { name: 'Make default' }),
    ).toHaveLength(1);
  },
};
/** Scrolled to the end, the title is still at the panel's top. */
export const Scrolled: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', {
      name: 'Delete account',
    });
    await expectTitlePinned(canvasElement, 'Settings');
  },
};
/** The invoice template shows by name alone, as the control that opens
    New invoice's Template dialog. */
export const InvoiceTemplate: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(
      await page.findByRole('button', { name: 'Template' }),
    ).toHaveTextContent('Standard');
    await expect(
      page.queryByRole('radiogroup', { name: 'Invoice template' }),
    ).toBeNull();
  },
};
/** Each number carries its unit inside the field, the way the rate does.
    Billing holds what invoices use; Inbox holds the lengths that flag an
    entry. */
export const SectionUnits: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    /* By a field, not the heading: the dock has an Inbox heading too. */
    const section = async (field: string) =>
      within(
        (await page.findByLabelText(field)).closest('section') as HTMLElement,
      );
    const billing = await section('Default hourly rate');
    const inbox = await section('Flag entries over');
    await expect(
      billing.getByRole('heading', { name: 'Billing' }),
    ).toBeVisible();
    await expect(inbox.getByRole('heading', { name: 'Inbox' })).toBeVisible();
    for (const [scope, label, unit] of [
      [billing, 'Default hourly rate', '/ hr'],
      [billing, 'Payment terms', 'days'],
      [inbox, 'Flag entries under', 'seconds'],
      [inbox, 'Flag entries over', 'hours'],
    ] as const) {
      const field = scope.getByLabelText(label).parentElement;
      await expect(within(field as HTMLElement).getByText(unit)).toBeVisible();
    }
  },
};
/** On a phone the theme toggle drops under the Appearance heading, every
    word still showing, and the page never scrolls sideways. */
export const Phone: Story = {
  ...phone,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const group = await page.findByRole('radiogroup', { name: 'Theme' });
    for (const word of ['System', 'Light', 'Dark']) {
      await expect(within(group).getByText(word)).toBeVisible();
    }
    const heading = page.getByText('This device only.').getBoundingClientRect();
    const toggle = group.getBoundingClientRect();
    await expect(toggle.top).toBeGreaterThanOrEqual(heading.bottom);
    const section = group.closest('section') as HTMLElement;
    await expect(toggle.right).toBeLessThanOrEqual(
      section.getBoundingClientRect().right,
    );
    const root = canvasElement.ownerDocument.documentElement;
    await expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  },
};
/** The form's theme hook must not restamp the toolbar's light theme. */
export const Light: Story = {
  ...light,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('radiogroup', { name: 'Theme' });
    await expect(canvasElement.ownerDocument.documentElement).toHaveAttribute(
      'data-theme',
      'light',
    );
  },
};

/** No payment details: invoices print without them. */
export const NoPaymentProfiles: Story = {
  ...desktop,
  parameters: account((db) => {
    db.paymentProfiles = [];
  }),
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(/Invoices print without them/),
    ).toBeVisible();
  },
};

/** Prefix comes first, then Next number, as the invoice prints them. The
    number goes anywhere past the numbers invoices hold: up to start past
    invoices sent before Stint, and back down after a raise. A number an
    invoice holds is refused, and the field says why. */
export const NextNumberPastUsed: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const field = await page.findByLabelText('Next number');
    // Prefix, then number, in reading and tab order, as the invoice prints.
    await expect(
      page.getByLabelText('Prefix').compareDocumentPosition(field),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await userEvent.clear(field);
    await userEvent.type(field, '20');
    await expect(
      await page.findByLabelText('Saved', {}, { timeout: 3000 }),
    ).toBeVisible();
    await userEvent.clear(field);
    await userEvent.type(field, '17');
    await expect(
      await page.findByLabelText('Saved', {}, { timeout: 3000 }),
    ).toBeVisible();
    await userEvent.clear(field);
    await userEvent.type(field, '15');
    await expect(
      await page.findByText(
        'Must be higher than STINT-0015, your latest invoice.',
        {},
        { timeout: 3000 },
      ),
    ).toBeVisible();
    await expect(page.getByText('Not saved')).toBeVisible();
    await expect(field).toHaveValue(17);
  },
};

/** Payment terms are whole days: 45 saves, and 400 is refused at the field
    without a request. */
export const PaymentTermsDays: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const field = await page.findByLabelText('Payment terms');
    await expect(field).toHaveValue('30');
    await userEvent.clear(field);
    await userEvent.type(field, '45');
    await expect(
      await page.findByLabelText('Saved', {}, { timeout: 3000 }),
    ).toBeVisible();
    await userEvent.clear(field);
    await userEvent.type(field, '400');
    await expect(page.getByText('Whole days, 0 to 365.')).toBeVisible();
  },
};

/** An inbox threshold the server would refuse is refused at the field,
    without a request, so a later valid edit in the section still saves. */
export const ThresholdRefused: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const under = await page.findByLabelText('Flag entries under');
    const inbox = within(under.closest('section') as HTMLElement);
    /* "-" alone, on the way to -5, must not clear the saved 60. */
    await userEvent.tripleClick(under);
    await userEvent.keyboard('-5');
    await expect(inbox.getByText('Whole seconds, 1 or more.')).toBeVisible();
    const over = inbox.getByLabelText('Flag entries over');
    await userEvent.clear(over);
    await userEvent.type(over, '10');
    await expect(
      await inbox.findByLabelText('Saved', {}, { timeout: 3000 }),
    ).toBeVisible();
    await expect(getDb().settings.minEntrySeconds).toBe(60);
  },
};

/** The account's billing zone, which every invoice reads its dates in: a
    zone found by search saves on its own. The list itself is Combobox's. */
export const BillingZone: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const field = await page.findByRole('combobox', {
      name: /Billing time zone/,
    });
    await expect(field).toHaveTextContent('America/New York');
    await userEvent.click(field);
    await userEvent.click(
      await page.findByRole('option', { name: 'America/Chicago' }),
    );
    await expect(
      await page.findByLabelText('Saved', {}, { timeout: 3000 }),
    ).toBeVisible();
    await expect(getDb().settings.billingTimeZone).toBe('America/Chicago');
  },
};

/** An account from before billing zones, with no invoice to take one
    from: the field says none is set. */
export const BillingZoneUnset: Story = {
  ...desktop,
  parameters: account((db) => {
    db.settings.billingTimeZone = null;
  }),
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole('combobox', {
        name: /Billing time zone/,
      }),
    ).toHaveTextContent(/^Not set$/);
  },
};

/** Past the ceiling is refused the same way: the field says why and shows
    the number the next invoice takes. */
export const NextNumberCeiling: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const field = await page.findByLabelText('Next number');
    await userEvent.clear(field);
    await userEvent.type(field, '1000000');
    await expect(
      await page.findByText(/go above 999999/, {}, { timeout: 3000 }),
    ).toBeVisible();
    await expect(field).toHaveValue(16);
  },
};

/** The checks New invoice's dialogs make hold here too: an email in the
    wrong shape, or a next number that isn't a whole number over zero, says
    why at its field and isn't saved. Prefix stops at 20 characters, and
    Next number has no browser ceiling: past it, the server's reason shows. */
export const SharedChecks: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const section = async (name: string) =>
      within(
        (await page.findByRole('heading', { name })).closest(
          'section',
        ) as HTMLElement,
      );
    const identity = await section('Business identity');
    const email = identity.getByLabelText('Email');
    await userEvent.tripleClick(email);
    await userEvent.keyboard('sam@');
    await expect(
      identity.getByText('Enter an email like you@example.com.'),
    ).toBeVisible();
    await expect(identity.queryByLabelText('Saving')).toBeNull();

    const numbering = await section('Invoice numbering');
    const next = numbering.getByLabelText('Next number');
    await expect(next).not.toHaveAttribute('max');
    await expect(numbering.getByLabelText('Prefix')).toHaveAttribute(
      'maxLength',
      '20',
    );
    await userEvent.tripleClick(next);
    await userEvent.keyboard('0');
    await expect(
      numbering.getByText('Enter a whole number over zero.'),
    ).toBeVisible();
    await expect(numbering.queryByLabelText('Saving')).toBeNull();
  },
};

export const Failed: Story = { ...desktop, parameters: failing('settings') };

/** Appearance is one row: System, which follows the OS, Light and Dark,
    and a press applies the theme at once. */
export const ThemeOptions: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const group = await page.findByRole('radiogroup', { name: 'Theme' });
    const options = within(group).getAllByRole('radio');
    await expect(options.map((o) => o.textContent)).toEqual([
      'System',
      'Light',
      'Dark',
    ]);
    const root = canvasElement.ownerDocument.documentElement;
    const before = root.getAttribute('data-theme');
    const other = before === 'light' ? 'Dark' : 'Light';
    await userEvent.click(within(group).getByRole('radio', { name: other }));
    await expect(root).toHaveAttribute('data-theme', other.toLowerCase());
  },
};

/** Deleting the account counts what goes, and the email typed is the gate. */
export const DeleteAccount: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: /Delete account/ }),
    );
    await expectOpen(canvasElement, 'dialog');
  },
};

/** Sign out sits beside Delete account, and is pending until the page
    leaves for /signin; Delete account waits with it. */
export const SignOutPending: Story = {
  ...desktop,
  parameters: stalled('signOut'),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await userEvent.click(
      await page.findByRole('button', { name: 'Sign out' }),
    );
    await expect(
      await page.findByRole('button', { name: 'Signing out…' }),
    ).toBeDisabled();
    await expect(
      page.getByRole('button', { name: 'Delete account' }),
    ).toBeDisabled();
  },
};

/** Payment details: US bank rails first, international additive. */
export const AddPaymentDetails: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: /Add payment details/ }),
    );
    await expectOpen(canvasElement, 'dialog');
  },
};

/** A refused "Make default" is said in the notice, naming the profile. */
export const MakeDefaultRefused: Story = {
  ...desktop,
  parameters: failing('updatePaymentProfile'),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: /Make default/ }),
    );
    await expect(
      await page.findByText(/Couldn’t make .+ the default/),
    ).toBeVisible();
  },
};

/** All or nothing: a failed delete says to try again. */
export const DeleteAccountFailed: Story = {
  ...desktop,
  parameters: failing('deleteAccount'),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: /Delete account/ }),
    );
    await userEvent.type(
      await page.findByRole('textbox', { name: /Type your email/ }),
      'dev@localhost.test',
    );
    await userEvent.click(
      page.getByRole('button', { name: 'Delete account and data' }),
    );
    await expect(
      await page.findByText(/Couldn't delete your account/),
    ).toBeVisible();
  },
};

const exportSection = async (canvasElement: HTMLElement) => {
  const heading = await within(canvasElement).findByRole('heading', {
    name: 'Export',
  });
  return within(heading.closest('section') as HTMLElement);
};

/** Export sits after Import: both files, one press each. A press saves the
    file the server named, built from the account. */
export const ExportDownload: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const section = await exportSection(canvasElement);
    const saved: string[] = [];
    const click = spyOn(
      HTMLAnchorElement.prototype,
      'click',
    ).mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
    await userEvent.click(
      section.getByRole('button', { name: 'Download entries' }),
    );
    await waitFor(() =>
      expect(saved).toEqual([
        expect.stringMatching(/^stint-entries-\d{4}-\d{2}-\d{2}\.csv$/),
      ]),
    );
    click.mockRestore();
    await expect(
      section.getByRole('button', { name: 'Download invoices' }),
    ).toBeEnabled();
  },
};

/** Downloading: the pressed button says it is preparing the file and waits;
    the other stays usable. */
export const ExportDownloading: Story = {
  ...desktop,
  parameters: stalled('exportEntries'),
  play: async ({ canvasElement }) => {
    const section = await exportSection(canvasElement);
    await userEvent.click(
      section.getByRole('button', { name: 'Download entries' }),
    );
    await expect(
      await section.findByRole('button', { name: 'Preparing' }),
    ).toBeDisabled();
    await expect(
      section.getByRole('button', { name: 'Download invoices' }),
    ).toBeEnabled();
  },
};

/** Failed: the section says so, and the button is ready to try again. */
export const ExportFailed: Story = {
  ...desktop,
  parameters: failing('exportInvoices'),
  play: async ({ canvasElement }) => {
    const section = await exportSection(canvasElement);
    await userEvent.click(
      section.getByRole('button', { name: 'Download invoices' }),
    );
    await expect(await section.findByRole('alert')).toHaveTextContent(
      'The download didn’t complete. Try again.',
    );
    await expect(
      section.getByRole('button', { name: 'Download invoices' }),
    ).toBeEnabled();
  },
};

/** On its way: one quiet word where it will be, and none of it until all of
 *  it has arrived. */
export const Loading: Story = {
  ...desktop,
  parameters: stalled('paymentProfiles'),
  play: async ({ canvasElement }) => {
    const main = canvasElement.querySelector('main') as HTMLElement;
    const region = within(main);
    await expect(await region.findByRole('status')).toHaveTextContent(
      'Loading',
    );
    // The whole page waits: no section paints ahead of the rest.
    await expect(region.queryByText('Import')).toBeNull();
    await expect(region.queryByRole('button', { name: /export/i })).toBeNull();
    // Centered on the card, not tucked under the title.
    const panel = main.parentElement as HTMLElement;
    const word = (await region.findByRole('status')).getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    await expect(
      Math.abs(word.top + word.height / 2 - (box.top + box.height / 2)),
    ).toBeLessThan(4);
  },
};

const connectedApps = async (canvasElement: HTMLElement) => {
  const heading = await within(canvasElement).findByRole('heading', {
    name: 'Connected apps',
  });
  return within(heading.closest('section') as HTMLElement);
};

/** An approved app is listed with its date; Revoke takes it off once answered. */
export const ConnectedApps: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const apps = await connectedApps(canvasElement);
    await expect(apps.getByText('Claude Code')).toBeVisible();
    const [app] = getDb().connectedApps;
    if (!app) throw new Error('The fixture has no connected app.');
    const day = shortDate(localDateKey(new Date(app.grantedAt), timeZone));
    await expect(apps.getByText(`Approved ${day}`)).toBeVisible();
    await userEvent.click(apps.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(apps.queryByText('Claude Code')).toBeNull());
  },
};

/** Revoke waits on the server, since it can't be taken back. */
export const RevokePending: Story = {
  ...desktop,
  parameters: stalled('revokeConnectedApp'),
  play: async ({ canvasElement }) => {
    const apps = await connectedApps(canvasElement);
    await userEvent.click(apps.getByRole('button', { name: 'Revoke' }));
    await expect(
      apps.getByRole('button', { name: 'Revoking…' }),
    ).toBeDisabled();
    await expect(apps.getByText('Claude Code')).toBeVisible();
  },
};

/** None connected: it says how to connect Claude. */
export const NoConnectedApps: Story = {
  ...desktop,
  parameters: account((db) => {
    db.connectedApps = [];
  }),
  play: async ({ canvasElement }) => {
    const apps = await connectedApps(canvasElement);
    await expect(apps.getByText(/\/api\/mcp$/)).toBeVisible();
  },
};

/** A refused revoke says so in the notice. */
export const RevokeRefused: Story = {
  ...desktop,
  parameters: failing('revokeConnectedApp'),
  play: async ({ canvasElement }) => {
    const apps = await connectedApps(canvasElement);
    await userEvent.click(apps.getByRole('button', { name: 'Revoke' }));
    const page = within(canvasElement.ownerDocument.body);
    await expect(
      await page.findByText(/Couldn’t revoke Claude Code/),
    ).toBeVisible();
  },
};

/** The calendar feed's section, found by its heading. */
const feedSection = async (canvasElement: HTMLElement) =>
  within(
    (
      await within(canvasElement).findByRole('heading', {
        name: 'Calendar feed',
      })
    ).closest('section') as HTMLElement,
  );

/** A pasted link is read before it's saved; saved, it shows by its host
    alone. */
export const CalendarFeedSave: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const feed = await feedSection(canvasElement);
    await userEvent.type(
      feed.getByLabelText('Feed link'),
      'webcal://calendar.google.com/calendar/ical/secret/basic.ics',
    );
    await userEvent.click(feed.getByRole('button', { name: 'Save link' }));
    await expect(await feed.findByText('calendar.google.com')).toBeVisible();
    await expect(feed.queryByText(/basic\.ics/)).toBeNull();
  },
};

/** While the server reads the link, the button says so. */
export const CalendarFeedChecking: Story = {
  ...desktop,
  parameters: stalled('saveCalendarFeed'),
  play: async ({ canvasElement }) => {
    const feed = await feedSection(canvasElement);
    await userEvent.type(
      feed.getByLabelText('Feed link'),
      'https://calendar.google.com/x.ics',
    );
    await userEvent.click(feed.getByRole('button', { name: 'Save link' }));
    await expect(
      await feed.findByRole('button', { name: 'Checking…' }),
    ).toBeDisabled();
  },
};

/** A link that can't be read is refused under the field, which keeps it. */
export const CalendarFeedRefused: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const feed = await feedSection(canvasElement);
    const field = feed.getByLabelText('Feed link');
    await userEvent.type(field, 'https://intranet.local/cal.ics');
    await userEvent.click(feed.getByRole('button', { name: 'Save link' }));
    await expect(
      await feed.findByText(
        'Couldn’t read that link: it points at a private address. Nothing was saved.',
      ),
    ).toBeVisible();
    await expect(field).toHaveValue('https://intranet.local/cal.ics');
  },
};

/** Saved: its host and date, to replace or remove. */
export const CalendarFeedSaved: Story = {
  ...desktop,
  parameters: account((db) => {
    db.calendarFeed = {
      host: 'calendar.google.com',
      savedAt: db.now.toISOString(),
      events: [],
      failure: null,
    };
  }),
  play: async ({ canvasElement }) => {
    const feed = await feedSection(canvasElement);
    await expect(await feed.findByText('calendar.google.com')).toBeVisible();
    await expect(feed.getByText(/^Saved /)).toBeVisible();
    await userEvent.click(feed.getByRole('button', { name: 'Remove' }));
    await expect(await feed.findByLabelText('Feed link')).toBeVisible();
  },
};

/** A feed that can't be loaded says so in its section; the rest of the
    page works. */
export const CalendarFeedFailed: Story = {
  ...desktop,
  parameters: failing('calendarFeed'),
  play: async ({ canvasElement }) => {
    const feed = await feedSection(canvasElement);
    await expect(
      await feed.findByText('Couldn’t load your calendar feed. Try again.'),
    ).toBeVisible();
    await expect(feed.queryByLabelText('Feed link')).toBeNull();
  },
};
