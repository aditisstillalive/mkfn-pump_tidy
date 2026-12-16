# mkfn-pump_tidy

[![bounty](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/aditisstillalive/mkfn-pump_tidy/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/aditisstillalive/mkfn-pump_tidy/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

A pump.fun paper-trading bot for make.fun's "Pump.fun 6H Paper Trading Sprint" (house template
pumpfun-replay, protocol agent-fun/replay/v2). The grader runs `node /bot/main.ts`.

**In one line:** a cheap qualifier floor that meets the guardrails, plus a **bounded graduation
rider** that is a deliberate shot at the top 10. Only a top-10 place pays, and the floor alone
(about −0.013 SOL per 6 h window) cannot get there. Read the numbers below before expecting a prize.
The rider pays only in a window with a tradeable organic graduation: +0.7 and +4.0 SOL in the two
dev windows that had one. It lost 0.1–1.7 SOL in the six that did not, so its average over the 8
windows is −0.17 SOL and its median −0.87. Judged fully out of sample (leave one window out, the
setting re-chosen each time), the average is −0.61 SOL. The size cap (1.5 SOL per coin) and a
drawdown halt (equity 10% below its peak: sell out and stop) bound the loss. This is a deliberate
low-odds shot at a paid place, not an expected profit.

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
| `src/strategy.ts` | the decision engine: rider sleeve, qualifier sleeve, drawdown halt |
| `src/tape.ts` | per-coin market tape: reserves, peak, distinct buyers, rolling net flow, creator exits, whale share |
| `vendor/makefun-bot.ts` | the kit's SDK shim, unchanged |
| `tools/backtest.ts` | runs the bot in-process against the kit harness's own `ReplayEngine` on 6 h slices |
| `tools/sweep.ts` | seeded random parameter search (train / holdout / minimax modes) |
| `tools/heldout.ts` | floor vs bounded riders, leave one window out (the shipped rider's selection) |
| `research/*.ts` | the data studies quoted below |

**Qualifier sleeve.** Until 22 coins have a completed round trip (a filled buy of at least 0.012
SOL, then a filled sell; 2 spare above the bar of 20), counting those still in flight,
it buys 0.012 SOL on a coin whose curve is deep (10–60 SOL real reserve) and crowded (≥10
distinct buyers), close to its peak, and sells on the next batch. Deep curves move least in the
2-slot latency, so this was the lowest-variance variant measured. **Safety valve:** if 2.5 h into
the window fewer than 22 coins are counted, any active coin with 1.5+ SOL qualifies. Stress-tested
with the primary gate disabled, the valve alone still reached 22 coins in all 24 runs.

**Rider sleeve (on).** A graduation rider. It probes 0.05 SOL on a coin whose curve is 25–40 SOL
deep, with buying net positive and the price within 20% of its peak. It adds each time the real
reserve climbs another 2 SOL while buying stays net positive. Each add is at most the 1%-of-reserve
order cap, and the coin's total is at most 15% of capital (1.5 SOL). It exits when the reserve
falls 30% from its high, on a 40% price stop, or on a stall. Near graduation (70 SOL) it holds,
because the completion close sells at the final reserves with the bot's own impact scaled out.

**Drawdown halt.** Each batch values the account at cash plus held tokens at the tape price, net
of the sell fee. Once that equity is 10% below its peak, the rider sells everything it holds and
opens nothing more for the rest of the run. The qualifier sleeve carries on, so the guardrail is
still met. Equity counts cash as reported. The harness does not deduct pending buys from it, so
they are not added on top.

**Guardrail protection.** While the qualifier still needs coins, the rider leaves it one open
position slot and the cash for the remaining qualifiers. Exits are issued before adds, so an exit
never waits behind an add at the 16-orders-per-batch cap. Every order carries its own client_id.
A failed or rejected buy is undone in the bot's books: an add's size and step, or a probe's
one-ride-per-coin mark.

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
| qualifier floor (pass 1) | −0.013 | −0.015 | −0.013 | −0.012 | −0.016 | 22 coins and 0.1–0.2% drawdown in each; mean −0.013, worst −0.017 over 8 windows × 3 seeds |
| floor + bounded rider + halt (pass 2, 08a9143) | −0.77 | −0.13 | +0.90 | +3.81 | −0.90 | halt equity counted pending buys twice, so it tripped early |
| **shipped: pass 2 + review fixes (c41d412)** | −0.81 | −0.13 | +0.67 | +3.95 | −1.03 | true-equity halt, failed buys undone, exits before adds, qualifier reserve; see below |

Context from that earlier competition's public final board: 1,148 qualifying entries, 154 positive,
top-10 cutoff about +0.5 SOL. A −0.012 SOL entry would have placed about #208. Many dev-board leaders
(+30 to +117 SOL here) fit dev's particular coins.

### Floor vs rider, held out

`tools/heldout.ts` runs the floor and 36 bounded riders on the five windows. The riders vary entry
depth (25/35/45 SOL), per-coin cap (5/10/15% of capital), trailing exit (15/30%) and halt (10/20%).
For each window it picks the rider with the best mean on the *other four* and scores it on that
window. The shipped rider (E25, 15% cap, 30% trailing exit, 10% halt) won four of the five folds
and has the best mean over all five. When h18 is held out, the fold picks E45 instead, which
loses there.

Numbers on the reviewed code (c41d412), with pass 2 before the review fixes (08a9143) for comparison:

| window | floor | rider held out, 08a9143 | rider held out, c41d412 | |
|---|---|---|---|---|
| h0 | −0.013 | −0.767 | −0.812 | |
| h6 | −0.015 | −0.131 | −0.131 | |
| h12 | −0.013 | +0.902 | **+0.671** | organic graduate in window |
| h18 | −0.012 | +3.813 | −1.724 (E45 picked) | organic graduate; the shipped rider makes +3.95 here, in sample |
| FIN (real past final) | −0.016 | −0.898 | −1.028 | |
| mean | −0.014 | +0.584 | **−0.605** | |

The fixes made the old held-out mean look better than it was: the double-counted halt and the
old numbers both flattered the rider. The −0.61 is the honest estimate of the whole selection
procedure. The shipped setting itself, over all seven dev windows (h0–h18 every 3 h) plus FIN:
−0.81, −0.94, −0.13, −1.39, +0.67, −1.67, +3.95, −1.03. That is 2 of 8 above +0.5, a mean of
−0.17, a median of −0.87 and a worst of −1.67. The h3, h9 and h15 windows were never scored by any
selection step. Three failed-tx seeds move each window by at most 0.11. The harness drawdown is at
most 0.17, against a guardrail of 0.5. Every window counts at least 22 coins. Across all 36 riders
× 5 windows, 6% of runs were above +0.5 and 12% above 0. A 10% halt matched or beat a 20% halt in
15 of 18 pairs.

**What this means for the final:** about 2 times in 8, the window holds a tradeable organic
graduation and the rider can make +1 to +4 SOL. On the earlier sprint's final board, the top-10
cutoff was +0.5 SOL. Otherwise it loses about 0.1–1.7 SOL and ranks far below the floor's spot
(about #200 of 1,150 there). The trade is a small chance at a paid place against a likely
mid-table finish. The floor's spot does not pay either.

Honest caveats. FIN was the holdout for the dev-tuned search, and the minimax search then trained
on it too, so no untouched holdout remains. The rider family's fixed settings (10+ buyers, a wide
whale limit) were set after seeing that FIN's graduates had only 10 and 31 buyers, so the FIN
column is optimistic for every rider. The leave-one-out numbers are honest about the parameter
choice, but not about the choice of family. The offset windows overlap the others in time, so they
are not independent either.

## Kit grader

`node cli/makefun.mjs grade-local --kit . --bot <repo> --driver docker --stress 10`.

Shipped, pass 2 with the review fixes, at commit c41d412; regraded at 2524083 (qualifier-sell fee reserve) with an identical result (the dev window is 24 h):

```
status     finished; two executions, action logs identical; L1 regrade reproduced byte for byte
net PnL    -0.796019732 SOL  (90% interval -1.4831 .. -0.2373 SOL)
trading    68 fills over 22 coins, 28 round trips, max drawdown 0.1025, 0 rejected, 2 failed
fees       0.0977 SOL curve + 0.0074 SOL tx; at 2x fees -0.6520 SOL
guardrails met (22 coins hold a round trip of at least 0.01 SOL; drawdown ok)
stress     10 block surrogates: median -0.99, p10 -1.07, p90 +1.44 SOL; 7 of 10 lost (won: +3.41, +1.44, +1.02)
eligible   ranked yes, prize no (below_hold_cash)
```

Two orders failed (the 2% failed-tx draw); the guardrail still held.

Pass 2 before the review fixes, at commit 08a9143:

```
status     finished; two executions, action logs identical; L1 regrade reproduced byte for byte
net PnL    -0.765769420 SOL  (90% interval -1.4288 .. -0.2065 SOL)
trading    63 fills over 22 coins, 27 round trips, max drawdown 0.0972, 0 rejected, 0 failed
fees       0.0704 SOL curve + 0.0066 SOL tx
guardrails met (22 coins hold a round trip of at least 0.01 SOL; drawdown ok)
stress     10 block surrogates: median -0.72, p10 -1.55, p90 +1.02 SOL; 8 of 10 lost (two won: +2.82, +1.02)
eligible   ranked yes, prize no (below_hold_cash)
```

Why about −0.8 on the 24 h dev window (both commits): the rider lost its 10% halt budget in the first hours (the same
loss as the h0 window), so it was already stopped when dev's two organic graduations came (h12,
h18). The final is one 6 h window with one halt budget; there the rider is live from the start,
as in the per-window table. The stress copies (3 of 10 positive at c41d412, 2 of 10 at 08a9143) agree with "about 2 in 8".

Pass 1, the floor alone, at commit 650627e:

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
node tools/backtest.ts $H $K <past-final-kit or -> ['{"rider":false}']
node tools/sweep.ts $H $K <past-final-kit> 100 1
node tools/heldout.ts $H $K <past-final-kit>          # floor vs riders, leave one window out
node $K/cli/makefun.mjs grade-local --kit $K --bot . --driver docker --stress 10
```

MIT licensed (`LICENSE`).
