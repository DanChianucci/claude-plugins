export type ChipsCache = { hitPercent: number | null }

export type ChipsState = {
  context: {
    tokens: number | null
    window: number | null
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
  }
}

declare module 'claude-code' {
  interface PluginState {
    'context-chips': { chips: ChipsState | null; barsHidden: boolean }
  }
}
