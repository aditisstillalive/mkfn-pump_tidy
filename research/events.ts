// Research: event study of the "graduation ride" on the dev data, per 6-hour window.
// Usage: node research/events.ts <kit-dir>
// Entry: the first trade that lifts a coin's real SOL reserve to >= T; the fill is modelled at the
// coin's reserves 2 slots later (latency). Exit: the CompleteEvent (sell at the last trade's
// reserves), a stop when the reserve falls to T * (1 - stop), or the window's end. Returns are per
// unit of SOL, after 1.25% curve fees each way, ignoring our own price impact (sized small here).
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const kit = process.argv[2];
if (!kit) throw new Error('usage: node research/events.ts <kit-dir>');
const dir = join(kit, 'dataset', 'events');
const events: any[] = [];
for (const f of readdirSync(dir).sort()) {
  for (const line of gunzipSync(readFileSync(join(dir, f))).toString('utf8').split('\n')) if (line) events.push(JSON.parse(line));
}
const first = events[0].slot;
const last = events[events.length - 1].slot;
const WINDOWS = 4;
const span = Math.ceil((last - first + 1) / WINDOWS);
const FEE = 0.0125;

interface Tick { slot: number; real: number; price: number }
const ticks = new Map<string, Tick[]>();
const completed = new Map<string, number>();
const created = new Set<string>();
for (const e of events) {
  if (e.event === 'CreateEvent') created.add(e.mint);
  else if (e.event === 'CompleteEvent') completed.set(e.mint, e.slot);
  else if (e.event === 'TradeEvent' && created.has(e.mint)) {
    const vq = Number(BigInt(e.virtual_quote_reserves));
    const vt = Number(BigInt(e.virtual_token_reserves));
    let list = ticks.get(e.mint);
    if (!list) ticks.set(e.mint, (list = []));
    list.push({ slot: e.slot, real: Number(BigInt(e.real_quote_reserves)) / 1e9, price: vq / vt });
  }
}

/** The last tick at or before slot (the reserves a fill at that slot meets). */
function at(list: Tick[], slot: number): Tick {
  let lo = 0, hi = list.length - 1, best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].slot <= slot) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return list[best];
}

function study(T: number, stop: number) {
  const out: string[] = [];
  let total = 0, n = 0;
  for (let w = 0; w < WINDOWS; w++) {
    const lo = first + w * span, hi = Math.min(lo + span - 1, last);
    let sum = 0, cnt = 0, wins = 0;
    for (const [mint, list] of ticks) {
      const i = list.findIndex((t) => t.real >= T);
      if (i < 0 || list[i].slot < lo || list[i].slot > hi) continue;
      if (completed.has(mint) && completed.get(mint)! <= list[i].slot + 2) continue; // too late to buy
      const entry = at(list, list[i].slot + 2);
      let exitPrice = 0;
      const comp = completed.get(mint);
      let j = i + 1;
      for (; j < list.length; j++) {
        const t = list[j];
        if (t.slot > hi) break;
        if (comp !== undefined && t.slot >= comp) break;
        if (stop > 0 && t.real < T * (1 - stop)) { exitPrice = at(list, t.slot + 2).price; break; }
      }
      if (exitPrice === 0) {
        if (comp !== undefined && comp <= hi) exitPrice = at(list, comp).price;
        else exitPrice = at(list, hi).price;
      }
      const r = (exitPrice / entry.price) * (1 - FEE) * (1 - FEE) - 1;
      sum += r; cnt++; if (r > 0) wins++;
    }
    total += sum; n += cnt;
    out.push(`w${w} n=${String(cnt).padStart(2)} win=${String(wins).padStart(2)} sum=${sum.toFixed(2).padStart(6)}`);
  }
  console.log(`T=${String(T).padStart(2)} stop=${stop.toFixed(2)} | ${out.join(' | ')} | all n=${n} mean=${(total / Math.max(n, 1)).toFixed(3)}`);
}

for (const T of [20, 30, 40, 50, 60, 70]) for (const stop of [0, 0.1, 0.2, 0.3]) study(T, stop);
