# context-chips

A Claude Code mod that adds a panel above the prompt: a row of chips, a context bar and two limit bars.

| Item | Shows | Colors |
| --- | --- | --- |
| Context | tokens used over the model's window, e.g. `95k/1M`, with a full-width bar under the row | green under 50%, yellow under 80%, orange under 90%, red from 90% |
| Cache | `Cold`, `Warming` or `Warm`, from the share of the last turn's input served from the prompt cache (80% or more is Warm) | red, orange, green |
| Cost | session cost so far, e.g. `$0.46` | green under $15, yellow under $20, red above |
| 5-hour / Weekly limit | how much of each rate-limit window is used, with a tick per hour (5) or per day (7) and a white dot where "now" is in the window | green at or behind the pace, orange if ahead by up to 1 hour (5-hour) or 12 hours (weekly), red beyond |

The figures refresh at session start (retrying for a few seconds until the first reading arrives), after each model response and tool call during a turn, and when the turn ends. On surfaces that support SVG (desktop app, VS Code, mobile) the two limit bars sit side by side in a wide panel and stack in a narrow one. The terminal draws standard progress bars instead.

The limit bars read the account's rate-limit windows, so they show `—` off a subscription or before the first response reports a reading. The "now" dot and the pace colours need the window's reset time; without one the dot is omitted and the colours follow the fill level.

## Install

In a Claude Code session, add the marketplace once, then install the plugin:

```
/plugin marketplace add DanChianucci/claude-plugins
/plugin install context-chips@dan-plugins
```
