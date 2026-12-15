// Parameter search: seeded random search around PARAMS, scored on the four non-overlapping 6-hour dev
// windows (h0, h6, h12, h18: train) and reported on a past competition's real final window (FIN: the
// holdout, never used to pick) and on the 3-hour-offset dev windows (h3, h9, h15: stability only).
//
// Usage: node tools/sweep.ts <harness-src-dir> <kit-dir> <final-kit-dir> <trials> <seed> [space-json]
// Not part of the entry.

import { resolve } from 'node:path';
import { loadHarness, loadEvents, slices, sampleOf, wholeKit, runSlice, type WindowResult } from './backtest.ts';
import { PARAMS } from '../main.ts';
import type { Params } from '../src/strategy.ts';

/** Ranges searched: [low, high] (uniform), or a list of choices. */
export const SPACE: Partial<Record<keyof Params, [number, number] | number[]>> = {
  entryMinReal: [5, 45],
  entryMaxReal: [30, 75],
  minBuyers: [5, 60],
  flowSlots: [40, 400],
  minFlow: [0, 5],
  maxBelowPeak: [0.05, 0.4],
  maxWhaleShare: [0.15, 1],
  maxCreatorExit: [0.2, 1.01],
  probeSol: [0.012, 0.3],
  maxCoinShare: [0.02, 0.3],
  addStepReal: [0.5, 10],
  dropFromHigh: [0.05, 0.4],
  stopLoss: [0.1, 0.6],
  staleSlots: [300, 8000],
  bankMult: [1.5, 8],
  bankShare: [0, 0.6],
  holdReal: [60, 86],
};

/** Mulberry32: a small seeded PRNG (research only; the bot itself uses no randomness). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const INT_KEYS = new Set<keyof Params>(['minBuyers', 'flowSlots', 'maxAgeSlots', 'staleSlots']);

function sample(r: () => number, space: typeof SPACE): Params {
  const p: any = { ...PARAMS };
  for (const [k, range] of Object.entries(space) as [keyof Params, [number, number] | number[]][]) {
    if (range.length === 2 && !Array.isArray((range as any)[2])) {
      const v = range[0] + r() * (range[1] - range[0]);
      p[k] = INT_KEYS.has(k) ? Math.round(v) : Math.round(v * 1000) / 1000;
    } else p[k] = range[Math.floor(r() * range.length)];
  }
  return p as Params;
}

/**
 * Train score: total PnL over the windows, a window missing the guardrails costing 5 SOL, and the
 * worst window counting half again, so a pick that bleeds when no coin runs is marked down.
 */
export function score(rs: WindowResult[]): number {
  const pnl = rs.map((r) => (r.counted >= 20 && r.drawdown <= 0.5 ? r.pnl : r.pnl - 5));
  return pnl.reduce((a, b) => a + b, 0) + 0.5 * Math.min(...pnl);
}

/** Minimax score: mean window PnL plus the worst window, guardrail misses costing 5 SOL. */
export function minimax(rs: WindowResult[]): number {
  const pnl = rs.map((r) => (r.counted >= 20 && r.drawdown <= 0.5 ? r.pnl : r.pnl - 5));
  return pnl.reduce((a, b) => a + b, 0) / pnl.length + Math.min(...pnl);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  const [harnessDir, kit, finalKit, trialsArg, seedArg, spaceArg] = process.argv.slice(2);
  const h = await loadHarness(harnessDir);
  const events = loadEvents(kit);
  const six = slices(events, 6, 3, sampleOf(kit));
  // Mode "all" (the minimax pass): every window trains, FIN included, so no holdout is left.
  const all = process.env.SWEEP_MODE === 'all';
  const train = all ? [...six, wholeKit(finalKit, 'FIN')] : six.filter((s) => ['h0', 'h6', 'h12', 'h18'].includes(s.name));
  const test = all ? [] : [wholeKit(finalKit, 'FIN')];
  const offset = all ? [] : six.filter((s) => ['h3', 'h9', 'h15'].includes(s.name));
  const space = spaceArg ? JSON.parse(spaceArg) : SPACE;
  const r = rng(Number(seedArg ?? 1));
  const trials = Number(trialsArg ?? 50);
  const rows: { s: number; p: Params; tr: WindowResult[] }[] = [];
  for (let i = 0; i < trials; i++) {
    const p = i === 0 ? { ...PARAMS } : sample(r, space);
    const tr = train.map((s) => runSlice(h, s, p));
    const s = all ? minimax(tr) : score(tr);
    rows.push({ s, p, tr });
    if (i % 10 === 9) process.stderr.write(`${i + 1} `);
  }
  rows.sort((a, b) => b.s - a.s);
  for (const row of rows.slice(0, 5)) {
    const te = test.map((s) => runSlice(h, s, row.p));
    const of = offset.map((s) => runSlice(h, s, row.p));
    const show = (rs: WindowResult[]) => rs.map((x) => `${x.name}:${x.pnl.toFixed(2)}/${x.counted}`).join(' ');
    console.log(`score ${row.s.toFixed(2)} | train ${show(row.tr)} | TEST ${show(te)} | offset ${show(of)}`);
    console.log(`  ${JSON.stringify(row.p)}`);
  }
}
