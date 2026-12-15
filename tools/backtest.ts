// Backtester: runs the bot in-process against the kit harness's own ReplayEngine on 6-hour slices of
// the dev dataset, the length of the final window. A slice starts with no coin known, as the final
// window does: coins created before it get no CreateEvent there and cannot be traded.
//
// Usage: node tools/backtest.ts <harness-src-dir> <kit-dir> ['{"param":value,...}']
// <harness-src-dir> is harness/harness-src.tar.gz unpacked, with zod installed beside it.
// Not part of the entry: the grader runs main.ts only.

import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BotState, type Batch, type Hello } from '../vendor/makefun-bot.ts';
import { createBot, type Params } from '../src/strategy.ts';
import { PARAMS } from '../main.ts';

export interface WindowResult {
  name: string;
  pnl: number;
  drawdown: number;
  counted: number;
  fills: number;
  best3: number;
}

export interface Harness {
  ReplayEngine: any;
  makeHello: (p: any) => any;
  maxDrawdown9: (e: bigint[]) => bigint;
  countedRoundTrips: (t: any[], min: bigint) => { counted: number; counted_mints: number };
}

export async function loadHarness(dir: string): Promise<Harness> {
  const at = (f: string) => pathToFileURL(resolve(dir, f)).href;
  const engine = await import(at('sim/engine.ts'));
  const params = await import(at('sim/params.ts'));
  const metrics = await import(at('sim/metrics.ts'));
  return { ReplayEngine: engine.ReplayEngine, makeHello: params.makeHello, maxDrawdown9: metrics.maxDrawdown9, countedRoundTrips: metrics.countedRoundTrips };
}

export function loadEvents(kit: string): any[] {
  const dir = join(kit, 'dataset', 'events');
  const out: any[] = [];
  for (const f of readdirSync(dir).sort()) {
    for (const line of gunzipSync(readFileSync(join(dir, f))).toString('utf8').split('\n')) if (line) out.push(JSON.parse(line));
  }
  return out;
}

/** Slices of `hours` hours (by block time) starting every `stepHours` hours. */
export interface Slice {
  name: string;
  events: any[];
  endSlot: number;
  /** The dataset's universe sample rule (the hello must carry the one the data was drawn with). */
  sample: { hash: string; modulus: number; residue: number };
}

/** A kit's universe sample rule, from its dataset manifest. */
export function sampleOf(kit: string): Slice['sample'] {
  return JSON.parse(readFileSync(join(kit, 'dataset', 'manifest.json'), 'utf8')).universe.sample;
}

/** A whole kit dataset as one window (the past final window kept as a holdout). */
export function wholeKit(kit: string, name: string): Slice {
  const events = loadEvents(kit);
  return { name, events, endSlot: events[events.length - 1].slot, sample: sampleOf(kit) };
}

export function slices(events: any[], hours: number, stepHours: number, sample: Slice['sample']): Slice[] {
  const t0 = events[0].block_time as number;
  const t1 = events[events.length - 1].block_time as number;
  const out: Slice[] = [];
  for (let start = t0; start + hours * 3600 <= t1 + 60; start += stepHours * 3600) {
    const end = start + hours * 3600;
    const part = events.filter((e) => e.block_time >= start && e.block_time < end);
    if (part.length === 0) continue;
    out.push({ name: `h${Math.round((start - t0) / 3600)}`, events: part, endSlot: part[part.length - 1].slot, sample });
  }
  return out;
}

export function runSlice(h: Harness, slice: Slice, params: Params, seed = '7'): WindowResult {
  const hello: Hello = h.makeHello({
    seed,
    sample: slice.sample,
    fees: { priority_fee_lamports: '100000', failed_tx_bps: 200 },
  });
  const engine = new h.ReplayEngine({ sha256: '0'.repeat(64), events: slice.events, end_slot: slice.endSlot }, hello, { schemaCheck: false });
  const state = new BotState(JSON.parse(JSON.stringify(hello)));
  const bot = createBot(params);
  for (let batch: Batch | null; (batch = engine.nextBatch()) !== null; ) {
    const b = JSON.parse(JSON.stringify(batch)) as Batch;
    state.applyBatch(b);
    const orders = state.toOrders(bot.onBatch(state, b));
    state.recordOrders(orders);
    engine.submit({ type: 'reply', seq: b.seq, orders });
  }
  const { run } = engine.finish();
  if (run.aborted) throw new Error(`aborted: ${run.aborted}`);
  const pnl = Number(BigInt(run.final_account.cash_lamports) - BigInt(run.start_lamports)) / 1e9;
  const dd = Number(h.maxDrawdown9(run.equity.map((e: any) => BigInt(e.equity_lamports)))) / 1e9;
  const rt = h.countedRoundTrips(run.round_trips, 10_000_000n);
  const per = run.per_token.map((t: any) => Number(BigInt(t.realized_pnl_lamports)) / 1e9).sort((a: number, b: number) => b - a);
  const best3 = per.slice(0, 3).reduce((a: number, b: number) => a + Math.max(b, 0), 0);
  const fills = run.resolutions.filter((r: any) => r.status === 'filled' && !String(r.client_id).startsWith('_')).length;
  return { name: slice.name, pnl, drawdown: dd, counted: rt.counted_mints, fills, best3 };
}

export function fmt(r: WindowResult): string {
  return `${r.name.padEnd(4)} pnl ${r.pnl.toFixed(3).padStart(8)}  dd ${r.drawdown.toFixed(3)}  coins ${String(r.counted).padStart(3)}  fills ${String(r.fills).padStart(4)}  best3 ${r.best3.toFixed(2)}`;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  const [harnessDir, kit, holdout, override] = process.argv.slice(2);
  if (!harnessDir || !kit) throw new Error('usage: node tools/backtest.ts <harness-src-dir> <kit-dir> <holdout-final-kit|-> [params-json]');
  const h = await loadHarness(harnessDir);
  const params: Params = { ...PARAMS, ...(override ? JSON.parse(override) : {}) };
  const events = loadEvents(kit);
  let total = 0;
  const rs: WindowResult[] = [];
  const windows = slices(events, 6, 6, sampleOf(kit));
  if (holdout && holdout !== '-') windows.push(wholeKit(holdout, 'FIN'));
  for (const s of windows) {
    const r = runSlice(h, s, params);
    rs.push(r);
    total += r.pnl;
    console.log(fmt(r));
  }
  const ok = rs.filter((r) => r.counted >= 20 && r.drawdown <= 0.5).length;
  console.log(`total ${total.toFixed(3)} SOL over ${rs.length} windows; ${ok} meet the guardrails`);
}
