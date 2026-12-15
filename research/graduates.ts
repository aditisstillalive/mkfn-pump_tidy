// Research: how organic graduates (coins that complete well after their launch slot) travel to
// completion, against coins that reach the same reserve and die.
// Usage: node research/graduates.ts <kit-dir>
// For each coin crossing a real-SOL level L: slots to cross, distinct buyers at the crossing, then
// the deepest price drawdown from the running high before completion (graduates) or the end.
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const kit = process.argv[2];
if (!kit) throw new Error('usage: node research/graduates.ts <kit-dir>');
const dir = join(kit, 'dataset', 'events');
const events: any[] = [];
for (const f of readdirSync(dir).sort()) {
  for (const line of gunzipSync(readFileSync(join(dir, f))).toString('utf8').split('\n')) if (line) events.push(JSON.parse(line));
}
interface T { slot: number; real: number; price: number; user: string; buy: boolean; sol: number }
const coins = new Map<string, { created: number; creator: string; complete: number | null; t: T[] }>();
for (const e of events) {
  if (e.event === 'CreateEvent') coins.set(e.mint, { created: e.slot, creator: e.creator, complete: null, t: [] });
  const c = coins.get(e.mint);
  if (!c) continue;
  if (e.event === 'CompleteEvent') c.complete = e.slot;
  if (e.event === 'TradeEvent')
    c.t.push({ slot: e.slot, real: Number(e.real_quote_reserves) / 1e9, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), user: e.user, buy: e.is_buy, sol: Number(e.sol_amount) / 1e9 });
}

for (const L of [3, 6, 10, 20]) {
  const rows: string[] = [];
  let grads = 0, dead = 0;
  const stat = { g: [] as number[][], d: [] as number[][] };
  for (const [mint, c] of coins) {
    const i = c.t.findIndex((x) => x.real >= L);
    if (i < 0) continue;
    if (c.complete !== null && c.complete - c.t[i].slot < 10) continue; // launch bundles: untradeable
    const buyers = new Set(c.t.slice(0, i + 1).filter((x) => x.buy).map((x) => x.user)).size;
    const age = c.t[i].slot - c.created;
    let high = c.t[i].price, dd = 0;
    for (const x of c.t.slice(i)) {
      if (c.complete !== null && x.slot >= c.complete) break;
      high = Math.max(high, x.price);
      dd = Math.max(dd, 1 - x.price / high);
    }
    const fin = c.t[c.t.length - 1].price / c.t[i].price;
    const row = [buyers, age, dd, fin];
    if (c.complete !== null) { grads++; stat.g.push(row); rows.push(`  GRAD ${mint.slice(0, 6)} buyers=${buyers} age=${age} maxDD=${dd.toFixed(2)} x${fin.toFixed(1)} slotsToComplete=${c.complete - c.t[i].slot}`); }
    else { dead++; stat.d.push(row); }
  }
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
  const col = (rs: number[][], k: number) => rs.map((r) => r[k]);
  console.log(`L=${L}: graduates ${grads}, others ${dead}; median buyers g=${med(col(stat.g, 0))} d=${med(col(stat.d, 0))}; median age g=${med(col(stat.g, 1))} d=${med(col(stat.d, 1))}; median final/entry d=${med(col(stat.d, 3)).toFixed(2)}`);
  if (L === 6) console.log(rows.join('\n'));
}
