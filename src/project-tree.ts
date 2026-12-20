/** Visual project relationships, independent of bb's project model. */
export type ProjectParents = readonly (readonly [string, string])[];

export function setProjectParent(
  parents: ProjectParents,
  id: string,
  parent: string | null,
): ProjectParents {
  const next = parents.filter(([child]) => child !== id);
  if (parent === null) return next;
  const lookup = new Map(next);
  const seen = new Set([id]);
  let cursor: string | undefined = parent;
  while (cursor !== undefined) {
    if (seen.has(cursor)) return parents;
    seen.add(cursor);
    cursor = lookup.get(cursor);
  }
  return [...next, [id, parent]];
}

export function parseProjectParents(value: unknown): ProjectParents {
  if (!Array.isArray(value)) return [];
  let result: ProjectParents = [];
  for (const pair of value.slice(0, 5000)) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !pair.every((id) => typeof id === "string" && id.length > 0 && id.length <= 256)
    )
      continue;
    result = setProjectParent(result, pair[0], pair[1]);
  }
  return result;
}
