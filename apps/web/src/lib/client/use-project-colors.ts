'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type Project } from './api';
import { keys } from '@stint/client';

/**
 * The swatch for internal work, which has no CLIENT and therefore no color.
 *
 * Gray is not a client's or a sub-client's color and never becomes one — it is what a swatch
 * draws when there is no color to draw, so internal work stays legible in a
 * row or a graph beside the clients rather than vanishing from it. One
 * constant, because the same gray in three components diverges the moment one
 * of them is edited.
 *
 * `--color-subtle`, not `--color-text-subtle`: the generator strips the
 * `text-` Tailwind reads as a utility prefix, so the variable the token file
 * calls `text.subtle` is emitted bare. An undefined `var()` here paints
 * nothing and reports nothing.
 */
export const INTERNAL_SWATCH = 'var(--color-subtle)';

/** Who a project's work is for: the name and color shown beside it. */
type Shown = { id: string; name: string; color: string | null };

/**
 * Resolves each project to the color of who its work is for: its
 * sub-client's when it sits under one that has a color, else its client's.
 *
 * Internal work (`clientId === null`) resolves to `null`: the absence is the
 * answer, and `INTERNAL_SWATCH` is what renders it.
 */
export function useProjectColors(): Map<string, string | null> {
  const { colorByProject } = useProjectClients();
  return colorByProject;
}

/**
 * The same resolution, plus who each project's work is for, for a legend
 * that groups by them: two projects for one client are one entry with one
 * swatch. Both come out of the same two queries, so this is one hook rather
 * than a second set of fetches that could disagree with the colors already
 * painted.
 *
 * **Archived clients, sub-clients and projects are included.** Work billed
 * to a finished engagement is still in the history, and dropping its color
 * would silently move those hours into the unnamed band.
 *
 * **So are clients with no color.** A client is a client whether or not it
 * has a hue; leaving it out would file its work under internal.
 */
export function useProjectClients(): {
  colorByProject: Map<string, string | null>;
  /** Project id -> its sub-client, else its client; absent for internal
   *  work. */
  clientByProject: Map<string, Shown>;
} {
  const projects = useAllProjects();
  const byId = useClients();

  /* Memoized on the query data: these Maps are dependencies of the effects
     and memos that draw a legend, so a fresh identity every render re-runs
     all of them for colors that did not change. */
  return useMemo(() => {
    const colorByProject = new Map<string, string | null>();
    const clientByProject = new Map<string, Shown>();

    for (const p of projects.data?.projects ?? []) {
      /* The one rule: a project under a sub-client shows the sub-client. A
         sub-client the list doesn't hold falls back to the client. */
      const shown =
        (p.subClientId ? byId.get(p.subClientId) : undefined) ??
        (p.clientId ? byId.get(p.clientId) : undefined);
      colorByProject.set(p.id, shown?.color ?? null);
      if (shown) clientByProject.set(p.id, shown);
    }

    return { colorByProject, clientByProject };
  }, [projects.data, byId]);
}

/**
 * Every client by id, and every sub-client by its own, for a surface whose
 * figures already come keyed by who the work is for rather than by project —
 * the home screen's rollups do. A sub-client with no color holds its
 * client's, so a lookup never needs the client too.
 *
 * The same query as the project resolution above, so one component asking for
 * both gets one fetch and one set of hues. Archived included, for the reason
 * given there.
 */
export function useClients(): Map<string, Shown> {
  const clients = useClientsQuery();

  return useMemo(() => {
    const byId = new Map<string, Shown>();
    for (const c of clients.data?.clients ?? []) {
      byId.set(c.id, { id: c.id, name: c.name, color: c.color });
      for (const s of c.subClients)
        byId.set(s.id, { id: s.id, name: s.name, color: s.color ?? c.color });
    }
    return byId;
  }, [clients.data]);
}

/** The query behind `useClients`, for a region that gates on it. */
export function useClientsQuery() {
  return useQuery({
    queryKey: keys.clients({ archived: true }),
    queryFn: () => api.clients({ includeArchived: true }),
  });
}

/**
 * Every project, archived ones and those of an archived client included:
 * what work was tracked against is a fact, so anything naming past work reads
 * this rather than the active list a picker offers. One query key, so every
 * caller shares one fetch.
 */
export function useAllProjects() {
  return useQuery({
    queryKey: keys.projects({ archived: true }),
    queryFn: () => api.projects({ includeArchived: true }),
  });
}

/** One project from `useAllProjects`, so naming it costs no fetch. */
export function useProject(id: string | null | undefined): Project | undefined {
  const { data } = useAllProjects();
  return id ? (data?.projects ?? []).find((p) => p.id === id) : undefined;
}
