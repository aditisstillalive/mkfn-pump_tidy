// Research: which crowd features at a coin's first crossing of L SOL real reserve predict a
// "3x before 0.6x" outcome (entry 2 slots after the crossing). Break-even hit rate with 2.5% fees is
// about 18%. Each feature is split at its median over all coins; the hit rate of each half is shown
// per window (dev h0, h6, h12, h18 and the past final FIN), so only relations that hold everywhere count.
// Usage: node research/features.ts <kit-dir> <final-kit-dir> [L]
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const [kit, fin, Larg] = process.argv.slice(2);
const L = Number(Larg ?? 5);
function load(k: string): any[] {
  const out: any[] = [];
  const dir = join(k, 'dataset', 'events');
  for (const f of readdirSync(dir).sort()) for (const l of gunzipSync(readFileSync(join(dir, f))).toString().split('\n')) if (l) out.push(JSON.parse(l));
  return out;
}

interface Row { win: string; f: Record<string, number>; hit: boolean; resolved: boolean }
function rows(events: any[], win: (e: any) => string): Row[] {
  const out: Row[] = [];
  const coins = new Map<string, any>();
  for (const e of events) {
    if (e.event === 'CreateEvent') coins.set(e.mint, { c: e, t: [] as any[], done: null as number | null });
    const c = coins.get(e.mint);
    if (!c) continue;
    if (e.event === 'TradeEvent') c.t.push(e);
    if (e.event === 'CompleteEvent') c.done = e.slot;
  }
  for (const c of coins.values()) {
    const t = c.t;
    const i = t.findIndex((x: any) => Number(x.real_quote_reserves) / 1e9 >= L);
    if (i < 0) continue;
    const slot = t[i].slot;
    if (c.done !== null && c.done - slot < 10) continue;
    const before = t.slice(0, i + 1);
    const buys = before.filter((x: any) => x.is_buy);
    const sol = (x: any) => Number(x.sol_amount) / 1e9;
    const bought = buys.reduce((a: number, x: any) => a + sol(x), 0);
    const sold = before.filter((x: any) => !x.is_buy).reduce((a: number, x: any) => a + sol(x), 0);
    const creatorBuy = buys.filter((x: any) => x.user === c.c.creator).reduce((a: number, x: any) => a + sol(x), 0);
    const recent = before.filter((x: any) => x.slot > slot - 150);
    const f = {
      buyers: new Set(buys.map((x: any) => x.user)).size,
      age: slot - c.c.slot,
      whale: bought > 0 ? Math.max(...buys.map(sol)) / bought : 1,
      sellShare: sold / Math.max(bought, 1e-9),
      creatorShare: creatorBuy / Math.max(bought, 1e-9),
      trades: before.length,
      recentTrades: recent.length,
      avgBuy: bought / Math.max(buys.length, 1),
    };
    const price = (x: any) => Number(x.virtual_quote_reserves) / Number(x.virtual_token_reserves);
    let k = i;
    while (k + 1 < t.length && t[k + 1].slot <= slot + 2) k++;
    const entry = price(t[k]);
    let hit = false, resolved = false;
    for (let j = k + 1; j < t.length; j++) {
      const r = price(t[j]) / entry;
      if (r >= 3) { hit = true; resolved = true; break; }
      if (r <= 0.6) { resolved = true; break; }
    }
    if (c.done !== null) { hit = true; resolved = true; }
    out.push({ win: win(t[i]), f, hit, resolved });
  }
  return out;
}

const dev = load(kit);
const t0 = dev[0].block_time;
const all = [...rows(dev, (e) => `h${Math.floor((e.block_time - t0) / 21600) * 6}`), ...rows(load(fin), () => 'FIN')];
const wins = ['h0', 'h6', 'h12', 'h18', 'FIN'];
const rate = (rs: Row[]) => (rs.length ? `${((100 * rs.filter((r) => r.hit).length) / rs.length).toFixed(0)}%/${rs.length}` : '-');
console.log(`L=${L}: coins ${all.length}; base hit rate ${wins.map((w) => `${w} ${rate(all.filter((r) => r.win === w))}`).join('  ')}`);
for (const key of Object.keys(all[0].f)) {
  const vals = all.map((r) => r.f[key]).sort((a, b) => a - b);
  for (const q of [0.5, 0.8]) {
    const cut = vals[Math.floor(vals.length * q)];
    const hi = all.filter((r) => r.f[key] > cut);
    const lo = all.filter((r) => r.f[key] <= cut);
    console.log(`${key.padEnd(13)} > ${cut.toFixed(3).padStart(9)} (q${q}): ${wins.map((w) => rate(hi.filter((r) => r.win === w)).padStart(8)).join(' ')} | <=: ${wins.map((w) => rate(lo.filter((r) => r.win === w)).padStart(8)).join(' ')}`);
  }
}
