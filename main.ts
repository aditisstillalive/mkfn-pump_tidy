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
 * The shipped configuration: the qualifier sleeve alone (rider off). Every rider setting searched
 * lost more in its worst 6-hour window than this floor does, and dev-tuned riders lost on a real
 * past final window (README: method and numbers). The rider values below are its documented
 * opt-in setting, used only when `rider` is true.
 */
export const PARAMS: Params = {
  rider: false,
  entryMinReal: 20,
  entryMaxReal: 60,
  minBuyers: 25,
  flowSlots: 150,
  minFlow: 1,
  maxBelowPeak: 0.2,
  maxWhaleShare: 0.4,
  maxCreatorExit: 0.8,
  probeSol: 0.1,
  maxCoinShare: 0.15,
  addStepReal: 3,
  dropFromHigh: 0.15,
  stopLoss: 0.3,
  staleSlots: 3_000,
  bankMult: 3,
  bankShare: 0.3,
  holdReal: 70,
  buySlippageBps: 2_000,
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
