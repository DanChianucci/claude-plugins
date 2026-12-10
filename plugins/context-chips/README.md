# context-chips

A Claude Code mod that adds a row above the prompt input with three chips and two limit bars.

| Item | Shows | Colors |
| --- | --- | --- |
| Context | tokens used over the model's window, e.g. `95k/1M` | green under 50%, yellow under 80%, orange under 90%, red from 90% |
| Cache | `Cold`, `Warming` or `Warm`, from the share of the last turn's input served from the prompt cache (80% or more is Warm) | red, orange, green |
| Cost | session cost so far, e.g. `$0.46` | green under $15, yellow under $20, red above |
| 5hr / Wk bars | how much of the 5-hour and weekly rate-limit windows is used | |

The figures refresh at session start, after each model response and tool call during a turn, and when the turn ends. On surfaces that support SVG (desktop app, VS Code, mobile) the limit bars have their label on the left and shorten as the panel narrows. The terminal draws a standard progress bar with its label above.

The limit bars read the account's rate-limit windows, so they show `—` off a subscription or before the first response reports a reading.

## Install

In a Claude Code session, add the marketplace once, then install the plugin:

```
/plugin marketplace add DanChianucci/claude-plugins
/plugin install context-chips@dan-plugins
```
