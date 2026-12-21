import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { account } from '@/mocks/db';
import { id, ids, withSubClients } from '@/mocks/fixtures';
import {
  desktop,
  expectOpen,
  expectTitlePinned,
  failing,
  light,
  menuOpen,
  phone,
  screen,
  stalled,
} from '@/mocks/screen';
import { ClientList } from './client-list';

const meta = {
  title: 'Screens/Clients',
  component: ClientList,
  ...screen('/clients'),
} satisfies Meta<typeof ClientList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each client a heading flat on the panel, with its rate and summary
    line and its Edit, its projects beneath at their resolved rates, and
    its adds at the end of its section; "No client" last, ending with its
    one add. Nothing is a card. */
export const Desktop: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const section = (
      await page.findByRole('heading', { name: 'Northwind Trading' })
    ).closest('section')!;
    const group = within(section);
    await expect(
      group.getByText('$150.00/h · ap@northwind.test'),
    ).toBeVisible();
    // This screen manages clients; what is owed belongs to reports.
    await expect(group.queryByText(/unbilled/)).toBeNull();
    await expect(group.queryByText(/\d+ projects?/)).toBeNull();
    // Each rate says where it comes from, so it's plain what moving the
    // client's rate would move.
    const rate = (project: string) =>
      page.getByRole('button', { name: new RegExp(`^Edit ${project}`) });
    await expect(rate('Rush: peak season fixes')).toHaveTextContent(
      '$195.00/hown rate',
    );
    await expect(rate('Warehouse dashboard')).toHaveTextContent(
      '$150.00/hfrom client',
    );
    const meridian = within(
      page.getByRole('heading', { name: 'Meridian Labs' }).closest('section')!,
    );
    await expect(meridian.getByText('$125.00/h · default')).toBeVisible();
    await expect(
      meridian.getByRole('button', { name: /^Edit Data pipeline audit/ }),
    ).toHaveTextContent('$125.00/hfrom default');
    // The adds follow the rows and the expenses, in order.
    const adds = ['Project', 'Sub-client', 'Expense'].map((what) =>
      group.getByRole('button', { name: `${what} for Northwind Trading` }),
    );
    let last: HTMLElement = group.getByText('Figma license, annual');
    for (const add of adds) {
      await expect(last.compareDocumentPosition(add)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      last = add;
    }
    // The heading keeps only Edit.
    await expect(
      within(section.firstElementChild as HTMLElement).getAllByRole('button'),
    ).toHaveLength(1);
    const none = within(
      page.getByRole('heading', { name: 'No client' }).closest('section')!,
    );
    await expect(
      none
        .getByText('Admin and invoicing')
        .compareDocumentPosition(
          none.getByRole('button', { name: 'Project with no client' }),
        ),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expect(
      none.queryByRole('button', { name: /^Sub-client/ }),
    ).toBeNull();
    await expect(getComputedStyle(section).backgroundColor).toBe(
      'rgba(0, 0, 0, 0)',
    );
  },
};

/** The frame's title bar stays put while the list scrolls beneath it, and
    the heading of the client whose rows are in view pins at the top of
    the scroller. */
export const Scrolled: Story = {
  ...desktop,
  // Enough rows under Northwind that the panel scrolls at this height.
  parameters: account((db) => {
    for (let n = 1; n <= 8; n++)
      db.projects.push({
        id: id(300 + n),
        clientId: ids.northwind,
        subClientId: null,
        name: `Workstream ${n}`,
        hourlyRate: null,
        isBillableDefault: true,
        archivedAt: null,
      });
  }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const northwind = await page.findByRole('heading', {
      name: 'Northwind Trading',
    });
    const top = canvasElement
      .querySelector('[data-content-scroller]')!
      .getBoundingClientRect().top;
    // Into Northwind's rows, so its heading has something to pin over.
    await expectTitlePinned(canvasElement, 'Clients', {
      scrollTop: northwind.getBoundingClientRect().top - top + 120,
    });
    await waitFor(() => {
      // At the scroller's top, by the heading's own 12px of padding.
      expect(northwind.getBoundingClientRect().top - top).toBeCloseTo(12, -1);
    });
    // The pinned heading paints over a row's whole highlight, bleed included,
    // so no corner of a hovered row shows past its edge.
    const pinned = northwind.closest('section')!.firstElementChild!;
    const row = page
      .getByRole('button', { name: /^Edit Workstream 8/ })
      .getBoundingClientRect();
    const cover = pinned.getBoundingClientRect();
    await expect(cover.left).toBeLessThanOrEqual(row.left);
    await expect(cover.right).toBeGreaterThanOrEqual(row.right);
  },
};

export const Phone: Story = { ...phone };
export const Light: Story = { ...light };
/** A client with no projects keeps its heading: this is the only list of
    clients. */
export const ClientWithoutProjects: Story = {
  ...desktop,
  parameters: account((db) => {
    db.projects = db.projects.filter((p) => p.clientId !== ids.byrne);
  }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const group = within(
      (await page.findByRole('heading', { name: 'Byrne Studio' })).closest(
        'section',
      )!,
    );
    await expect(group.getByText('No projects yet.')).toBeVisible();
  },
};

/** Only work with no client: the "No client" group alone. */
export const OnlyClientless: Story = {
  ...desktop,
  parameters: account((db) => {
    db.clients = [];
    db.projects = db.projects.filter((p) => p.clientId === null);
  }),
};

/** No rate anywhere in the chain: the row says invoicing will refuse it. */
export const NoRate: Story = {
  ...desktop,
  parameters: account((db) => {
    db.settings.defaultHourlyRate = null;
  }),
};

const group = async (canvasElement: HTMLElement, name: string) =>
  within(
    (await within(canvasElement).findByRole('heading', { name })).closest(
      'section',
    )!,
  );

const openArchived = async (canvasElement: HTMLElement) =>
  userEvent.click(
    await within(canvasElement).findByRole('button', { name: /^Archived/ }),
  );

/** Archived clients wait below the active ones, collapsed under a count,
    so nothing looks deleted. */
export const ArchivedCollapsed: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const toggle = await page.findByRole('button', { name: 'Archived (1)' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(
      page.queryByRole('heading', { name: 'Old Engagement Co' }),
    ).toBeNull();
    await expect(page.queryByRole('tab')).toBeNull();
  },
};

/** Opened: archived clients A–Z after the active ones, muted, each with
    Restore; their projects moved with them and show no rate. */
export const ArchivedOpen: Story = {
  ...desktop,
  parameters: account((db) => {
    db.clients.find((c) => c.id === ids.byrne)!.archivedAt =
      '2026-08-31T16:00:00.000Z';
  }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const toggle = await page.findByRole('button', { name: 'Archived (2)' });
    await openArchived(canvasElement);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent)
        // The dock's Inbox and Today follow.
        .slice(0, 5),
    ).toEqual([
      'Meridian Labs',
      'Northwind Trading',
      'No client',
      'Byrne Studio',
      'Old Engagement Co',
    ]);
    const byrne = await group(canvasElement, 'Byrne Studio');
    await expect(byrne.getByText('Brand site rebuild')).toBeVisible();
    await expect(byrne.queryByText(/\/h/)).toBeNull();
    await expect(
      byrne.getByRole('button', { name: 'Restore Byrne Studio' }),
    ).toBeVisible();
    // It bills nothing new, so nothing is added to it until restored.
    await expect(
      byrne.queryByRole('button', { name: 'Project for Byrne Studio' }),
    ).toBeNull();
  },
};

/** Nothing archived: no Archived section at all. */
export const NothingArchived: Story = {
  ...desktop,
  parameters: account((db) => {
    db.clients = db.clients.filter((c) => !c.archivedAt);
    db.projects = db.projects.filter((p) => !p.archivedAt);
  }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await page.findByRole('heading', { name: 'Northwind Trading' });
    await expect(page.queryByRole('button', { name: /^Archived/ })).toBeNull();
  },
};

/** An archived project under an active client folds under the active ones,
    the way archived clients fold under the active clients: a count, closed,
    so a long history never pushes the next client down. Opened, the row is
    muted with Restore where its rate was. */
export const ArchivedProjectFolded: Story = {
  ...desktop,
  parameters: account((db) => {
    db.projects.find((p) => p.id === ids.warehouse)!.archivedAt =
      '2026-06-30T16:00:00.000Z';
  }),
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    const fold = northwind.getByRole('button', { name: 'Archived (1)' });
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(
      northwind.queryByRole('button', { name: /^Edit Warehouse dashboard/ }),
    ).toBeNull();
    await userEvent.click(fold);
    const row = northwind.getByRole('button', {
      name: /^Edit Warehouse dashboard/,
    });
    await expect(row).toBeVisible();
    await expect(
      northwind.getByRole('button', { name: 'Restore Warehouse dashboard' }),
    ).toBeVisible();
    // It bills nothing new, so its row shows no rate.
    await expect(row).not.toHaveTextContent('/h');
  },
};

export const Empty: Story = {
  ...desktop,
  parameters: account('empty'),
};

/** A failed query says so, rather than loading forever. */
export const Failed: Story = {
  ...desktop,
  parameters: failing('clients', 'projects'),
  play: async ({ canvasElement }) => {
    // The screen only: the shell's own panels load beside it.
    const main = within(within(canvasElement).getByRole('main'));
    await waitFor(() => {
      expect(main.getByText(/couldn.t load/i)).toBeVisible();
      expect(main.queryByRole('status')).toBeNull();
    });
  },
};

/** A project is added from the end of its client's section, with that
    client chosen. */
export const NewProjectForClient: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', {
        name: 'Project for Northwind Trading',
      }),
    );
    await expectOpen(canvasElement, 'dialog');
    // The client fills in once the client list has answered.
    await waitFor(() =>
      expect(
        within(page.getByRole('dialog')).getByRole('button', {
          name: 'Client',
        }),
      ).toHaveTextContent('Northwind Trading'),
    );
    // Nothing to archive yet.
    await expect(page.queryByRole('button', { name: 'Archive' })).toBeNull();
  },
};

/** A new account's first project can still get a client: the menu offers
    to add one, after the no-client choice. */
export const NewProjectNoClients: Story = {
  ...desktop,
  parameters: {
    ...account((db) => {
      db.clients = [];
      db.projects = db.projects.filter((p) => p.clientId === null);
    }),
    ...menuOpen,
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: 'Project with no client' }),
    );
    await userEvent.click(await page.findByRole('button', { name: 'Client' }));
    await expectOpen(canvasElement, 'menu');
    await expect(
      page.getByRole('menuitem', { name: 'Add a client…' }),
    ).toBeVisible();
    await expect(page.getAllByRole('menuitemradio')[0]).toHaveTextContent(
      'No client — internal work',
    );
  },
};

/** A project's client can be created on the way, in a dialog of its own. */
export const NewProjectNewClient: Story = {
  ...desktop,
  parameters: menuOpen,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: 'Project with no client' }),
    );
    await userEvent.click(await page.findByRole('button', { name: 'Client' }));
    await userEvent.click(
      await page.findByRole('menuitem', { name: /Add a client/ }),
    );
    await expectOpen(canvasElement, 'dialog', 'New client');
  },
};

/** Edit opens the project's dialog, which also archives it. */
export const EditProject: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: /^Edit Warehouse dashboard/ }),
    );
    await expectOpen(canvasElement, 'dialog');
  },
};

/** Add client opens a dialog, never a page; pressing it with no name says
    so and puts the cursor there, and saving lists the new client here,
    with nothing to archive yet. */
export const AddClient: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: 'Add client' }),
    );
    await expectOpen(canvasElement, 'dialog', 'New client');
    await expect(page.queryByRole('button', { name: 'Archive' })).toBeNull();
    const dialog = within(page.getByRole('dialog'));
    const add = dialog.getByRole('button', { name: 'Add client' });
    await userEvent.click(add);
    await expect(dialog.getByText('Name the client.')).toBeVisible();
    await expect(dialog.getByLabelText(/Name/)).toHaveFocus();
    await userEvent.type(dialog.getByLabelText(/Name/), 'Acme Robotics');
    await userEvent.click(add);
    await expect(
      await page.findByRole('heading', { name: 'Acme Robotics' }),
    ).toBeVisible();
    await expect(page.queryByRole('dialog')).toBeNull();
  },
};

/** A client edits in a dialog too, never a page, with Archive client. */
export const EditClient: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: 'Edit Northwind Trading' }),
    );
    await expectOpen(canvasElement, 'dialog', 'Edit client');
  },
};

const editNorthwind = async (page: ReturnType<typeof within>) => {
  await userEvent.click(
    await page.findByRole('button', { name: 'Edit Northwind Trading' }),
  );
  return within(await page.findByRole('dialog', { name: 'Edit client' }));
};

const pickSchedule = async (
  page: ReturnType<typeof within>,
  dialog: ReturnType<typeof within>,
  name: RegExp,
) => {
  await userEvent.click(
    dialog.getByRole('combobox', { name: /Billing schedule/ }),
  );
  await userEvent.click(await page.findByRole('option', { name }));
};

const saveDialog = async (
  page: ReturnType<typeof within>,
  dialog: ReturnType<typeof within>,
) => {
  await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(page.queryByRole('dialog')).toBeNull());
};

/** A client has no billing schedule until one is set; once saved, its
    dialog and its row both say it. */
export const ClientSchedule: Story = {
  ...desktop,
  parameters: menuOpen,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    let dialog = await editNorthwind(page);
    const select = () =>
      dialog.getByRole('combobox', { name: /Billing schedule/ });
    await expect(select()).toHaveTextContent('None');
    await expect(dialog.queryByLabelText('First period starts')).toBeNull();
    await pickSchedule(page, dialog, /^Semi-monthly/);
    await saveDialog(page, dialog);
    await expect(await page.findByText(/Billed semi-monthly/)).toBeVisible();
    dialog = await editNorthwind(page);
    await expect(select()).toHaveTextContent('Semi-monthly');
  },
};

/** Weekly asks which date a period starts on, filled in so a save never
    lacks one, and keeps it. */
export const ClientScheduleWeekly: Story = {
  ...desktop,
  parameters: menuOpen,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    let dialog = await editNorthwind(page);
    await pickSchedule(page, dialog, /^Weekly/);
    const anchor = dialog.getByLabelText('First period starts');
    await expect(anchor).not.toHaveValue('');
    await userEvent.clear(anchor);
    await userEvent.type(anchor, '2026-10-05');
    await saveDialog(page, dialog);
    await expect(await page.findByText(/Billed weekly/)).toBeVisible();
    dialog = await editNorthwind(page);
    await expect(dialog.getByLabelText('First period starts')).toHaveValue(
      '2026-10-05',
    );
  },
};

/** Saving with fields the server would refuse marks each at its field, with
    the cursor in the first, and saves nothing. */
export const ClientFieldsMissing: Story = {
  ...desktop,
  parameters: menuOpen,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const dialog = await editNorthwind(page);
    const email = dialog.getByLabelText('Email');
    await userEvent.clear(email);
    await userEvent.type(email, 'ap@northwind');
    await userEvent.type(dialog.getByLabelText('Tax rate %'), '150');
    await pickSchedule(page, dialog, /^Weekly/);
    await userEvent.clear(dialog.getByLabelText('First period starts'));
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    for (const message of [
      'Enter an email like billing@acme.com.',
      'Enter a percent from 0 to 100, to two places, or leave it blank.',
      'Pick the day the first period starts.',
    ])
      await expect(dialog.getByText(message)).toBeVisible();
    await expect(email).toHaveFocus();
    await expect(page.getByRole('dialog')).toBeVisible();
  },
};

/** A client's own payment terms, kept once saved; empty uses the user's,
    and saving anything but whole days says so at the field. */
export const ClientPaymentTerms: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    let dialog = await editNorthwind(page);
    const field = () => dialog.getByLabelText('Payment terms');
    await expect(field()).toHaveValue('');
    await userEvent.type(field(), '1.5');
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await expect(dialog.getByText('Whole days, 0 to 365.')).toBeVisible();
    await expect(field()).toHaveFocus();
    await userEvent.clear(field());
    await userEvent.type(field(), '15');
    await saveDialog(page, dialog);
    /* The row doesn't show terms, so nothing on the page says the refetch
       has landed; a dialog opened before it holds the old client. */
    await waitFor(async () => {
      if (page.queryByRole('dialog')) await userEvent.keyboard('{Escape}');
      dialog = await editNorthwind(page);
      await expect(field()).toHaveValue('15');
    });
  },
};

/** An archived client bills nothing new, so its row names no schedule,
    as it names no rate. */
export const ArchivedClientSchedule: Story = {
  ...desktop,
  parameters: account((db) => {
    for (const c of db.clients)
      if (c.id === ids.oldEngagement) c.billingSchedule = { period: 'monthly' };
  }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await openArchived(canvasElement);
    await page.findByRole('button', { name: 'Edit Old Engagement Co' });
    await expect(page.queryByText(/Billed monthly/)).toBeNull();
  },
};

/** An archived client's dialog offers Restore where Archive was. */
export const EditArchivedClient: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await openArchived(canvasElement);
    await userEvent.click(
      await page.findByRole('button', { name: 'Edit Old Engagement Co' }),
    );
    await expectOpen(canvasElement, 'dialog', 'Edit client');
    await expect(page.queryByRole('button', { name: 'Archive' })).toBeNull();
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
  },
};

/** An archived project's dialog does the same. */
export const EditArchivedProject: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await openArchived(canvasElement);
    await userEvent.click(
      await page.findByRole('button', { name: /^Edit Legacy retainer/ }),
    );
    await expectOpen(canvasElement, 'dialog');
    await expect(page.queryByRole('button', { name: 'Archive' })).toBeNull();
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
  },
};

/** Restore in an archived client's heading puts it back among the active on
    the press: the badge and the Archived section go, and its project keeps
    its own archive, now folded under the client. */
export const RestoreClient: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await openArchived(canvasElement);
    await userEvent.click(
      page.getByRole('button', { name: 'Restore Old Engagement Co' }),
    );
    await waitFor(() =>
      expect(
        page.queryByRole('button', { name: 'Restore Old Engagement Co' }),
      ).toBeNull(),
    );
    const old = await group(canvasElement, 'Old Engagement Co');
    await expect(old.queryByText('Archived')).toBeNull();
    await expect(
      old.getByRole('button', { name: 'Archived (1)' }),
    ).toBeVisible();
  },
};

/** The dialog's Restore does the same. */
export const RestoreClientFromDialog: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await openArchived(canvasElement);
    await userEvent.click(
      await page.findByRole('button', { name: 'Edit Old Engagement Co' }),
    );
    await userEvent.click(await page.findByRole('button', { name: 'Restore' }));
    const old = await group(canvasElement, 'Old Engagement Co');
    await waitFor(() => expect(old.queryByText('Archived')).toBeNull());
    await expect(
      old.getByRole('button', { name: 'Archived (1)' }),
    ).toBeVisible();
  },
};

/** The same for a project from its row: its Archived badge goes on the
    press. */
export const RestoreProject: Story = {
  ...ArchivedProjectFolded,
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    await userEvent.click(
      northwind.getByRole('button', { name: 'Archived (1)' }),
    );
    await userEvent.click(
      await northwind.findByRole('button', {
        name: 'Restore Warehouse dashboard',
      }),
    );
    await waitFor(() => expect(northwind.queryByText('Archived')).toBeNull());
  },
};

/** And from its dialog. */
export const RestoreProjectFromDialog: Story = {
  ...desktop,
  parameters: account((db) => {
    db.projects.find((p) => p.id === ids.warehouse)!.archivedAt =
      '2026-06-30T16:00:00.000Z';
  }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const northwind = await group(canvasElement, 'Northwind Trading');
    await userEvent.click(
      northwind.getByRole('button', { name: 'Archived (1)' }),
    );
    await expect(await northwind.findByText('Archived')).toBeVisible();
    await userEvent.click(
      page.getByRole('button', { name: /^Edit Warehouse dashboard/ }),
    );
    await userEvent.click(await page.findByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(northwind.queryByText('Archived')).toBeNull());
  },
};

/** A refused restore puts the badge back, and the notice says why. */
export const RestoreRefused: Story = {
  ...desktop,
  parameters: failing('updateClient'),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await openArchived(canvasElement);
    await userEvent.click(
      await page.findByRole('button', { name: 'Edit Old Engagement Co' }),
    );
    await userEvent.click(await page.findByRole('button', { name: 'Restore' }));
    await expect(
      await page.findByRole('button', { name: 'Dismiss' }),
    ).toBeVisible();
    const old = await group(canvasElement, 'Old Engagement Co');
    await expect(old.getAllByText('Archived')).toHaveLength(2);
  },
};

// ── expenses ───────────────────────────────────────────────────────

/** Recorded from the end of the client's section (US2 scenario 1): it waits
    in its group. */
export const AddExpense: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', {
        name: 'Expense for Northwind Trading',
      }),
    );
    await expectOpen(canvasElement, 'dialog', 'Add expense');
    await userEvent.type(
      page.getByLabelText(/Description/),
      'Flight to Denver',
    );
    await userEvent.type(page.getByLabelText(/Amount/), '412');
    await userEvent.click(page.getByRole('button', { name: 'Add expense' }));
    await expect(await page.findByText('Flight to Denver')).toBeVisible();
    await expect(page.getByText('$412.00')).toBeVisible();
  },
};

/** A waiting expense opens its dialog from the row (US2 scenario 2). */
export const EditExpense: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: /^Edit Figma license, annual/ }),
    );
    await expectOpen(canvasElement, 'dialog', 'Edit expense');
    const amount = page.getByLabelText(/Amount/);
    await userEvent.clear(amount);
    await userEvent.type(amount, '150');
    await userEvent.click(page.getByRole('button', { name: 'Save' }));
    await expect(await page.findByText('$150.00')).toBeVisible();
  },
};

/** Delete lives in the dialog, not on the row (US2 scenario 2), and asks
    once: the first press only asks. */
export const DeleteExpense: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: /^Edit Figma license, annual/ }),
    );
    await userEvent.click(
      await page.findByRole('button', { name: 'Delete expense' }),
    );
    expect(page.getAllByText('Figma license, annual').length).toBeGreaterThan(
      0,
    );
    await userEvent.click(
      page.getByRole('button', { name: 'Delete for good' }),
    );
    await waitFor(() =>
      expect(page.queryByText('Figma license, annual')).toBeNull(),
    );
  },
};

/** The delete is waiting on the server: the dialog stays open, the confirm
    says so, and the expense is still listed. */
export const DeletingExpense: Story = {
  ...desktop,
  parameters: stalled('deleteExpense'),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: /^Edit Figma license, annual/ }),
    );
    await userEvent.click(
      await page.findByRole('button', { name: 'Delete expense' }),
    );
    await userEvent.click(
      page.getByRole('button', { name: 'Delete for good' }),
    );
    await expect(
      await page.findByRole('button', { name: 'Deleting…' }),
    ).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Keep it' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    await expect(page.getByRole('dialog')).toHaveAttribute(
      'data-state',
      'open',
    );
    // Behind the modal, so out of the accessibility tree but still listed.
    await expect(
      page.getByRole('button', {
        name: /^Edit Figma license, annual/,
        hidden: true,
      }),
    ).toBeInTheDocument();
  },
};

/** A refused delete says why in the dialog, and is gone when another
    expense opens. */
export const DeleteExpenseRefused: Story = {
  ...desktop,
  parameters: failing('deleteExpense'),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', { name: /^Edit Figma license, annual/ }),
    );
    await userEvent.click(
      await page.findByRole('button', { name: 'Delete expense' }),
    );
    await userEvent.click(
      page.getByRole('button', { name: 'Delete for good' }),
    );
    await expect(await page.findByRole('alert')).not.toBeEmptyDOMElement();
    // The alert lands a render before the press stops pending.
    const cancel = page.getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toBeEnabled());
    await userEvent.click(cancel);
    await userEvent.click(
      await page.findByRole('button', {
        name: /^Edit Claude Max subscription/,
      }),
    );
    await expectOpen(canvasElement, 'dialog', 'Edit expense');
    await expect(page.queryByRole('alert')).toBeNull();
  },
};

/** No expenses: no Expenses label, only the adds. */
export const NoExpenses: Story = {
  ...desktop,
  parameters: account((db) => {
    db.expenses = [];
  }),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await page.findByRole('button', { name: 'Expense for Northwind Trading' });
    await expect(page.queryByText('Expenses')).toBeNull();
  },
};

/** Recurring comes first, labeled and undated; its dialog has no date
    (US4). */
export const RecurringExpense: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole('button', {
        name: /^Edit Claude Max subscription/,
      }),
    );
    await expectOpen(canvasElement, 'dialog', 'Edit expense');
    await expect(
      page.getByRole('checkbox', { name: /Recurring/ }),
    ).toBeChecked();
    await expect(page.queryByLabelText(/Date paid/)).toBeNull();
  },
};

/** Byrne's draft, sent or paid, with the stock photography it billed. */
const billPhotos = (status: 'sent' | 'paid') =>
  account((db) => {
    const invoice = db.invoices.find((i) => i.sequenceNo === 15)!;
    invoice.status = status;
    invoice.sentAt = '2026-09-10T15:00:00.000Z';
    if (status === 'paid') invoice.paidAt = '2026-09-16T15:00:00.000Z';
    Object.assign(db.expenses.find((e) => e.id === ids.stockPhotos)!, {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      invoiceStatus: status,
    });
  });

/** On an unpaid invoice (US3 scenario 1): muted, labeled with the invoice,
    and it opens the invoice rather than a dialog, since it is locked. */
export const BilledExpense: Story = {
  ...desktop,
  parameters: billPhotos('sent'),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const row = await page.findByRole('link', { name: /Stock photography/ });
    await expect(row).toHaveAccessibleName(/STINT-0015/);
    await expect(row.getAttribute('href')).toMatch(/^\/invoices\//);
  },
};

/** Once its invoice is paid, a billed expense leaves its client's group. */
export const PaidExpenseGone: Story = {
  ...desktop,
  parameters: billPhotos('paid'),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await page.findByText('Figma license, annual');
    await expect(page.queryByText('Stock photography')).toBeNull();
  },
};

/** On its way: one quiet word where it will be, and none of it until all of
 *  it has arrived. */
export const Loading: Story = {
  ...desktop,
  parameters: stalled('clients'),
  play: async ({ canvasElement }) => {
    const region = within(canvasElement.querySelector('main') as HTMLElement);
    await expect(await region.findByRole('status')).toHaveTextContent(
      'Loading',
    );
  },
};

// ── sub-clients ────────────────────────────────────────────────────

const row = (section: ReturnType<typeof within>, name: string) =>
  section.getByRole('button', { name: new RegExp(`^Edit ${name}`) });

const follows = (a: HTMLElement, b: HTMLElement) =>
  expect(a.compareDocumentPosition(b)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

/** A band's pip, the first thing in it. */
const pipOf = (band: HTMLElement) =>
  band.querySelector('[aria-hidden]') as HTMLElement;

/** Northwind's sub-clients: its own project first, then a band per
    sub-client with its pip, name and rate, active ones in name order and
    the archived one last, each over its projects and their add; then the
    client's expenses, then its adds. All one section. */
export const SubClients: Story = {
  ...desktop,
  parameters: account(withSubClients),
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    const bands = [
      'Alder Supply',
      'Cascade Outfitters',
      'Pinecrest Foods',
      'Juniper Home',
    ].map((name) => row(northwind, name));
    let last = row(northwind, 'Account planning');
    for (const band of bands) {
      await follows(last, band);
      last = band;
    }
    const [alder, cascade, pinecrest] = bands as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    await expect(pipOf(cascade)).toHaveStyle({
      backgroundColor: 'rgb(66, 181, 154)',
    });
    await expect(alder).toHaveTextContent('$150.00/h · from client');
    // Its projects hang beneath it, ending with their add.
    await follows(cascade, row(northwind, 'Returns portal'));
    await follows(cascade, row(northwind, 'Warehouse dashboard'));
    const add = northwind.getByRole('button', {
      name: 'Project for Cascade Outfitters',
    });
    await follows(row(northwind, 'Warehouse dashboard'), add);
    await follows(add, pinecrest);
    // The client's expenses follow its sub-clients, and its adds end it.
    const expenses = northwind.getByText('Expenses');
    await follows(last, expenses);
    await follows(
      expenses,
      northwind.getByRole('button', {
        name: 'Sub-client for Northwind Trading',
      }),
    );
    await expect(cascade.closest('section')).toBe(alder.closest('section'));
  },
};

/** A client with one sub-client keeps its own projects as plain rows
    above the band. */
export const OneSubClient: Story = {
  ...desktop,
  parameters: account((db) => {
    withSubClients(db);
    const northwind = db.clients.find((c) => c.id === ids.northwind)!;
    northwind.subClients = northwind.subClients.filter(
      (s) => s.id === ids.cascade,
    );
    db.projects.find((p) => p.id === ids.rush)!.subClientId = null;
    db.projects = db.projects.filter(
      (p) => p.subClientId !== ids.alder && p.subClientId !== ids.pinecrest,
    );
  }),
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    const band = row(northwind, 'Cascade Outfitters');
    await follows(row(northwind, 'Rush: peak season fixes'), band);
    await follows(band, row(northwind, 'Warehouse dashboard'));
  },
};

/** A sub-client with no projects says so under its band, with the add. */
export const SubClientNoProjects: Story = {
  ...desktop,
  parameters: account((db) => {
    withSubClients(db);
    db.projects = db.projects.filter((p) => p.subClientId !== ids.alder);
  }),
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    const empty = northwind.getByText('No projects yet.');
    await follows(row(northwind, 'Alder Supply'), empty);
    await follows(
      empty,
      northwind.getByRole('button', { name: 'Project for Alder Supply' }),
    );
  },
};

const archivedWithProject = account((db) => {
  withSubClients(db);
  db.projects.find((p) => p.id === ids.labels)!.subClientId = ids.juniper;
});

/** An archived sub-client is its band alone, with an Archived badge and
    Restore: its projects and their add wait until it is back. */
export const ArchivedSubClient: Story = {
  ...desktop,
  parameters: archivedWithProject,
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    const band = row(northwind, 'Juniper Home');
    await expect(band).toHaveTextContent('Archived');
    await expect(band).not.toHaveTextContent('/h');
    await expect(
      northwind.getByRole('button', { name: 'Restore Juniper Home' }),
    ).toBeVisible();
    await expect(northwind.queryByText('Label printing')).toBeNull();
    await expect(
      northwind.queryByRole('button', { name: 'Project for Juniper Home' }),
    ).toBeNull();
  },
};

/** Restore on the band brings it back on the press, before the server
    answers: the badge goes, and its projects and their add return. */
export const RestoreSubClient: Story = {
  ...desktop,
  parameters: { ...archivedWithProject, ...stalled('updateSubClient') },
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    await userEvent.click(
      northwind.getByRole('button', { name: 'Restore Juniper Home' }),
    );
    const band = row(northwind, 'Juniper Home');
    await waitFor(() => expect(band).not.toHaveTextContent('Archived'));
    await expect(row(northwind, 'Label printing')).toBeVisible();
    await expect(
      northwind.getByRole('button', { name: 'Project for Juniper Home' }),
    ).toBeVisible();
  },
};

const newSubClient = async (canvasElement: HTMLElement) => {
  const page = within(canvasElement.ownerDocument.body);
  await userEvent.click(
    await page.findByRole('button', {
      name: 'Sub-client for Northwind Trading',
    }),
  );
  return within(await page.findByRole('dialog', { name: 'New sub-client' }));
};

/** A sub-client is added from the end of its client's section (US1
    scenario 1). The dialog names who pays, opens on the first color the
    client doesn't use with the client's own faded, and saving lists the
    sub-client under that client. */
export const NewSubClient: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const dialog = await newSubClient(canvasElement);
    await expect(
      dialog.getByText(
        'Northwind Trading pays. A sub-client is who the work is for.',
      ),
    ).toBeVisible();
    await expect(
      dialog.getByText("Blank bills at Northwind Trading's $150.00."),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: '#DA8188' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      dialog.getByRole('button', { name: '#6EA1E2, in use' }),
    ).toBeVisible();
    // Nothing to archive yet.
    await expect(dialog.queryByRole('button', { name: 'Archive' })).toBeNull();
    const add = dialog.getByRole('button', { name: 'Add sub-client' });
    await userEvent.click(add);
    await expect(dialog.getByText('Name the sub-client.')).toBeVisible();
    await userEvent.type(dialog.getByLabelText(/Name/), 'Cascade Outfitters');
    await userEvent.click(add);
    const northwind = await group(canvasElement, 'Northwind Trading');
    const band = await northwind.findByRole('button', {
      name: /^Edit Cascade Outfitters/,
    });
    await expect(pipOf(band)).toHaveStyle({
      backgroundColor: 'rgb(218, 129, 136)',
    });
    await expect(
      within(canvasElement.ownerDocument.body).queryByRole('dialog'),
    ).toBeNull();
  },
};

/** With siblings, the form opens on the first color neither the client nor
    any of them uses, archived ones included, and fades each one in use. */
export const NewSubClientColorsUsed: Story = {
  ...desktop,
  parameters: account((db) => {
    withSubClients(db);
    for (const c of db.clients)
      for (const s of c.subClients) if (s.id === ids.alder) s.color = '#DA8188';
  }),
  play: async ({ canvasElement }) => {
    const dialog = await newSubClient(canvasElement);
    await expect(
      dialog.getByRole('button', { name: '#B49D46' }),
    ).toHaveAttribute('aria-pressed', 'true');
    for (const used of ['#DA8188', '#D38B59', '#42B59A', '#6EA1E2', '#C984BA'])
      await expect(
        dialog.getByRole('button', { name: `${used}, in use` }),
      ).toHaveAttribute('aria-pressed', 'false');
  },
};

/** The band is its Edit: the dialog renames it, and its footer archives it
    on the press. */
export const EditSubClient: Story = {
  ...desktop,
  parameters: account(withSubClients),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const northwind = await group(canvasElement, 'Northwind Trading');
    const edit = async (name: string) => {
      await userEvent.click(row(northwind, name));
      return within(
        await page.findByRole('dialog', { name: 'Edit sub-client' }),
      );
    };
    let dialog = await edit('Alder Supply');
    const name = dialog.getByLabelText(/Name/);
    await expect(name).toHaveValue('Alder Supply');
    // Its own color isn't one in use.
    await expect(
      dialog.getByRole('button', { name: '#35AFC9' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await userEvent.clear(name);
    await userEvent.type(name, 'Alder Supply Co');
    await saveDialog(page, dialog);
    await expect(
      await northwind.findByRole('button', { name: /^Edit Alder Supply Co/ }),
    ).toBeVisible();
    dialog = await edit('Alder Supply Co');
    await userEvent.click(dialog.getByRole('button', { name: 'Archive' }));
    await expect(
      await northwind.findByRole('button', { name: 'Restore Alder Supply Co' }),
    ).toBeVisible();
    await expect(northwind.queryByText('Label printing')).toBeNull();
  },
};

/** A project moves by its Client field (US1 scenario 6), which lists each
    client's active sub-clients beneath it. Picked, the field reads the
    sub-client then the client, the rate's hint names the sub-client, and
    the saved row sits under that band at its rate. */
export const MoveProjectUnderSubClient: Story = {
  ...desktop,
  parameters: { ...account(withSubClients), ...menuOpen },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const northwind = await group(canvasElement, 'Northwind Trading');
    await userEvent.click(row(northwind, 'Account planning'));
    const dialog = within(await page.findByRole('dialog'));
    const field = dialog.getByRole('button', { name: 'Client' });
    await waitFor(() => expect(field).toHaveTextContent('Northwind Trading'));
    await expect(
      dialog.getByText("Defaults to the client's rate."),
    ).toBeVisible();
    await userEvent.click(field);
    const choices = (await page.findAllByRole('menuitemradio')).map(
      (item) => item.textContent,
    );
    await expect(choices).toEqual([
      'No client — internal work',
      'Byrne Studio',
      'Meridian Labs',
      'Northwind Trading',
      'Alder Supply',
      'Cascade Outfitters',
      'Pinecrest Foods',
    ]);
    await userEvent.click(
      page.getByRole('menuitemradio', { name: 'Pinecrest Foods' }),
    );
    await waitFor(() => expect(page.queryByRole('menu')).toBeNull());
    await expect(field).toHaveTextContent(
      'Pinecrest Foods · Northwind Trading',
    );
    await expect(
      dialog.getByText("Defaults to the sub-client's rate."),
    ).toBeVisible();
    await saveDialog(page, dialog);
    const moved = row(northwind, 'Account planning');
    await follows(row(northwind, 'Pinecrest Foods'), moved);
    await expect(moved).toHaveTextContent('$165.00/h');
    await expect(moved).toHaveTextContent('from sub-client');
  },
};

/** A sub-client with no color shows its client's (US1 scenario 5). */
export const SubClientNoColor: Story = {
  ...desktop,
  parameters: account((db) => {
    withSubClients(db);
    for (const c of db.clients)
      for (const s of c.subClients) if (s.id === ids.cascade) s.color = null;
  }),
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    await expect(pipOf(row(northwind, 'Cascade Outfitters'))).toHaveStyle({
      backgroundColor: 'rgb(110, 161, 226)',
    });
  },
};

/** A sub-client's own rate shows on its band, and its projects bill at it
    unless they set their own (US3 scenarios 1 to 3); one with no rate says
    whose it bills at. */
export const SubClientRate: Story = {
  ...desktop,
  parameters: account(withSubClients),
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    const pinecrest = row(northwind, 'Pinecrest Foods');
    await expect(pinecrest).toHaveTextContent('$165.00/h');
    await expect(pinecrest).not.toHaveTextContent('from client');
    const inherits = row(northwind, 'Order tracking');
    await expect(inherits).toHaveTextContent('$165.00/h');
    await expect(inherits).toHaveTextContent('from sub-client');
    const own = row(northwind, 'Rush: peak season fixes');
    await expect(own).toHaveTextContent('$195.00/h');
    await expect(own).toHaveTextContent('own rate');
    await expect(row(northwind, 'Cascade Outfitters')).toHaveTextContent(
      '$150.00/h · from client',
    );
    await expect(row(northwind, 'Returns portal')).toHaveTextContent(
      'from client',
    );
  },
};

/** A rate of 0 is a rate (US3 scenario 4): the band and its projects show
    it, and nothing falls back to the client's. */
export const SubClientRateZero: Story = {
  ...desktop,
  parameters: account((db) => {
    withSubClients(db);
    for (const c of db.clients)
      for (const s of c.subClients)
        if (s.id === ids.pinecrest) s.hourlyRate = 0;
  }),
  play: async ({ canvasElement }) => {
    const northwind = await group(canvasElement, 'Northwind Trading');
    await expect(row(northwind, 'Pinecrest Foods')).toHaveTextContent(
      '$0.00/h',
    );
    const project = row(northwind, 'Order tracking');
    await expect(project).toHaveTextContent('$0.00/h');
    await expect(project).toHaveTextContent('from sub-client');
  },
};
