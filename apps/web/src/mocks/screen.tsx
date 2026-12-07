import type { Decorator } from '@storybook/nextjs-vite';
import { AppShell } from '@/components/app-shell';

/** The route arrived at with a query, as a link or a checkout return sends it. */
export const at = (pathname: string, query: Record<string, string> = {}) => ({
  nextjs: { navigation: { pathname, query } },
});

/**
 * A route as the app renders it: inside the real frame, at its own path, so
 * the rail marks it and the back trail and filters read the URL they would.
 */
export function screen(pathname: string, query: Record<string, string> = {}) {
  const decorator: Decorator = (Story) => (
    <AppShell>
      <Story />
    </AppShell>
  );
  return {
    parameters: { layout: 'fullscreen', ...at(pathname, query) },
    decorators: [decorator],
  };
}
