import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ChipsCache, ChipsState } from '../types'

const chips = atom({ plugin: 'context-chips', key: 'chips' } as const, null)
// Whether the limit bars are folded away; the arrow button after the cost flips it.
const barsHidden = atom({ plugin: 'context-chips', key: 'barsHidden' } as const, false)

// Orange has no theme key, so it is a fixed hex; the other colors follow the theme.
const ORANGE = '#ff8c00'

// How far through its window a rate limit is, from when it resets. The reset field's name
// is not documented, so a few spellings are tried; null (no marker) when none is found.
const HOUR = 3_600_000
function elapsedPercent(limit: unknown, windowMs: number): number | null {
  const r = limit as Record<string, unknown> | undefined
  const v = r?.resetsAt ?? r?.resets_at ?? r?.resetAt ?? r?.reset_at ?? r?.resetsAtMs
  if (v == null) return null
  const ms = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(String(v))
  if (!Number.isFinite(ms)) return null
  return Math.min(100, Math.max(0, 100 * (1 - (ms - Date.now()) / windowMs)))
}

// Pulls the live figures from the session and stores them for the chips to draw.
// `cache` is passed only when a turn has just finished; otherwise the last one stays.
// The compaction window and the token count at which auto-compaction runs inside it: null
// when unknown or off, undefined until read. Reading them is a local estimate (no API calls)
// but not free, so mid-turn refreshes reuse the last reading. `compactionStale` asks the next
// refresh to read them again: set at session start, at each turn's end and whenever a
// /config row changes. The window can also change outside /config (settings files, the env
// var, /model), and no event reports that, so the read at each turn's end picks it up.
let compaction: { window: number | null; at: number | null } | undefined
let compactionStale = true

async function refresh($: EngineInterface, cache?: ChipsCache | null): Promise<boolean> {
  const usage = await $.session.usage()
  if (compactionStale || compaction === undefined) {
    try {
      const full = await $.session.usage({ breakdown: 'summary' })
      const b = full.context.breakdown
      compaction = {
        window: b?.rawMaxTokens ?? null,
        at: b?.isAutoCompactEnabled === false ? null : (b?.autoCompactThreshold ?? null),
      }
      compactionStale = false
    } catch {
      // Keep the last reading and try again on the next refresh.
    }
  }
  const fiveHour = usage.rateLimits.find(r => r.kind === 'five_hour')
  const weekly = usage.rateLimits.find(r => r.kind === 'seven_day')

  await update($, chips, prev => {
    const next: ChipsState = {
      context: {
        tokens: usage.context.tokens ?? null,
        window: usage.context.window ?? null,
        compactWindow: compaction?.window ?? null,
        compactAt: compaction?.at ?? null,
      },
      cache: cache !== undefined ? cache : (prev?.cache ?? null),
      session: { usd: usage.cost?.usd ?? null },
      limits: {
        fiveHourPercent: fiveHour?.percentUsed ?? null,
        weeklyPercent: weekly?.percentUsed ?? null,
        fiveHourElapsed: elapsedPercent(fiveHour, 5 * HOUR),
        weeklyElapsed: elapsedPercent(weekly, 168 * HOUR),
      },
    }
    return next
  })
  return usage.context.tokens != null
}

type Usage = {
  input_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

// Share of a request's input served from the prompt cache; null when it had no input.
function cacheFrom(u: Usage | null | undefined): ChipsCache | null {
  const inputSide = u
    ? u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
    : 0
  return u && inputSide > 0
    ? { hitPercent: Math.round((100 * u.cache_read_input_tokens) / inputSide) }
    : null
}

const compact =(n: number) =>
  n >= 1_000_000
    ? `${+(n / 1_000_000).toFixed(1)}M`
    : n >= 1_000
      ? `${Math.round(n / 1_000)}k`
      : `${n}`

// Cold: no cache reads (no turn yet, or nothing served). Warming: partly served. Warm: mostly served.
const cacheState = (hitPercent: number | null | undefined) =>
  hitPercent == null || hitPercent === 0
    ? { label: 'Cold', color: 'error' }
    : hitPercent >= 80
      ? { label: 'Warm', color: 'success' }
      : { label: 'Warming', color: ORANGE }

// Green under 50%, yellow under 80%, orange under 90%, red from 90%.
const contextColor = (fillPercent: number | null) =>
  fillPercent == null
    ? 'inactive'
    : fillPercent < 50
      ? 'success'
      : fillPercent < 80
        ? 'warning'
        : fillPercent < 90
          ? ORANGE
          : 'error'

// Theme key for a context fill, for the SVG bar (orange maps to its hex in the caller).
const colorKey = (f: number | null) =>
  f == null ? 'inactive' : f < 50 ? 'success' : f < 80 ? 'warning' : f < 90 ? 'orange' : 'error'

// A limit's color by how far ahead of an even pace its use is: green at or behind the pace,
// yellow while ahead by no more than `slack` points of the window, red past that. Without a
// reset time to pace against, it falls back to the same scale as the context chip.
const paceColor = (percent: number | null, now: number | null, slack: number) => {
  if (percent == null) return 'inactive'
  if (now == null) return contextColor(percent)
  const ahead = percent - now
  return ahead <= 0 ? 'success' : ahead <= slack ? 'warning' : 'error'
}

// How many percentage points of a window some hours are.
const slackFor = (hours: number, windowHours: number) => (100 * hours) / windowHours

// Green under $15, yellow under $20, red above.
const costColor = (usd: number | null) =>
  usd == null ? 'inactive' : usd < 15 ? 'success' : usd < 20 ? 'warning' : 'error'

// The bar alone: the track and its fill, ends rounded. Positions are percentages and there is
// no viewBox, so the bar fills the width it is given without stretching its rounded ends or
// its ticks; heights, radii and line widths stay in pixels.
// `segments` splits the window into equal parts (5 hours, 7 days) with a tick at each
// boundary; 0 draws none. `now` lightens the track up to how far through the window we are.
const barSvg = (
  percent: number | null,
  segments: number,
  fill = '#7fb6c4',
  now: number | null = null,
  shade = true,
) => {
  const p = Math.min(100, Math.max(0, percent ?? 0))
  // The part of the window that has already passed is a lighter stretch of the track, under
  // the fill: a fill that runs past it is ahead of the pace, one that stops short is behind.
  const passed =
    now == null || !shade
      ? ''
      : `<rect x="0" y="4" width="${Math.min(100, Math.max(0, now))}%" height="6" rx="3" fill="#5a6676"/>`
  let body =
    `<rect x="0" y="4" width="100%" height="6" rx="3" fill="#3a4450"/>` +
    passed +
    `<rect x="0" y="4" width="${p}%" height="6" rx="3" fill="${fill}"/>`
  for (let i = 1; i < segments; i++) {
    const x = `${(100 * i) / segments}%`
    body += `<line x1="${x}" x2="${x}" y1="1" y2="13" stroke="#d5dbe1" stroke-width="2"/>`
  }
  // A small pointer under the track at "now", so it never covers the fill. A nested svg takes
  // the percentage position; the triangle inside is in pixels.
  if (now != null) {
    const x = `${Math.min(99, Math.max(1, now))}%`
    body += `<svg x="${x}" y="11" overflow="visible"><polygon points="-4,6 4,6 0,0" fill="#5a6676"/></svg>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${barHeight(now)}">${body}</svg>`
}

// Bars with a pointer need a few pixels more under the track for it.
const barHeight = (now: number | null) => (now == null ? 14 : 19)

// This theme draws the 'warning' key as plain text, so Text uses the hex for it instead.
const textColor = (c: string) => (c === 'warning' ? '#e5c07b' : c)

// Theme color names the chips use, as hex for the SVG bar.
const HEX: Record<string, string> = { success: '#6fcf7f', warning: '#e5c07b', error: '#e06c75', inactive: '#7fb6c4' }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // A new session can report nothing yet; keep asking for a few seconds, without
    // holding up session start, until the figures arrive.
    compactionStale = true
    void (async () => {
      for (let i = 0; i < 8; i++) {
        try {
          if (await refresh($)) return
        } catch {}
        await new Promise(r => setTimeout(r, 1000))
      }
    })()
    return next(e)
  })

  // Refresh mid-turn too: after each model response and each tool call, so the chips
  // follow the turn instead of waiting for it to end.
  on('turn.step', async function* ($, e, next) {
    const res = yield* next(e)
    // A subagent's steps still move cost and context, but not the main thread's cache reading.
    await refresh($, e.agentId === undefined && res.usage ? cacheFrom(res.usage) : undefined)
    return res
  })

  on('tool.call', async ($, e, next) => {
    const res = await next(e)
    await refresh($)
    return res
  })

  on('turn.complete', async ($, e, next) => {
    compactionStale = true
    await refresh($, cacheFrom(e.usage))
    return next(e)
  })

  // A /config change (the autoCompact toggle among them) can move the compaction window or
  // threshold: read them again once the change has landed, so the chip and bar follow it.
  on('config.set', async ($, e, next) => {
    const res = await next(e)
    if (!res.deny) {
      compactionStale = true
      try {
        await refresh($)
      } catch {}
    }
    return res
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const state = await read($, chips)
    const hidden = (await read($, barsHidden)) ?? false
    const els = $.ui.resolve(e)
    const { Box, Button, Progress, Text } = els

    const tokens = state?.context.tokens ?? null
    // Measure against the compaction window when there is one, else the model's window; the
    // bar marks where auto-compaction actually starts inside it.
    const windowSize = state?.context.compactWindow ?? state?.context.window ?? null
    const compactAtPercent =
      state?.context.compactAt != null && windowSize ? (100 * state.context.compactAt) / windowSize : null
    const fill = tokens != null && windowSize ? (100 * tokens) / windowSize : null
    const contextText = `${tokens != null ? compact(tokens) : '??'}/${windowSize != null ? compact(windowSize) : 'Max'}`

    const hit = state?.cache?.hitPercent ?? null
    const cache = cacheState(hit)

    const usd = state?.session.usd ?? null
    const usdText = usd != null ? `$${usd.toFixed(2)}` : '—'

    // A thin bar; surfaces with SVG draw it with ticks, the terminal falls back to Progress.
    const svgBar = (percent: number | null, segments: number, color: string, alt: string, now: number | null = null, shade = true) => (
      <els.Svg source={barSvg(percent, segments, color, now, shade)} alt={alt} height={barHeight(now)} />
    )

    const fiveHour = state?.limits.fiveHourPercent ?? null
    const weekly = state?.limits.weeklyPercent ?? null
    const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v)}%`)

    // Both limits in one block: labels, one shared SVG, percents. The terminal has no SVG,
    // so it keeps a Progress element per limit.
    // One limit: label and percent on a line (real text, so it never scales), the bar under it.
    // Colored by how far ahead of an even pace its use is (paceColor); the dot is the pace.
    // The bar is a bare Svg that fills whatever width its column has, like the context bar.
    const limitCol = (label: string, percent: number | null, segments: number, now: number | null, slack: number, width?: string) => {
      // The percent text takes the very same hex as the bar, so the two always match.
      const hex = HEX[paceColor(percent, now, slack)] ?? ORANGE
      return (
        <Box flexDirection="column" {...(width ? { width } : {})}>
          <Box flexDirection="row" justifyContent="space-between">
            <Text dimColor>{label}</Text>
            <Text color={hex} bold>{pct(percent)}</Text>
          </Box>
          {svgBar(percent, segments, hex, `${label} ${pct(percent)}`, now)}
        </Box>
      )
    }

    // Side by side when each bar would get at least ~25 cells, stacked below that. The columns
    // are percentages of the band (a Box cell is not the same size as bodyColumns counts).
    const cols = e.props.bodyColumns
    const wide = cols >= 60
    const fiveHourNow = state?.limits.fiveHourElapsed ?? null
    const weeklyNow = state?.limits.weeklyElapsed ?? null

    const limits =
      'Svg' in els ? (
        wide ? (
          <Box flexDirection="row">
            {limitCol('5-hour limit', fiveHour, 5, fiveHourNow, slackFor(1, 5), '49%')}
            <Box width="2%" />
            {limitCol('Weekly limit', weekly, 7, weeklyNow, slackFor(12, 168), '49%')}
          </Box>
        ) : (
          <Box flexDirection="column" rowGap="xs">
            {limitCol('5-hour limit', fiveHour, 5, fiveHourNow, slackFor(1, 5))}
            {limitCol('Weekly limit', weekly, 7, weeklyNow, slackFor(12, 168))}
          </Box>
        )
      ) : (
        <Box flexDirection="column">
          {fiveHour == null ? (
            <Progress label="5hr" valueText="—" />
          ) : (
            <Progress label="5hr" value={fiveHour} max={100} valueText={pct(fiveHour)} />
          )}
          {weekly == null ? (
            <Progress label="Wk" valueText="—" />
          ) : (
            <Progress label="Wk" value={weekly} max={100} valueText={pct(weekly)} />
          )}
        </Box>
      )

    return (
      <Box flexDirection="column" rowGap="xs">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text color={textColor(contextColor(fill))} bold>{contextText}</Text>
          <Box flexDirection="row">
            <Text color={cache.color} bold>{cache.label}</Text>
            {hit != null ? <Text dimColor>{` ${hit}%`}</Text> : null}
          </Box>
          <Box flexDirection="row">
            <Text color={textColor(costColor(usd))} bold>{usdText}</Text>
            <Text> </Text>
            <Button
              key="toggle-bars"
              plain
              label={hidden ? '▲' : '▼'}
              onPress={() => update($, barsHidden, v => !v)}
            />
          </Box>
        </Box>
        {/* Full-width context bar under the row. */}
        {'Svg' in els ? (
          svgBar(fill, 0, HEX[colorKey(fill)] ?? ORANGE, `Context ${fill == null ? 'unknown' : Math.round(fill) + '%'} full`, compactAtPercent, false)
        ) : fill == null ? null : (
          <Progress label="Context" value={fill} max={100} valueText={`${Math.round(fill)}%`} />
        )}
        {hidden ? null : limits}
      </Box>
    )
  })
}
