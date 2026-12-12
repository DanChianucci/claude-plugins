export type ChipsCache = { hitPercent: number | null }

export type ChipsState = {
  context: {
    tokens: number | null
    window: number | null
    /** Tokens at which auto-compaction starts, inside the window; null when off or not yet known. */
    compactAt: number | null
    /** The compaction window in tokens (what /autocompact reports); null when not yet known. */
    compactWindow: number | null
  }
  /** From the last finished turn; null until a turn has run. */
  cache: ChipsCache | null
  session: {
    usd: number | null
  }
  /** Percent of each rate-limit window used; null when the engine reports none. */
  limits: {
    fiveHourPercent: number | null
    weeklyPercent: number | null
    /** How far through each window we are, from its reset time; null when unknown. */
    fiveHourElapsed: number | null
    weeklyElapsed: number | null
  }
}

declare module 'claude-code' {
  interface PluginState {
    'context-chips': { chips: ChipsState | null; barsHidden: boolean }
  }
}
