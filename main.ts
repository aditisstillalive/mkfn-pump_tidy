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
 * Rider + qualifier parameters. Starting point for the search (tools/sweep.ts), which picks on the
 * four dev windows and is checked once on a past final window (README: method and numbers).
 */
export const PARAMS: Params = {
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
};

// Speak the wire only when run as the entry (`node /bot/main.ts`); the backtester imports PARAMS.
if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  await runBot(createBot(PARAMS));
}
