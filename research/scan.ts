// Research: scan simple entry triggers and exits on the dev data, per 6-hour window.
// Usage: node research/scan.ts <kit-dir> [family]
// Each coin is a list of post-trade ticks. A trigger fires on a trade; the buy fills at the coin's
// reserves 2 slots later. Exits: take profit, stop loss, max hold (slots), completion (sell at the
// final trade) or the window's end. One position per coin at a time; no cap on concurrent coins
// (the bot's 5-slot cap is applied later, in the real engine). Returns per unit stake, after 1.25%
// curve fees each way; tx fees are counted per trade at a 0.05 SOL stake.
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const kit = process.argv[2];
const family = process.argv[3] ?? 'all';
if (!kit) throw new Error('usage: node research/scan.ts <kit-dir> [family]');
const dir = join(kit, 'dataset', 'events');
const events: any[] = [];
for (const f of readdirSync(dir).sort()) {
  for (const line of gunzipSync(readFileSync(join(dir, f))).toString('utf8').split('\n')) if (line) events.push(JSON.parse(line));
}
const first = events[0].slot;
const last = events[events.length - 1].slot;
export const WINDOWS = 4;
const span = Math.ceil((last - first + 1) / WINDOWS);
const FEE = 0.0125;
const TX = 0.000105 / 0.05; // tx fee per trade as a share of a 0.05 SOL stake

interface Tick { slot: number; real: number; price: number; buy: boolean; sol: number; user: string }
interface Coin { mint: string; created: number; complete: number | null; ticks: Tick[] }
const coins = new Map<string, Coin>();
for (const e of events) {
  if (e.event === 'CreateEvent') coins.set(e.mint, { mint: e.mint, created: e.slot, complete: null, ticks: [] });
  const c = coins.get(e.mint);
  if (!c) continue;
  if (e.event === 'CompleteEvent') c.complete = e.slot;
  else if (e.event === 'TradeEvent') {
    c.ticks.push({
      slot: e.slot,
      real: Number(BigInt(e.real_quote_reserves)) / 1e9,
      price: Number(BigInt(e.virtual_quote_reserves)) / Number(BigInt(e.virtual_token_reserves)),
      buy: e.is_buy,
      sol: Number(BigInt(e.sol_amount)) / 1e9,
      user: e.user,
    });
  }
}

function lastAt(t: Tick[], slot: number): number {
  let lo = 0, hi = t.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid].slot <= slot) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

export type Trigger = (c: Coin, i: number) => boolean;
export interface Exit { tp: number; sl: number; hold: number }

function run(trigger: Trigger, exit: Exit): number[][] {
  const per: number[][] = Array.from({ length: WINDOWS }, () => []);
  for (const c of coins.values()) {
    const t = c.ticks;
    let busyUntil = -1;
    for (let i = 0; i < t.length; i++) {
      if (t[i].slot <= busyUntil) continue;
      if (c.complete !== null && t[i].slot + 2 >= c.complete) break;
      if (!trigger(c, i)) continue;
      const w = Math.floor((t[i].slot - first) / span);
      const end = first + (w + 1) * span - 1;
      const ei = lastAt(t, t[i].slot + 2);
      const entry = t[ei].price;
      let exitPrice = -1, exitSlot = end;
      for (let j = ei + 1; j < t.length; j++) {
        const s = t[j].slot;
        if (s > end) break;
        const r = t[j].price / entry;
        const timeUp = s - t[ei].slot >= exit.hold;
        if (r >= 1 + exit.tp || r <= 1 - exit.sl || timeUp) {
          const k = lastAt(t, s + 2);
          exitPrice = t[k].price; exitSlot = s + 2;
          break;
        }
      }
      if (exitPrice < 0) {
        if (c.complete !== null && c.complete <= end) { exitPrice = t[t.length - 1].price; exitSlot = c.complete; }
        else { exitPrice = t[Math.max(lastAt(t, end), 0)].price; exitSlot = end; }
      }
      per[w].push((exitPrice / entry) * (1 - FEE) * (1 - FEE) - 1 - 2 * TX);
      busyUntil = exitSlot;
    }
  }
  return per;
}

/** Net SOL bought in the slots (s - w, s] up to tick i, and distinct buyers there. */
function flow(t: Tick[], i: number, w: number): { net: number; buyers: number; sells: number } {
  let net = 0, sells = 0;
  const buyers = new Set<string>();
  for (let j = i; j >= 0 && t[j].slot > t[i].slot - w; j--) {
    net += t[j].buy ? t[j].sol : -t[j].sol;
    if (t[j].buy) buyers.add(t[j].user); else sells++;
  }
  return { net, buyers: buyers.size, sells };
}

const results: { name: string; train: number; test: number; n: number[]; sums: number[] }[] = [];
function trial(name: string, trigger: Trigger, exit: Exit) {
  const per = run(trigger, exit);
  const sums = per.map((p) => p.reduce((a, b) => a + b, 0));
  const n = per.map((p) => p.length);
  const trainN = n[0] + n[1] + n[2];
  const train = trainN ? (sums[0] + sums[1] + sums[2]) / trainN : 0;
  const test = n[3] ? sums[3] / n[3] : 0;
  results.push({ name: `${name} tp=${exit.tp} sl=${exit.sl} hold=${exit.hold}`, train, test, n, sums });
}

const EXITS: Exit[] = [];
for (const tp of [0.1, 0.25, 0.5, 1]) for (const sl of [0.1, 0.2, 0.35]) for (const hold of [150, 600, 3000]) EXITS.push({ tp, sl, hold });

if (family === 'all' || family === 'momentum') {
  for (const W of [10, 50, 150]) for (const D of [1, 3, 6]) for (const lo of [2, 10, 30]) {
    const hi = lo === 2 ? 10 : lo === 10 ? 30 : 75;
    for (const ex of EXITS) trial(`mom W=${W} D=${D} real=${lo}-${hi}`, (c, i) => {
      const r = c.ticks[i].real;
      return r >= lo && r < hi && flow(c.ticks, i, W).net >= D;
    }, ex);
  }
}
if (family === 'all' || family === 'dip') {
  for (const drop of [0.2, 0.35, 0.5]) for (const lo of [3, 10, 25]) for (const ex of EXITS) {
    trial(`dip drop=${drop} minPeakReal=${lo}`, (c, i) => {
      const t = c.ticks;
      let peak = 0, peakReal = 0;
      for (let j = i; j >= 0 && t[j].slot > t[i].slot - 600; j--) if (t[j].price > peak) { peak = t[j].price; peakReal = t[j].real; }
      return peakReal >= lo && t[i].price <= peak * (1 - drop) && !t[i].buy;
    }, ex);
  }
}
if (family === 'all' || family === 'early') {
  for (const age of [20, 100, 400]) for (const R of [2, 5, 10]) for (const B of [3, 6, 12]) for (const ex of EXITS) {
    trial(`early age<${age} real>=${R} buyers>=${B}`, (c, i) => {
      const t = c.ticks;
      if (t[i].slot - c.created > age || t[i].real < R) return false;
      return flow(t, i, age + 1).buyers >= B;
    }, ex);
  }
}

results.sort((a, b) => b.train - a.train);
const fmt = (r: (typeof results)[number]) =>
  `${r.train.toFixed(3).padStart(7)} test=${r.test.toFixed(3).padStart(7)} n=${r.n.join('/')} sums=${r.sums.map((s) => s.toFixed(2)).join('/')} ${r.name}`;
console.log(`trials ${results.length}; top by train mean (w0-w2), with test (w3):`);
for (const r of results.slice(0, 25)) console.log(fmt(r));
const consistent = results.filter((r) => r.sums.every((s) => s > 0) && r.n.every((k) => k >= 5));
console.log(`\npositive in every window (n>=5 each): ${consistent.length}`);
for (const r of consistent.slice(0, 15)) console.log(fmt(r));
