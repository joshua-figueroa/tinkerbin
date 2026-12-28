export interface InventorySummary {
  kinds: number
  pieces: number
}

export function inventorySummaryText(summary: InventorySummary, filtered: boolean): string {
  const kinds = summary.kinds === 1 ? '1 kind of part' : `${summary.kinds} kinds of part`
  const pieces = summary.pieces === 1 ? '1 piece' : `${summary.pieces} pieces`
  if (!filtered) return `${kinds}, ${pieces} in the bin`
  return `${kinds}, ${pieces} ${summary.pieces === 1 ? 'matches' : 'match'} this filter`
}
