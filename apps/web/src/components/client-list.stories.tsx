import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { http } from 'msw';
import { BilledElsewhere } from '@stint/schema';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { account } from '@/mocks/db';
import { id, ids } from '@/mocks/fixtures';
import { handlers } from '@/mocks/handlers';
import { fail, ok } from '@/mocks/respond';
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
  stalledWhen,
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
    line and its actions, its projects beneath at their resolved rates;
    "No client" last. Nothing is a card. */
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
    const add = group.getByRole('button', {
      name: 'Project for Northwind Trading',
    });
    await expect(
      add.compareDocumentPosition(group.getByText('Warehouse dashboard')),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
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

/** A project is added from its client's heading, with that client chosen. */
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

/** Work billed before Stint: a date marks the client's unbilled entries
    through it, confirmed with their count and hours. The field then reads
    the last day marked, and pressing again finds nothing to change. */
export const BilledElsewhereThrough: Story = {
  ...desktop,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const dialog = await editNorthwind(page);
    const field = () => dialog.getByLabelText('Billed elsewhere through');
    await expect(field()).toHaveValue('');
    await userEvent.type(field(), '2026-09-10');
    await userEvent.click(
      dialog.getByRole('button', { name: 'Mark entries billed' }),
    );
    let confirm = within(
      await page.findByRole('dialog', {
        name: 'Billed elsewhere through Sep 10, 2026?',
      }),
    );
    await expect(
      confirm.getByText(
        /^\d+ entr(y|ies) \(.+\) on or before Sep 10, 2026 leave unbilled/,
      ),
    ).toBeVisible();
    await userEvent.click(
      confirm.getByRole('button', { name: 'Update entries' }),
    );
    await waitFor(() =>
      expect(
        page.queryByRole('dialog', { name: /^Billed elsewhere/ }),
      ).toBeNull(),
    );
    await waitFor(() => expect(field()).not.toHaveValue(''));
    await userEvent.click(
      dialog.getByRole('button', { name: 'Mark entries billed' }),
    );
    confirm = within(
      await page.findByRole('dialog', { name: /^Billed elsewhere through/ }),
    );
    await expect(
      confirm.getByText('No unbilled entries change.'),
    ).toBeVisible();
    await expect(
      confirm.getByRole('button', { name: 'Update entries' }),
    ).toBeDisabled();
  },
};

/** A mistaken mark is undone by clearing the date: every marked entry
    goes back to unbilled. The write's own answer clears the field: the
    reads without a date are the field's, the count's, then the refetch
    after the write, which never answers, so a stale date can't flash back. */
let currentReads = 0;
export const BilledElsewhereCleared: Story = {
  ...desktop,
  beforeEach: () => {
    currentReads = 0;
  },
  parameters: {
    ...stalledWhen(
      'billedElsewhere',
      ({ request }) =>
        !new URL(request.url).searchParams.has('through') && ++currentReads > 2,
    ),
    ...account((db) => {
      const northwind = new Set(
        db.projects
          .filter((p) => p.clientId === ids.northwind)
          .map((p) => p.id),
      );
      for (const e of db.entries)
        if (
          e.projectId &&
          northwind.has(e.projectId) &&
          !e.invoiceId &&
          e.endedAt &&
          e.startedAt < '2026-09-10'
        )
          e.invoicedElsewhere = true;
    }),
  },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const dialog = await editNorthwind(page);
    const field = dialog.getByLabelText('Billed elsewhere through');
    await waitFor(() => expect(field).not.toHaveValue(''));
    await userEvent.clear(field);
    await userEvent.click(
      dialog.getByRole('button', { name: 'Unmark entries' }),
    );
    const confirm = within(
      await page.findByRole('dialog', {
        name: 'Unmark every entry billed elsewhere?',
      }),
    );
    await expect(
      confirm.getByText(/^\d+ entr(y|ies) \(.+\) go back to unbilled\.$/),
    ).toBeVisible();
    await userEvent.click(
      confirm.getByRole('button', { name: 'Update entries' }),
    );
    await waitFor(() =>
      expect(page.queryByRole('dialog', { name: /^Unmark/ })).toBeNull(),
    );
    await expect(field).toHaveValue('');
  },
};

/** A count that fails says so, and pressing again with the same date asks
    the server again. */
let countFailed = false;
export const BilledElsewhereCountFails: Story = {
  ...desktop,
  beforeEach: () => {
    countFailed = false;
  },
  parameters: (() => {
    const none = { entries: 0, seconds: 0 };
    return {
      msw: {
        handlers: {
          billedElsewhere: http.get(
            handlers.billedElsewhere.info.path,
            ({ request }) => {
              if (!new URL(request.url).searchParams.get('through'))
                return ok(BilledElsewhere, {
                  through: null,
                  marks: none,
                  unmarks: none,
                });
              if (!countFailed) {
                countFailed = true;
                return fail('INTERNAL');
              }
              return ok(BilledElsewhere, {
                through: null,
                marks: { entries: 2, seconds: 7200 },
                unmarks: none,
              });
            },
          ),
        },
      },
    };
  })(),
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body);
    const dialog = await editNorthwind(page);
    await userEvent.type(
      dialog.getByLabelText('Billed elsewhere through'),
      '2026-09-10',
    );
    const mark = dialog.getByRole('button', { name: 'Mark entries billed' });
    await userEvent.click(mark);
    await expect(await dialog.findByRole('alert')).toBeVisible();
    await waitFor(() => expect(mark).toBeEnabled());
    await userEvent.click(mark);
    await expect(
      await page.findByRole('dialog', {
        name: 'Billed elsewhere through Sep 10, 2026?',
      }),
    ).toBeVisible();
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

/** Recorded from the client's heading (US2 scenario 1): it waits in its group. */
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

/** No expenses: no Expenses label, only the two buttons. */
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
