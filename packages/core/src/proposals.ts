/** An event from a calendar feed, as the calendar offers it (#783). */
export interface Proposal {
  key: string;
  title: string;
  startedAt: string;
  endedAt: string;
}

interface Logged {
  startedAt: string;
  /** Null while running: it reaches `now`. */
  endedAt: string | null;
  calendarEvent: string | null;
}

/**
 * The proposals still to offer: an event an entry was made from is gone,
 * and one whose hours an entry shares is `overlapping`, for her to check
 * before logging it again. Touching ends don't overlap.
 */
export function markProposals<P extends Proposal>(
  proposals: P[],
  entries: Logged[],
  now: Date,
): (P & { overlapping: boolean })[] {
  const made = new Set(entries.map((e) => e.calendarEvent));
  const spans = entries.map((e) => ({
    start: Date.parse(e.startedAt),
    end: e.endedAt ? Date.parse(e.endedAt) : now.getTime(),
  }));
  return proposals
    .filter((p) => !made.has(p.key))
    .map((p) => {
      const start = Date.parse(p.startedAt);
      const end = Date.parse(p.endedAt);
      return {
        ...p,
        overlapping: spans.some((s) => s.start < end && start < s.end),
      };
    });
}
