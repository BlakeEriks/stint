import {
  paymentFailed,
  needsAnchor,
  planOf,
  type BillingPeriod,
  type BillingSchedule,
  type PrintedDates,
  type SubscriptionStatus,
  type SummaryText,
} from '@stint/core';
import type {
  Billing,
  GroupingMode,
  Invoice,
  InvoiceStatus,
  InvoiceTemplate,
  PaymentProfile,
  Schedules,
  Settings,
} from '@stint/schema';
import type { z } from 'zod';

/**
 * The single boundary between database rows (snake_case) and the API
 * contract (camelCase). Nothing else in the codebase should know both
 * spellings — if a field is renamed, it is renamed here.
 *
 * Each converter takes a row interface, and `columns()` ties that interface to
 * the select list that fills it — without which a converter reading a column
 * nobody selected type-checks clean and returns `undefined` at runtime.
 */

type Trim<S extends string> = S extends ` ${infer R}`
  ? Trim<R>
  : S extends `${infer R} `
    ? Trim<R>
    : S;
type Names<S extends string> = S extends `${infer H},${infer T}`
  ? Trim<H> | Names<T>
  : Trim<S>;

/**
 * A select list, checked both ways against its row interface: a column the
 * row does not declare and a field the list does not select each fail to
 * compile. Returns the literal unchanged, because supabase-js parses it to
 * infer the row type — a `join()` over an array degrades every consumer to
 * an error type.
 */
const columns =
  <Row>() =>
  <S extends string>(
    list: S &
      ([Exclude<keyof Row, Names<S>>] extends [never]
        ? [Exclude<Names<S>, keyof Row>] extends [never]
          ? unknown
          : never
        : never),
  ): S =>
    list;

/** numeric columns arrive as strings from PostgREST to preserve precision. */
type Numeric = string | number | null;

/* A `check (x in (...))` constraint on the column, spelled as the contract's
   own union so the two cannot drift apart silently. */
type PaymentDetails = z.infer<typeof Invoice>['paymentDetails'];

const num = (v: Numeric | undefined): number | null =>
  v == null ? null : typeof v === 'number' ? v : Number(v);

// ── time entries ───────────────────────────────────────────────────
export interface EntryRow {
  id: string;
  project_id: string | null;
  task_name: string;
  started_at: string;
  ended_at: string | null;
  is_billable: boolean;
  rate_override: Numeric;
  invoice_id: string | null;
  duration_seconds: number | null;
  duration_ok: boolean;
  invoiced_elsewhere: boolean;
}

export const ENTRY_COLUMNS = columns<EntryRow>()(
  'id, project_id, task_name, started_at, ended_at, is_billable, rate_override, invoice_id, duration_seconds, duration_ok, invoiced_elsewhere',
);

export function toEntry(r: EntryRow) {
  return {
    id: r.id,
    projectId: r.project_id,
    taskName: r.task_name,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    isBillable: r.is_billable,
    rateOverride: num(r.rate_override),
    invoiceId: r.invoice_id,
    durationSeconds: r.duration_seconds,
    durationOk: r.duration_ok,
    invoicedElsewhere: r.invoiced_elsewhere,
  };
}

/* `recent_task_names` returns a computed shape rather than a table, so there
   is no select list for `columns()` to tie this interface to. */
export interface TaskNameRow {
  task_name: string;
  project_id: string | null;
  last_used_at: string;
}

export function toTaskNameSuggestion(r: TaskNameRow) {
  return {
    taskName: r.task_name,
    projectId: r.project_id,
    lastUsedAt: r.last_used_at,
  };
}

// ── clients ────────────────────────────────────────────────────────
export interface ClientRow {
  id: string;
  name: string;
  email: string | null;
  address: string | null;
  hourly_rate: Numeric;
  tax_rate: Numeric;
  currency: string | null;
  color: string | null;
  payment_profile_id: string | null;
  billing_period: BillingPeriod | null;
  period_anchor: string | null;
  payment_terms_days: number | null;
  archived_at: string | null;
}

export const CLIENT_COLUMNS = columns<ClientRow>()(
  'id, name, email, address, hourly_rate, tax_rate, currency, color, payment_profile_id, billing_period, period_anchor, payment_terms_days, archived_at',
);

/** The schedule is one value on the wire and two columns, written together
 *  so the pair cannot break (`billing_period_anchor`). */
function toBillingSchedule(
  r: Pick<ClientRow, 'billing_period' | 'period_anchor'>,
): BillingSchedule | null {
  if (!r.billing_period) return null;
  return needsAnchor(r.billing_period)
    ? { period: r.billing_period, anchor: r.period_anchor! }
    : { period: r.billing_period };
}

export const billingScheduleColumns = (s: BillingSchedule | null) => ({
  billing_period: s?.period ?? null,
  period_anchor: s && 'anchor' in s ? s.anchor : null,
});

export function toClient(r: ClientRow) {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    address: r.address,
    hourlyRate: num(r.hourly_rate),
    taxRate: num(r.tax_rate),
    currency: r.currency,
    color: r.color,
    paymentProfileId: r.payment_profile_id,
    billingSchedule: toBillingSchedule(r),
    paymentTermsDays: r.payment_terms_days,
    archivedAt: r.archived_at,
  };
}

// ── sub-clients ────────────────────────────────────────────────────
export interface SubClientRow {
  id: string;
  client_id: string;
  name: string;
  hourly_rate: Numeric;
  color: string | null;
  archived_at: string | null;
}

export const SUB_CLIENT_COLUMNS = columns<SubClientRow>()(
  'id, client_id, name, hourly_rate, color, archived_at',
);

export function toSubClient(r: SubClientRow) {
  return {
    id: r.id,
    clientId: r.client_id,
    name: r.name,
    hourlyRate: num(r.hourly_rate),
    color: r.color,
    archivedAt: r.archived_at,
  };
}

/** Each client with its sub-clients, which arrive in name order. */
export function withSubClients<C extends { id: string }>(
  clients: C[],
  rows: SubClientRow[],
) {
  const subs = rows.map(toSubClient);
  return clients.map((c) => ({
    ...c,
    subClients: subs.filter((s) => s.clientId === c.id),
  }));
}

// ── projects ───────────────────────────────────────────────────────
export interface ProjectRow {
  id: string;
  client_id: string | null;
  sub_client_id: string | null;
  name: string;
  hourly_rate: Numeric;
  is_billable_default: boolean;
  archived_at: string | null;
}

export const PROJECT_COLUMNS = columns<ProjectRow>()(
  'id, client_id, sub_client_id, name, hourly_rate, is_billable_default, archived_at',
);

export function toProject(r: ProjectRow) {
  return {
    id: r.id,
    clientId: r.client_id,
    subClientId: r.sub_client_id,
    name: r.name,
    hourlyRate: num(r.hourly_rate),
    isBillableDefault: r.is_billable_default,
    archivedAt: r.archived_at,
  };
}

// ── settings ───────────────────────────────────────────────────────
export interface SettingsRow {
  default_hourly_rate: Numeric;
  currency: string;
  week_starts_on: number;
  time_format: z.infer<typeof Settings>['timeFormat'];
  min_entry_seconds: number | null;
  max_entry_hours: Numeric;
  business_name: string | null;
  business_address: string | null;
  business_email: string | null;
  logo_url: string | null;
  payment_terms_days: number;
  billing_time_zone: string | null;
  invoice_number_prefix: string;
  invoice_template: InvoiceTemplate;
  next_invoice_number: number;
  welcomed_at: string | null;
  invoice_reminders: boolean;
}

export const SETTINGS_COLUMNS = columns<SettingsRow>()(
  'default_hourly_rate, currency, week_starts_on, time_format, min_entry_seconds, max_entry_hours, business_name, business_address, business_email, logo_url, payment_terms_days, billing_time_zone, invoice_number_prefix, invoice_template, next_invoice_number, welcomed_at, invoice_reminders',
);

export function toSettings(r: SettingsRow) {
  return {
    defaultHourlyRate: num(r.default_hourly_rate),
    currency: r.currency,
    weekStartsOn: r.week_starts_on,
    timeFormat: r.time_format,
    minEntrySeconds: r.min_entry_seconds,
    maxEntryHours: num(r.max_entry_hours),
    businessName: r.business_name,
    businessAddress: r.business_address,
    businessEmail: r.business_email,
    logoUrl: r.logo_url,
    paymentTermsDays: r.payment_terms_days,
    billingTimeZone: r.billing_time_zone,
    invoiceNumberPrefix: r.invoice_number_prefix,
    invoiceTemplate: r.invoice_template,
    nextInvoiceNumber: r.next_invoice_number,
    welcomedAt: r.welcomed_at,
    invoiceReminders: r.invoice_reminders,
  };
}

// ── payment profiles ───────────────────────────────────────────────
export interface PaymentProfileRow {
  id: string;
  name: string;
  is_default: boolean;
  account_holder_name: string | null;
  account_holder_address: string | null;
  bank_name: string | null;
  bank_address: string | null;
  account_number: string | null;
  routing_number: string | null;
  account_type: z.infer<typeof PaymentProfile>['accountType'];
  iban: string | null;
  swift_bic: string | null;
  local_code_label: string | null;
  local_code: string | null;
  intermediary_bank_name: string | null;
  intermediary_swift_bic: string | null;
  intermediary_account_number: string | null;
  payment_link_label: string | null;
  payment_link_url: string | null;
  currency: string | null;
  fee_allocation: z.infer<typeof PaymentProfile>['feeAllocation'];
  archived_at: string | null;
}

export const PAYMENT_PROFILE_COLUMNS = columns<PaymentProfileRow>()(
  'id, name, is_default, account_holder_name, account_holder_address, bank_name, bank_address, account_number, routing_number, account_type, iban, swift_bic, local_code_label, local_code, intermediary_bank_name, intermediary_swift_bic, intermediary_account_number, payment_link_label, payment_link_url, currency, fee_allocation, archived_at',
);

export function toPaymentProfile(r: PaymentProfileRow) {
  return {
    id: r.id,
    name: r.name,
    isDefault: r.is_default,
    accountHolderName: r.account_holder_name,
    accountHolderAddress: r.account_holder_address,
    bankName: r.bank_name,
    bankAddress: r.bank_address,
    accountNumber: r.account_number,
    routingNumber: r.routing_number,
    accountType: r.account_type,
    iban: r.iban,
    swiftBic: r.swift_bic,
    localCodeLabel: r.local_code_label,
    localCode: r.local_code,
    intermediaryBankName: r.intermediary_bank_name,
    intermediarySwiftBic: r.intermediary_swift_bic,
    intermediaryAccountNumber: r.intermediary_account_number,
    paymentLinkLabel: r.payment_link_label,
    paymentLinkUrl: r.payment_link_url,
    currency: r.currency,
    feeAllocation: r.fee_allocation,
    archivedAt: r.archived_at,
  };
}

// ── invoices ───────────────────────────────────────────────────────
export interface InvoiceRow {
  id: string;
  client_id: string;
  invoice_number: string;
  sequence_no: number;
  status: z.infer<typeof InvoiceStatus>;
  issue_date: string;
  due_date: string | null;
  period_start: string;
  period_end: string;
  subtotal: Numeric;
  tax_rate: Numeric;
  tax_amount: Numeric;
  expenses_subtotal: Numeric;
  total: Numeric;
  currency: string;
  notes: string | null;
  payment_terms: string | null;
  grouping_mode: z.infer<typeof GroupingMode>;
  summary_text: string | null;
  summary_texts: SummaryText[];
  reference: string | null;
  template: InvoiceTemplate;
  supporting_detail: z.infer<typeof Schedules> | null;
  payment_details: PaymentDetails;
  business_name: string | null;
  business_address: string | null;
  business_email: string | null;
  logo_url: string | null;
  client_name: string;
  client_email: string | null;
  client_address: string | null;
  sent_at: string | null;
  paid_at: string | null;
  created_at: string;
  issued_subscription_status: SubscriptionStatus | null;
  /** The zone and expenses a draft is derived with, and its last render;
   *  never sent to a client. */
  tz: string | null;
  excluded_expense_ids: string[];
  downloaded_snapshot: PrintedDates | null;
}

export const INVOICE_COLUMNS = columns<InvoiceRow>()(
  'id, client_id, invoice_number, sequence_no, status, issue_date, due_date, period_start, period_end, subtotal, tax_rate, tax_amount, expenses_subtotal, total, currency, notes, payment_terms, grouping_mode, summary_text, summary_texts, reference, template, supporting_detail, payment_details, business_name, business_address, business_email, logo_url, client_name, client_email, client_address, sent_at, paid_at, created_at, issued_subscription_status, tz, excluded_expense_ids, downloaded_snapshot',
);

export function toInvoice(r: InvoiceRow) {
  return {
    id: r.id,
    clientId: r.client_id,
    invoiceNumber: r.invoice_number,
    sequenceNo: r.sequence_no,
    status: r.status,
    issueDate: r.issue_date,
    dueDate: r.due_date,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    subtotal: num(r.subtotal),
    taxRate: num(r.tax_rate),
    taxAmount: num(r.tax_amount),
    expensesSubtotal: num(r.expenses_subtotal),
    total: num(r.total),
    currency: r.currency,
    notes: r.notes,
    paymentTerms: r.payment_terms,
    groupingMode: r.grouping_mode,
    summaryText: r.summary_text,
    summaryTexts: r.summary_texts,
    reference: r.reference,
    // A draft follows the setting; its column is written when it is sent.
    template: r.status === 'draft' ? null : r.template,
    supportingDetail: r.supporting_detail,
    paymentDetails: r.payment_details ?? null,
    business: {
      name: r.business_name,
      address: r.business_address,
      email: r.business_email,
      logoUrl: r.logo_url,
    },
    billTo: {
      name: r.client_name,
      email: r.client_email,
      address: r.client_address,
    },
    sentAt: r.sent_at,
    paidAt: r.paid_at,
    createdAt: r.created_at,
  };
}

export interface LineItemRow {
  id: string;
  description: string;
  unit: 'hour' | 'fixed' | 'expense';
  quantity: Numeric;
  unit_price: Numeric;
  amount: Numeric;
  sort_order: number;
  spent_on: string | null;
}

export const LINE_ITEM_COLUMNS = columns<LineItemRow>()(
  'id, description, unit, quantity, unit_price, amount, sort_order, spent_on',
);

export function toLineItem(r: LineItemRow) {
  return {
    id: r.id,
    description: r.description,
    unit: r.unit,
    quantity: num(r.quantity),
    unitPrice: num(r.unit_price),
    amount: num(r.amount),
    sortOrder: r.sort_order,
    spentOn: r.spent_on,
  };
}

// ── expenses ───────────────────────────────────────────────────────
export interface ExpenseRow {
  id: string;
  client_id: string;
  recurring: boolean;
  spent_on: string | null;
  description: string;
  amount: Numeric;
  invoice_id: string | null;
  draft_id: string | null;
}

export const EXPENSE_COLUMNS = columns<ExpenseRow>()(
  'id, client_id, recurring, spent_on, description, amount, invoice_id, draft_id',
);

/** `invoice` is the billing invoice when there is one, looked up separately. */
export function toExpense(
  r: ExpenseRow,
  invoice?: { invoice_number: string; status: z.infer<typeof InvoiceStatus> },
) {
  return {
    id: r.id,
    clientId: r.client_id,
    recurring: r.recurring,
    spentOn: r.spent_on,
    description: r.description,
    amount: num(r.amount) ?? 0,
    invoiceId: r.invoice_id,
    invoiceNumber: invoice?.invoice_number ?? null,
    invoiceStatus: invoice?.status ?? null,
    draftId: r.draft_id,
  };
}

export const EXPENSE_FIELDS = {
  clientId: 'client_id',
  recurring: 'recurring',
  spentOn: 'spent_on',
  description: 'description',
  amount: 'amount',
} as const;

/** camelCase patch -> snake_case columns. A missing key is dropped from an
    update, and written as `null` by an insert. */
export function toColumns(
  patch: Record<string, unknown>,
  map: Record<string, string>,
  { nullMissing = false } = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(map)) {
    if (patch[key] !== undefined) out[column] = patch[key];
    else if (nullMissing) out[column] = null;
  }
  return out;
}

export const ENTRY_FIELDS = {
  projectId: 'project_id',
  taskName: 'task_name',
  startedAt: 'started_at',
  endedAt: 'ended_at',
  isBillable: 'is_billable',
  rateOverride: 'rate_override',
  durationOk: 'duration_ok',
  invoicedElsewhere: 'invoiced_elsewhere',
} as const;

export const CLIENT_FIELDS = {
  name: 'name',
  email: 'email',
  address: 'address',
  hourlyRate: 'hourly_rate',
  taxRate: 'tax_rate',
  currency: 'currency',
  color: 'color',
  paymentProfileId: 'payment_profile_id',
  paymentTermsDays: 'payment_terms_days',
} as const;

export const SUB_CLIENT_FIELDS = {
  name: 'name',
  hourlyRate: 'hourly_rate',
  color: 'color',
} as const;

export const PROJECT_FIELDS = {
  clientId: 'client_id',
  subClientId: 'sub_client_id',
  name: 'name',
  hourlyRate: 'hourly_rate',
  isBillableDefault: 'is_billable_default',
} as const;

export const SETTINGS_FIELDS = {
  defaultHourlyRate: 'default_hourly_rate',
  currency: 'currency',
  weekStartsOn: 'week_starts_on',
  timeFormat: 'time_format',
  minEntrySeconds: 'min_entry_seconds',
  maxEntryHours: 'max_entry_hours',
  businessName: 'business_name',
  businessAddress: 'business_address',
  businessEmail: 'business_email',
  logoUrl: 'logo_url',
  paymentTermsDays: 'payment_terms_days',
  billingTimeZone: 'billing_time_zone',
  invoiceNumberPrefix: 'invoice_number_prefix',
  invoiceTemplate: 'invoice_template',
  nextInvoiceNumber: 'next_invoice_number',
  welcomedAt: 'welcomed_at',
  invoiceReminders: 'invoice_reminders',
} as const;

export const PAYMENT_PROFILE_FIELDS = {
  name: 'name',
  isDefault: 'is_default',
  accountHolderName: 'account_holder_name',
  accountHolderAddress: 'account_holder_address',
  bankName: 'bank_name',
  bankAddress: 'bank_address',
  accountNumber: 'account_number',
  routingNumber: 'routing_number',
  accountType: 'account_type',
  iban: 'iban',
  swiftBic: 'swift_bic',
  localCodeLabel: 'local_code_label',
  localCode: 'local_code',
  intermediaryBankName: 'intermediary_bank_name',
  intermediarySwiftBic: 'intermediary_swift_bic',
  intermediaryAccountNumber: 'intermediary_account_number',
  paymentLinkLabel: 'payment_link_label',
  paymentLinkUrl: 'payment_link_url',
  currency: 'currency',
  feeAllocation: 'fee_allocation',
} as const;

// ── subscriptions ──────────────────────────────────────────────────
export interface SubscriptionRow {
  stripe_customer_id: string;
  stripe_subscription_id: string;
  status: SubscriptionStatus;
  current_period_end: string;
  cancel_at_period_end: boolean;
}

export const SUBSCRIPTION_COLUMNS = columns<SubscriptionRow>()(
  'stripe_customer_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end',
);

export function toBilling(
  r: SubscriptionRow | null,
  available: boolean,
): Billing {
  const status = r?.status ?? null;
  return {
    available,
    plan: planOf(status),
    status,
    periodEnd: r ? new Date(r.current_period_end).toISOString() : null,
    cancelAtPeriodEnd: r?.cancel_at_period_end ?? false,
    paymentFailed: paymentFailed(status),
  };
}

// ── home stats ─────────────────────────────────────────────────────
/** A project as Home reads it: its name for the inbox, its client for the
 *  week's split, its rate for what a period ready to invoice bills. */
export type ProjectNameRow = Pick<
  ProjectRow,
  'id' | 'name' | 'client_id' | 'sub_client_id' | 'hourly_rate'
>;

export const PROJECT_NAME_COLUMNS = columns<ProjectNameRow>()(
  'id, name, client_id, sub_client_id, hourly_rate',
);

/** Project id -> who its work is for: its sub-client, else its client. */
export const toClientOf = (rows: ProjectNameRow[]) =>
  new Map(rows.map((p) => [p.id, p.sub_client_id ?? p.client_id]));

/** A stopped entry on no invoice, as the overlap and late-work rows read it. */
export interface UninvoicedEntryRow {
  id: string;
  task_name: string;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  is_billable: boolean;
  project_id: string | null;
  rate_override: Numeric;
}

export const UNINVOICED_ENTRY_COLUMNS = columns<UninvoicedEntryRow>()(
  'id, task_name, started_at, ended_at, duration_seconds, is_billable, project_id, rate_override',
);

/** A sub-client as a period ready to invoice prices and names its work. */
export type SubClientRateRow = Pick<
  SubClientRow,
  'id' | 'name' | 'hourly_rate'
>;

export const SUB_CLIENT_RATE_COLUMNS = columns<SubClientRateRow>()(
  'id, name, hourly_rate',
);

export function toUninvoicedEntry(
  r: UninvoicedEntryRow,
  projectOf: Map<string, ProjectNameRow>,
  subClientOf: Map<string, SubClientRateRow>,
) {
  const project = r.project_id ? projectOf.get(r.project_id) : undefined;
  const subClient = project?.sub_client_id
    ? subClientOf.get(project.sub_client_id)
    : undefined;
  return {
    id: r.id,
    taskName: r.task_name,
    startedAt: new Date(r.started_at).toISOString(),
    durationSeconds: r.duration_seconds,
    isBillable: r.is_billable,
    clientId: project?.client_id ?? null,
    projectId: project?.id ?? null,
    projectName: project?.name ?? null,
    rateOverride: num(r.rate_override),
    projectRate: num(project?.hourly_rate),
    subClientName: subClient?.name ?? null,
    subClientRate: num(subClient?.hourly_rate),
  };
}

/** A session as the week's per-client stack reads it. */
export interface WeekEntryRow {
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  project_id: string | null;
  is_billable: boolean;
}

export const WEEK_ENTRY_COLUMNS = columns<WeekEntryRow>()(
  'started_at, ended_at, duration_seconds, project_id, is_billable',
);

export function toWeekEntry(r: WeekEntryRow) {
  return {
    startedAt: r.started_at,
    endedAt: r.ended_at,
    durationSeconds: r.duration_seconds,
    projectId: r.project_id,
    isBillable: r.is_billable,
  };
}

/** A sent or paid invoice's period, for work dated inside it. */
export type IssuedPeriodRow = Pick<
  InvoiceRow,
  | 'id'
  | 'invoice_number'
  | 'client_id'
  | 'period_start'
  | 'period_end'
  | 'tz'
  | 'sequence_no'
  | 'grouping_mode'
>;

export const ISSUED_PERIOD_COLUMNS = columns<IssuedPeriodRow>()(
  'id, invoice_number, client_id, period_start, period_end, tz, sequence_no, grouping_mode',
);

export function toIssuedPeriod(r: IssuedPeriodRow) {
  return {
    id: r.id,
    invoiceNumber: r.invoice_number,
    clientId: r.client_id,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    tz: r.tz,
    sequenceNo: r.sequence_no,
    groupingMode: r.grouping_mode,
  };
}

/** Any invoice's period, for whether it covers a client's due period, and
 *  the grouping New invoice carries from it. */
export function toInvoicePeriod(
  r: Pick<
    InvoiceRow,
    | 'status'
    | 'client_id'
    | 'period_start'
    | 'period_end'
    | 'sequence_no'
    | 'grouping_mode'
  >,
) {
  return {
    status: r.status,
    clientId: r.client_id,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    sequenceNo: r.sequence_no,
    groupingMode: r.grouping_mode,
  };
}

/** An active client's billing schedule, and the rate and currency it
 *  bills in. */
export type ScheduledClientRow = Pick<
  ClientRow,
  | 'id'
  | 'name'
  | 'billing_period'
  | 'period_anchor'
  | 'hourly_rate'
  | 'currency'
>;

export const SCHEDULED_CLIENT_COLUMNS = columns<ScheduledClientRow>()(
  'id, name, billing_period, period_anchor, hourly_rate, currency',
);

/** `currency` is the user's, for a client with none of its own. */
export function toScheduledClient(r: ScheduledClientRow, currency: string) {
  return {
    id: r.id,
    name: r.name,
    schedule: toBillingSchedule(r),
    rate: num(r.hourly_rate),
    currency: r.currency ?? currency,
  };
}

/** The settings Home reads; null before the user has saved any. */
export type HomeSettingsRow = Pick<
  SettingsRow,
  | 'currency'
  | 'min_entry_seconds'
  | 'max_entry_hours'
  | 'week_starts_on'
  | 'default_hourly_rate'
  | 'billing_time_zone'
> & { legacy_payment_terms: string | null };

export const HOME_SETTINGS_COLUMNS = columns<HomeSettingsRow>()(
  'currency, min_entry_seconds, max_entry_hours, week_starts_on, default_hourly_rate, legacy_payment_terms, billing_time_zone',
);

export function toHomeSettings(r: HomeSettingsRow | null) {
  return {
    currency: r?.currency ?? 'USD',
    minEntrySeconds: r?.min_entry_seconds ?? null,
    maxEntryHours: num(r?.max_entry_hours),
    weekStartsOn: r?.week_starts_on ?? 1,
    defaultHourlyRate: num(r?.default_hourly_rate),
    legacyPaymentTerms: r?.legacy_payment_terms ?? null,
    billingTimeZone: r?.billing_time_zone ?? null,
  };
}
