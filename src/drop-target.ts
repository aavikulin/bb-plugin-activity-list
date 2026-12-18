/** Drop targets supported by the activity list. */
export type DropTarget = { kind: "thread" | "project"; id: string };

/** Decide whether a drop changes the thread without creating a cycle. */
export function canDrop(
  threads: readonly { id: string; projectId: string; parentThreadId: string | null }[],
  draggedId: string,
  target: DropTarget | null,
): boolean {
  const dragged = threads.find((thread) => thread.id === draggedId);
  if (!dragged || !target) return false;
  if (target.kind === "project") {
    return dragged.projectId === target.id && dragged.parentThreadId !== null;
  }
  if (target.id === draggedId || target.id === dragged.parentThreadId) return false;
  const parents = new Map(threads.map((thread) => [thread.id, thread.parentThreadId]));
  if (!parents.has(target.id)) return false;
  const seen = new Set<string>();
  let current: string | null | undefined = target.id;
  while (current && !seen.has(current)) {
    if (current === draggedId) return false;
    seen.add(current);
    current = parents.get(current);
  }
  return true;
}
