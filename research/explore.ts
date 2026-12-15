// Research: profile the dev dataset (24 h of sampled pump.fun curves) by 6-hour window.
// Usage: node research/explore.ts <kit-dir>
// Prints, per window: coins created, coins traded, coins that completed (graduated), and for each
// real-SOL-reserve threshold the share of coins that crossed it and then completed.
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const kit = process.argv[2];
if (!kit) throw new Error('usage: node research/explore.ts <kit-dir>');
const dir = join(kit, 'dataset', 'events');
const events: any[] = [];
for (const f of readdirSync(dir).sort()) {
  for (const line of gunzipSync(readFileSync(join(dir, f))).toString('utf8').split('\n')) if (line) events.push(JSON.parse(line));
}
const first = events[0].slot;
const last = events[events.length - 1].slot;
const WINDOWS = 4;
const span = Math.ceil((last - first + 1) / WINDOWS);
console.log(`events ${events.length}, slots ${first}..${last}, window ${span} slots`);

interface Coin { created: number | null; firstSlot: number; maxReal: number; completed: number | null; crossed: Map<number, number>; trades: number }
const THRESHOLDS = [1, 2, 5, 10, 20, 30, 40, 50, 60, 70, 75, 80];
const coins = new Map<string, Coin>();
for (const e of events) {
  let c = coins.get(e.mint);
  if (!c) { c = { created: null, firstSlot: e.slot, maxReal: 0, completed: null, crossed: new Map(), trades: 0 }; coins.set(e.mint, c); }
  if (e.event === 'CreateEvent') c.created = e.slot;
  else if (e.event === 'CompleteEvent') c.completed = e.slot;
  else if (e.event === 'TradeEvent') {
    c.trades++;
    const real = Number(BigInt(e.real_quote_reserves)) / 1e9;
    if (real > c.maxReal) c.maxReal = real;
    for (const t of THRESHOLDS) if (real >= t && !c.crossed.has(t)) c.crossed.set(t, e.slot);
  }
}
for (let w = 0; w < WINDOWS; w++) {
  const lo = first + w * span, hi = lo + span;
  const inW = [...coins.values()].filter((c) => c.firstSlot >= lo && c.firstSlot < hi);
  const created = inW.filter((c) => c.created !== null).length;
  const completed = inW.filter((c) => c.completed !== null).length;
  const parts = THRESHOLDS.map((t) => {
    const crossed = inW.filter((c) => c.created !== null && c.crossed.has(t));
    const done = crossed.filter((c) => c.completed !== null).length;
    return `${t}:${crossed.length}/${done}`;
  });
  console.log(`w${w} created ${created} completed ${completed} | crossed/completed ${parts.join(' ')}`);
}
const all = [...coins.values()].filter((c) => c.created !== null);
console.log(`all created ${all.length}, completed ${all.filter((c) => c.completed !== null).length}, no-create coins ${coins.size - all.length}`);
