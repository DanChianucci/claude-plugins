import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ChipsCache, ChipsState } from '../types'

const chips = atom({ plugin: 'context-chips', key: 'chips' } as const, null)
// Whether the limit bars are folded away; the arrow button after the cost flips it.
const barsHidden = atom({ plugin: 'context-chips', key: 'barsHidden' } as const, false)

// Orange has no theme key, so it is a fixed hex; the other colors follow the theme.
const ORANGE = '#ff8c00'

// Pulls the live figures from the session and stores them for the chips to draw.
// `cache` is passed only when a turn has just finished; otherwise the last one stays.
async function refresh($: EngineInterface, cache?: ChipsCache | null) {
  const usage = await $.session.usage()
  const fiveHour = usage.rateLimits.find(r => r.kind === 'five_hour')
  const weekly = usage.rateLimits.find(r => r.kind === 'seven_day')

  await update($, chips, prev => {
    const next: ChipsState = {
      context: {
        tokens: usage.context.tokens ?? null,
        window: usage.context.window ?? null,
      },
      cache: cache !== undefined ? cache : (prev?.cache ?? null),
      session: { usd: usage.cost?.usd ?? null },
      limits: {
        fiveHourPercent: fiveHour?.percentUsed ?? null,
        weeklyPercent: weekly?.percentUsed ?? null,
      },
    }
    return next
  })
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

// Green under $15, yellow under $20, red above.
const costColor = (usd: number | null) =>
  usd == null ? 'inactive' : usd < 15 ? 'success' : usd < 20 ? 'warning' : 'error'

// The bar alone: the track and its fill. It stretches horizontally with its slot, so the
// bar shortens as the panel narrows while its height and the text beside it stay put.
const barSvg = (percent: number | null) => {
  const p = Math.min(100, Math.max(0, percent ?? 0))
  const fillWidth = (1000 * p) / 100
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="14" viewBox="0 0 1000 14" preserveAspectRatio="none">` +
    `<rect x="0" y="4" width="1000" height="6" fill="#3a4450"/>` +
    `<rect x="0" y="4" width="${fillWidth}" height="6" fill="#7fb6c4"/>` +
    `</svg>`
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await refresh($)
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
    await refresh($, cacheFrom(e.usage))
    return next(e)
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
    const windowSize = state?.context.window ?? null
    const fill = tokens != null && windowSize ? (100 * tokens) / windowSize : null
    const contextText = `${tokens != null ? compact(tokens) : '??'}/${windowSize != null ? compact(windowSize) : 'Max'}`

    const hit = state?.cache?.hitPercent ?? null
    const cache = cacheState(hit)

    const usd = state?.session.usd ?? null
    const usdText = usd != null ? `$${usd.toFixed(2)}` : '—'

    // One limit bar: label on the left, bar stretching, percent on the right.
    // Surfaces with SVG draw the bar as one; the terminal has none, so it keeps
    // the Progress element, which draws its label above the bar.
    const limitBar = (label: string, percent: number | null) =>
      'Svg' in els ? (
        <Box flexDirection="row" width="100%">
          <Box width={320} flexShrink={1}>
            <Box flexDirection="row" flexWrap="nowrap">
              <Box width={4} flexShrink={0}> <Text dimColor>{label}</Text> </Box>
              <Box flexGrow={1} flexShrink={1} overflow="hidden">
                <els.Svg
                  source={barSvg(percent)}
                  alt={`${label} limit ${percent == null ? 'unknown' : Math.round(percent) + '%'}`}
                  height={14}
                />
              </Box>
              <Box width={5} flexShrink={0}>  <Text dimColor>{percent == null ? '—' : `${Math.round(percent)}%`}</Text>  </Box>
            </Box>
          </Box>
        </Box>
      ) : percent == null ? (
        <Progress label={label} valueText="—" />
      ) : (
        <Progress label={label} value={percent} max={100} valueText={`${Math.round(percent)}%`} />
      )

    return (
      <Box justifyContent="center" flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          <Text color={contextColor(fill)} bold>{contextText}</Text>
          <Box flexDirection="row">
            <Text color={cache.color} bold>{cache.label}</Text>
            {hit != null ? <Text dimColor>{` (${hit}%)`}</Text> : null}
          </Box>
          <Box flexDirection="row">
            <Text color={costColor(usd)} bold>{usdText}</Text>
            <Text> </Text>
            <Button
              key="toggle-bars"
              plain
              label={hidden ? '▲' : '▼'}
              onPress={() => update($, barsHidden, v => !v)}
            />
          </Box>
        </Box>
        {hidden ? null : (
          <Box justifyContent="center">
            {limitBar('5hr', state?.limits.fiveHourPercent ?? null)}
            {limitBar('Wk', state?.limits.weeklyPercent ?? null)}
          </Box>
        )}
      </Box>
    )
  })
}
