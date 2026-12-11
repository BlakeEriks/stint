/**
 * Rate resolution, mirroring resolve_entry_rate() in the database.
 *
 * Precedence: entry override -> project -> sub-client -> client -> user
 * default.
 *
 * This is what bills: `POST /invoices` writes the rate TypeScript computed, so
 * the preview and the issued invoice come from identical code. The SQL chain
 * feeds the home screen's rollups, and `apps/web/test/rates.test.ts` asserts
 * the two agree across every combination of the five levels.
 */

export interface RateContext {
  entryRateOverride?: number | null;
  projectRate?: number | null;
  /** The project's sub-client, when it sits under one. */
  subClientRate?: number | null;
  clientRate?: number | null;
  userDefaultRate?: number | null;
}

/** Returns the applicable hourly rate, or null if none is configured anywhere. */
export function resolveRate(ctx: RateContext): number | null {
  return (
    ctx.entryRateOverride ??
    ctx.projectRate ??
    ctx.subClientRate ??
    ctx.clientRate ??
    ctx.userDefaultRate ??
    null
  );
}

/** Which level supplied the rate — surfaced in the UI so it's never a mystery. */
export type RateSource =
  | 'entry'
  | 'project'
  | 'sub_client'
  | 'client'
  | 'default'
  | 'none';

export function resolveRateSource(ctx: RateContext): RateSource {
  if (ctx.entryRateOverride != null) return 'entry';
  if (ctx.projectRate != null) return 'project';
  if (ctx.subClientRate != null) return 'sub_client';
  if (ctx.clientRate != null) return 'client';
  if (ctx.userDefaultRate != null) return 'default';
  return 'none';
}
