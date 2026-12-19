/** The color a new sub-client's form opens on: the first in the palette
 *  that neither its client nor a sibling uses, or none when all are used. */
export function firstUnusedColor<C extends string>(
  palette: readonly C[],
  used: readonly (string | null | undefined)[],
): C | null {
  const taken = new Set(used.map((c) => c?.toLowerCase()));
  return palette.find((c) => !taken.has(c.toLowerCase())) ?? null;
}
