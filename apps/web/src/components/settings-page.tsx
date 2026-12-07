'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Section } from './field';
import { SettingsForm } from './settings-form';
import { PaymentProfiles } from './payment-profiles';
import { AccountSection } from './account-section';
import { PlanSection } from './plan-section';
import { ExportSection } from './export-section';
import { CalendarFeedSection } from './calendar-feed-section';
import { ConnectedApps } from './connected-apps';
import { useQuery } from '@tanstack/react-query';
import { api, type Settings } from '@/lib/client/api';
import { keys } from '@stint/client';
import { Listing, Page } from './page';

/**
 * Payment profiles sit beside the settings form rather than inside it: they
 * have their own dialogs and their own saves, and a nested <form> is invalid.
 */
export function SettingsPage() {
  /* The page paints once, with its sections' data. Billing and connected
     apps only decide whether their sections show, and the calendar feed's
     section says it failed, so their failure leaves the rest of the page
     working; the account's counts load only when its dialog opens. */
  const settings = useQuery({
    queryKey: keys.settings(),
    queryFn: api.settings,
  });
  const profiles = useQuery({
    queryKey: keys.paymentProfiles(),
    queryFn: api.paymentProfiles,
  });
  const billing = useQuery({ queryKey: keys.billing(), queryFn: api.billing });
  const apps = useQuery({
    queryKey: keys.connectedApps(),
    queryFn: api.connectedApps,
  });
  const feed = useQuery({
    queryKey: keys.calendarFeed(),
    queryFn: api.calendarFeed,
  });

  return (
    <Page title="Settings">
      <Listing query={[settings, profiles]} also={[billing, apps, feed]}>
        {([loaded]) => <Sections loaded={loaded} />}
      </Listing>
    </Page>
  );
}

function Sections({ loaded }: { loaded: Settings }) {
  /* The title bar's own rule sits above the first section, so its border
     would double it. */
  return (
    <div className="*:first:border-t-0">
      <SettingsForm loaded={loaded} />
      <PaymentProfiles />
      <Section
        title="Import"
        description="Bring your history in from a Toggl export."
      >
        <div>
          <Button asChild>
            <Link href="/settings/import">Import a file</Link>
          </Button>
        </div>
      </Section>
      <ExportSection />
      <CalendarFeedSection />
      <ConnectedApps />
      <PlanSection />
      <AccountSection />
    </div>
  );
}
