export function benchmarkRequest(index: number, seedCount: number) {
  const slot = index % 20,
    cycle = Math.floor(index / 20),
    kind = slot < 12 ? 'read' : slot < 17 ? 'write' : slot < 19 ? 'quote' : 'import',
    actorIndex =
      kind === 'read'
        ? (cycle * 12 + slot) % seedCount
        : kind === 'write'
          ? (cycle * 5 + slot - 12) % seedCount
          : kind === 'quote'
            ? (cycle * 2 + slot - 17) % seedCount
            : cycle % seedCount;
  return { kind, actorIndex };
}

export function benchmarkPageMatches(page: unknown, draftId: string, submittedId: string) {
  if (!page || typeof page !== 'object') return false;
  const { items, total } = page as { items?: unknown; total?: unknown };
  return (
    total === 2 &&
    Array.isArray(items) &&
    items.length === 2 &&
    [draftId, submittedId].every(
      (id) =>
        items.filter((item) => item && typeof item === 'object' && 'id' in item && item.id === id)
          .length === 1,
    )
  );
}
