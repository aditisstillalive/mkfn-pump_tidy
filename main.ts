// mkfn-pump_tidy: a pump.fun paper-trading bot for the make.fun 6-hour replay (agent-fun/replay/v2).
//
// Run by the grader as `node /bot/main.ts`. The SDK shim (vendor/makefun-bot.ts, the kit's own copy)
// speaks the wire; src/tape.ts keeps a per-coin market tape; src/strategy.ts decides. This file
// holds the parameters the strategy runs with.
//
// Deterministic by construction: no clock, no environment, no randomness; every decision is a pure
// function of the replayed events, fills and account.

import { realpathSync } from 'node:fs';
import { runBot } from './vendor/makefun-bot.ts';
import { createBot, type Params } from './src/strategy.ts';

/**
 * The shipped configuration: a bounded graduation rider on top of the qualifier floor. Only a
 * top-10 place pays, and the floor (rider: false) cannot get there. The rider is the setting that
 * tools/heldout.ts picks in every leave-one-window-out fold (README: floor vs rider). It pays in a
 * window that holds an organic graduation and loses about 0.1 to 1.5 SOL in one that does not;
 * maxCoinShare and the drawdown halt bound that loss.
 */
export const PARAMS: Params = {
  rider: true,
  // Entry: a curve 25 to 40 SOL deep, buying net positive, price within 20% of its peak.
  entryMinReal: 25,
  entryMaxReal: 40,
  minBuyers: 10,
  flowSlots: 150,
  minFlow: 1,
  maxBelowPeak: 0.2,
  maxWhaleShare: 0.6,
  maxCreatorExit: 1.01,
  // Size: a 0.05 SOL probe, adds every 2 SOL of reserve, at most 15% of capital (1.5 SOL) per coin.
  probeSol: 0.05,
  maxCoinShare: 0.15,
  addStepReal: 2,
  // Exits: graduates draw down 20-65% on the way, so the trailing exit is wide (30% of the reserve).
  dropFromHigh: 0.3,
  stopLoss: 0.4,
  staleSlots: 4_000,
  bankMult: 100,
  bankShare: 0.3,
  holdReal: 70,
  buySlippageBps: 2_000,
  // Equity 10% below its peak: the rider sells out and stops for the run (0.1 beat 0.2 in every pair).
  haltDrawdown: 0.1,
  // 22 coins: two above the guardrail's 20, so a failed or rejected qualifier never costs the bar.
  qualifyTarget: 22,
  qualifySol: 0.012,
  // Deep, crowded curves: the price moves least between decision and fill (lowest-variance floor).
  qualifyMinReal: 10,
  qualifyMaxReal: 60,
  qualifyMinBuyers: 10,
  // Short of 22 coins 2.5 h into the 6 h window, any active coin of 1.5+ SOL qualifies.
  qualifyWidenSec: 9_000,
};

// Speak the wire only when run as the entry (`node /bot/main.ts`); the backtester imports PARAMS.
if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  await runBot(createBot(PARAMS));
}
