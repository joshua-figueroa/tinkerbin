export interface InventorySummary {
  kinds: number
  pieces: number
}

/** `where` says what was counted when nothing is filtered, such as `in Main Bin`. */
export function inventorySummaryText(summary: InventorySummary, filtered: boolean, where = 'in the bin'): string {
  const kinds = summary.kinds === 1 ? '1 kind of part' : `${summary.kinds} kinds of part`
  const pieces = summary.pieces === 1 ? '1 piece' : `${summary.pieces} pieces`
  if (!filtered) return `${kinds}, ${pieces} ${where}`
  return `${kinds}, ${pieces} ${summary.pieces === 1 ? 'matches' : 'match'} this filter`
}
