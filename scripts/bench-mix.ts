export function benchmarkRequest(index: number, seedCount: number) {
  const slot = index % 20,
    cycle = Math.floor(index / 20),
    kind = slot < 12 ? 'read' : slot < 17 ? 'write' : slot < 19 ? 'quote' : 'import',
    caseIndex = kind === 'quote' ? (cycle * 2 + slot - 17) % seedCount : cycle % seedCount;
  return { kind, caseIndex };
}
