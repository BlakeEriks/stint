import Link from 'next/link';
import { BILLING_PERIOD_LABELS, isPeriod, type Period } from '@stint/core';
import { Button } from '@/components/ui/button';
import {
  ApiError,
  type Client,
  type InvoicePreview,
  type Settings,
} from '@/lib/client/api';
import { SenderNotice } from './business-dialog';
import { Notice } from './notice';
import { SUMMARY_ERROR } from './invoice-preview-card';

/** What is said about the invoice but never printed, between the controls
    and the page. */
export function Notices({
  settings,
  client,
  clientId,
  period,
  onStartFrom,
  noSummaryText,
  lastPending,
  earlyDue,
  preview,
  error,
}: {
  settings: Settings | undefined;
  client: Client | undefined;
  clientId: string;
  period: Period;
  onStartFrom: (from: string) => void;
  noSummaryText: boolean;
  lastPending: boolean;
  earlyDue: boolean;
  preview: InvoicePreview | undefined;
  error: Error | null;
}) {
  // Each gone the moment its period or the client changes, not when the
  // next answer lands.
  const earlierWork =
    preview?.periodStart === period.periodStart && preview.clientId === clientId
      ? preview.earlierWork
      : null;
  const heldWork =
    preview?.clientId === clientId &&
    preview.periodStart === period.periodStart &&
    preview.periodEnd === period.periodEnd
      ? preview.heldWork
      : null;
  // No client, no format yet: nothing to fault.
  const faultSummary = noSummaryText && !lastPending && client !== undefined;
  return (
    <div className="flex flex-col gap-2 empty:hidden">
      {/* First: it is why Save draft is disabled. */}
      <SenderNotice settings={settings} />
      <ScheduleHint client={client} {...period} />
      <EarlierWorkOffer work={earlierWork} onStartFrom={onStartFrom} />
      <HeldWorkNotice work={heldWork} />
      {faultSummary ? (
        <Notice
          id={SUMMARY_ERROR}
          role="alert"
          tone="danger"
          title="Give the summary line its text."
        />
      ) : null}
      {earlyDue ? (
        <Notice
          role="alert"
          tone="danger"
          title="Due can't be before the issue date."
        />
      ) : null}
      <PreviewNotices preview={preview} error={error} />
    </div>
  );
}

/** A hint, not a block: a first or last invoice can cover part of a
 *  period, and a contract can change. */
function ScheduleHint({
  client,
  periodStart,
  periodEnd,
}: {
  client: Client | undefined;
  periodStart: string;
  periodEnd: string;
}) {
  const schedule = client?.billingSchedule;
  // A cleared date is still being typed, not a period.
  if (!schedule || !periodStart || !periodEnd) return null;
  if (isPeriod(schedule, periodStart, periodEnd)) return null;
  return (
    <Notice
      title={`${client.name} is billed ${BILLING_PERIOD_LABELS[schedule.period].toLowerCase()}, and this isn't one of its periods.`}
    />
  );
}

const shortDate = (d: string) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${d}T00:00:00Z`));

/** Work no draft holds, dated after the client's last invoice and before
    this period, which neither would bill. The button names the date From
    moves back to, since that is all the press does, and nothing moves
    without it (Constitution I). */
function EarlierWorkOffer({
  work,
  onStartFrom,
}: {
  work: InvoicePreview['earlierWork'];
  onStartFrom: (from: string) => void;
}) {
  if (!work) return null;
  const one = work.entryCount === 1;
  const dates =
    work.from === work.to
      ? shortDate(work.from)
      : `${shortDate(work.from)} – ${shortDate(work.to)}`;
  const what = `${work.entryCount} earlier entr${one ? 'y' : 'ies'}, ${dates},`;
  return (
    <Notice
      title={`${what} ${one ? "isn't" : "aren't"} on any invoice.`}
      action={
        <Button type="button" onClick={() => onStartFrom(work.from)}>
          Start from {shortDate(work.from)}
        </Button>
      }
    />
  );
}

/** The period's work other drafts hold, which this page doesn't bill. No
    button: the work is that draft's, and she opens it to add to it or let
    it go. */
function HeldWorkNotice({ work }: { work: InvoicePreview['heldWork'] }) {
  return work?.drafts.map((d) => (
    <Notice
      key={d.id}
      title={
        <>
          <Link
            href={`/invoices/${d.id}`}
            className="rounded-sm underline focus-visible:ring-2 focus-visible:ring-edge-focus focus-visible:outline-none"
          >
            {d.invoiceNumber}
          </Link>{' '}
          holds {d.entryCount} entr{d.entryCount === 1 ? 'y' : 'ies'} in this
          period.
        </>
      }
    />
  ));
}

function PreviewNotices({
  preview,
  error,
}: {
  preview: InvoicePreview | undefined;
  error: unknown;
}) {
  const unrated = preview?.unratedEntryIds.length ?? 0;
  const overlapping = preview?.overlappingEntryIds.length ?? 0;
  return (
    <>
      {unrated > 0 ? (
        <Notice
          role="alert"
          title={`${unrated} entr${unrated === 1 ? 'y has' : 'ies have'} no rate.`}
          detail="Set a rate on the client, the project, or your defaults before saving."
        />
      ) : null}
      {/* A warning, not a block: an overlap can be deliberate, and this is
          the last place to see it before it bills. */}
      {overlapping > 0 ? (
        <Notice
          role="alert"
          title={`${overlapping} entr${overlapping === 1 ? 'y overlaps' : 'ies overlap'} other time, already billed or on this invoice.`}
        />
      ) : null}
      {error ? (
        <Notice
          role="alert"
          tone="danger"
          title={
            error instanceof ApiError
              ? error.message
              : 'Couldn’t build this invoice.'
          }
        />
      ) : null}
    </>
  );
}
