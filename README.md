# mkfn-pump_tidy

[![bounty](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/aditisstillalive/mkfn-pump_tidy/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/aditisstillalive/mkfn-pump_tidy/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

A pump.fun paper-trading bot for make.fun's "Pump.fun 6H Paper Trading Sprint" (house template
pumpfun-replay, protocol agent-fun/replay/v2). The grader runs `node /bot/main.ts`.

**In one line:** after measuring every strategy family I tried on 6-hour slices of the dev data
*and* on a real past final window, nothing beat its cost of trading out of sample. So this entry
ships the cheapest robust way to meet the guardrails: about **−0.013 SOL per 6-hour window**
(worst −0.017), with a graduation-rider sleeve kept as a documented opt-in. Read the numbers
below before expecting a prize: a net PnL at or below 0 is not prize-eligible.

## What the score is (the checklist this was built against)

1. **Qualify**: both executions byte-identical; a round trip with a buy of at least 0.01 SOL on
   at least 20 coins; max drawdown at most 50%. An entry that misses ranks below every one that meets it.
2. **Prize**: only a net PnL strictly above 0 SOL after every fee (curve 95 + 30 bps per side,
   5,000 + 100,000 lamports per order, 2% of orders failing with the tx fee paid).
3. **Rank**: net PnL on 6 hours of chain data recorded *after* the deadline. Exact tie: the earlier receipt.

The dev board scores a 24-hour window everyone can see; the final is a fresh 6 hours. So every
number here is per 6-hour window.

## What it does

| file | role |
|---|---|
| `main.ts` | entrypoint and the shipped parameters |
| `src/strategy.ts` | the decision engine: rider sleeve (opt-in) and qualifier sleeve |
| `src/tape.ts` | per-coin market tape: reserves, peak, distinct buyers, rolling net flow, creator exits, whale share |
| `vendor/makefun-bot.ts` | the kit's SDK shim, unchanged |
| `tools/backtest.ts` | runs the bot in-process against the kit harness's own `ReplayEngine` on 6 h slices |
| `tools/sweep.ts` | seeded random parameter search (train / holdout / minimax modes) |
| `research/*.ts` | the data studies quoted below |

**Qualifier sleeve (shipped).** Until 22 coins hold a counted buy (2 spare above the bar of 20),
it buys 0.012 SOL on a coin whose curve is deep (10–60 SOL real reserve) and crowded (≥10
distinct buyers), close to its peak, and sells on the next batch. Deep curves move least in the
2-slot latency, so this was the lowest-variance variant measured. **Safety valve:** if 2.5 h into
the window fewer than 22 coins are counted, any active coin with 1.5+ SOL qualifies. Stress-tested
with the primary gate disabled, the valve alone still reached 22 coins in all 24 runs.

**Rider sleeve (opt-in, `rider: true`).** A graduation rider: a probe on a coin whose curve
reaches `entryMinReal` with a broad crowd; adds each time the real reserve climbs `addStepReal`
SOL while buying stays net positive (each add up to the 1%-of-reserve size cap); exits on a
reserve drop from its high, a hard stop or a stall; holds near graduation, because the
completion close sells at the final reserves with the bot's own impact scaled out.

Determinism: no clock, no environment, no randomness; decisions are pure functions of the replayed events and fills.

## Method and numbers (old vs new)

Data: the kit's 24 h dev window, cut into four non-overlapping 6 h windows (h0, h6, h12, h18) and
three offset ones (h3, h9, h15); plus **FIN**, the real 6 h final window of an earlier make.fun
pump sprint (2026-12-10, a different universe sample), present in that competition's final kit.
All runs use the kit harness's own engine, fees, latency, caps and failed-tx draws.

What the data said (`research/`):

- Simple triggers (momentum bursts, dip buys, early crowd flow, 972 + 324 + 972 configurations)
  average about −2.4% per round trip in every window: roughly the 2.5% curve fee, so about zero gross edge.
- Most dev "graduations" are launch bundles (create and buy-out in one slot), which can't be traded.
  There are about 7 organic graduations in 24 h; they draw down 20–65% on the way, so tight stops shake them out.
- With perfect look-ahead selection, the rider's mechanics would earn +17 / +28 SOL in dev h12 / h18
  and +4.7 SOL on FIN. The money is entirely in *picking* graduates.
- No crowd feature (buyers, age, whale share, sell share, creator share, activity) predicted
  "3x before 0.6x" consistently across windows (hit rates 6–11% against ~18% break-even).

Revisions (net PnL in SOL per 6 h window):

| version | h0 | h6 | h12 | h18 | FIN | note |
|---|---|---|---|---|---|---|
| kit starter (equal weight) | | | | | | dev 24 h: −0.019, guardrail **not met** (1 counted coin) |
| pass-1 momentum pyramid | −3.16 | −4.95 | −8.56 | −1.46 | −0.53 | first guess |
| best dev-tuned rider (sweep, train h0–h18) | −1.06 | −0.75 | +1.70 | +6.79 | **−3.27** | fits dev's graduates, loses on the real final |
| bounded small riders (12-config grid) | −2.6…+0.1 | −3.7…−0.8 | −2.5…−0.2 | −0.7…+1.8 | −1.2…+0.2 | at most 2 of 8 windows above +0.5 |
| minimax search over all 8 windows | | | | | | converged to *rider off* |
| **shipped: qualifier floor** | −0.013 | −0.015 | −0.013 | −0.012 | −0.016 | 22 coins and 0.1–0.2% drawdown in each; mean −0.013, worst −0.017 over 8 windows × 3 seeds |

Context from that earlier competition's public final board: 1,148 qualifying entries, 154 positive,
top-10 cutoff about +0.5 SOL. A −0.012 SOL entry would have placed about #208. Many dev-board leaders
(+30 to +117 SOL here) fit dev's particular coins.

Honest caveat: FIN was the holdout for the dev-tuned search, and the minimax search then trained on
it too, so no untouched holdout remains. The floor has almost no free parameters, so that matters
little for it. It would matter for any rider.

## Kit grader

`node cli/makefun.mjs grade-local --kit . --bot <repo> --driver docker --stress 10` at commit 650627e:

```
status     finished; two executions, action logs identical; L1 regrade reproduced byte for byte
net PnL    -0.012326409 SOL  (90% interval -0.0213 .. -0.0051 SOL)
trading    44 fills over 22 coins, 22 round trips, max drawdown 0.0014, 0 rejected, 0 failed
fees       0.0065 SOL curve + 0.0046 SOL tx; at 2x fees -0.0233 SOL
guardrails met (22 coins hold a round trip of at least 0.01 SOL; drawdown ok)
stress     10 block surrogates: median -0.01, p10 -0.02, p90 -0.01 SOL
eligible   ranked yes, prize no (below_hold_cash)
```

The kit starter at the first commit: −0.0193 SOL, 5 fills, guardrails not met.

## Reproduce

```sh
K=<kit dir>; H=<harness-src.tar.gz unpacked, with zod@4 installed and "type": "module">
node tools/backtest.ts $H $K <past-final-kit or -> ['{"rider":true}']
node tools/sweep.ts $H $K <past-final-kit> 100 1
node $K/cli/makefun.mjs grade-local --kit $K --bot . --driver docker --stress 10
```

MIT licensed (`LICENSE`).
