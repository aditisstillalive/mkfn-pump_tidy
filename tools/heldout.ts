// Held-out comparison of the floor against bounded riders (leave one window out).
//
// Windows: the four disjoint 6 h dev slices (h0, h6, h12, h18) and FIN, a real past final window.
// For each window W, the rider config is chosen on the other four (best mean PnL) and then scored on
// W, which it never saw. The floor (rider off) has no rider parameters, so it is scored as is.
//
// Usage: node tools/heldout.ts <harness-src-dir> <kit-dir> <past-final-kit> [shard/of]
// With a shard (e.g. 1/4) it only prints grid rows (for running in parallel); merge them with
// `node tools/heldout.ts --merge <rows-file>...`.

import { readFileSync } from 'node:fs';
import { loadHarness, loadEvents, slices, sampleOf, wholeKit, runSlice, type WindowResult } from './backtest.ts';
import { PARAMS } from '../main.ts';
import type { Params } from '../src/strategy.ts';

/** The bounded rider family: one broad-crowd entry recipe, sized and halted at a few levels. */
const BASE: Partial<Params> = {
  rider: true,
  minBuyers: 10,
  minFlow: 1,
  maxWhaleShare: 0.6,
  maxCreatorExit: 1.01,
  probeSol: 0.05,
  addStepReal: 2,
  stopLoss: 0.4,
  staleSlots: 4_000,
  bankMult: 100,
  holdReal: 70,
};

export function grid(): { key: string; p: Partial<Params> }[] {
  const out: { key: string; p: Partial<Params> }[] = [];
  for (const E of [25, 35, 45])
    for (const share of [0.05, 0.1, 0.15])
      for (const drop of [0.15, 0.3])
        for (const halt of [0.1, 0.2])
          out.push({
            key: `E${E}/s${share}/d${drop}/h${halt}`,
            p: { ...BASE, entryMinReal: E, entryMaxReal: E + 15, maxCoinShare: share, dropFromHigh: drop, haltDrawdown: halt },
          });
  return out;
}

interface Row {
  key: string;
  rs: Record<string, number>;
  dd: number;
  coins: number;
}

function leaveOneOut(rows: Row[], names: string[]): void {
  const floor = rows.find((r) => r.key === 'floor')!;
  const riders = rows.filter((r) => r.key !== 'floor');
  const mean = (r: Row, ws: string[]) => ws.reduce((a, w) => a + r.rs[w]!, 0) / ws.length;
  console.log('held-out  floor     rider   (config chosen on the other four)');
  let fsum = 0;
  let rsum = 0;
  for (const w of names) {
    const train = names.filter((x) => x !== w);
    const best = riders.reduce((a, b) => (mean(b, train) > mean(a, train) ? b : a));
    fsum += floor.rs[w]!;
    rsum += best.rs[w]!;
    console.log(`${w.padEnd(8)} ${floor.rs[w]!.toFixed(3).padStart(7)}  ${best.rs[w]!.toFixed(3).padStart(7)}   ${best.key}`);
  }
  console.log(`mean     ${(fsum / names.length).toFixed(3).padStart(7)}  ${(rsum / names.length).toFixed(3).padStart(7)}`);
  const all = riders.flatMap((r) => names.map((w) => r.rs[w]!));
  const share = (x: number) => all.filter((v) => v > x).length / all.length;
  console.log(`all ${riders.length} riders x ${names.length} windows: >+0.5 ${(100 * share(0.5)).toFixed(0)}%, >0 ${(100 * share(0)).toFixed(0)}%, worst ${Math.min(...all).toFixed(2)}, max drawdown ${Math.max(...riders.map((r) => r.dd)).toFixed(3)}, min coins ${Math.min(...rows.map((r) => r.coins))}`);
  const byMean = [...riders].sort((a, b) => mean(b, names) - mean(a, names));
  console.log('top configs by mean over all five (in-sample, for reference):');
  for (const r of byMean.slice(0, 5)) console.log(`  ${r.key.padEnd(24)} ${names.map((w) => `${w}:${r.rs[w]!.toFixed(2)}`).join(' ')}  mean ${mean(r, names).toFixed(3)}`);
}

if (process.argv[2] === '--merge') {
  const rows: Row[] = process.argv.slice(3).flatMap((f) =>
    readFileSync(f, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as Row),
  );
  leaveOneOut(rows, Object.keys(rows[0]!.rs));
} else {
  const [harnessDir, kit, fin, shard] = process.argv.slice(2);
  if (!harnessDir || !kit || !fin) throw new Error('usage: node tools/heldout.ts <harness-src-dir> <kit-dir> <past-final-kit> [shard/of]');
  const [i, n] = shard ? shard.split('/').map(Number) : [1, 1];
  const h = await loadHarness(harnessDir);
  const windows = [...slices(loadEvents(kit), 6, 6, sampleOf(kit)), wholeKit(fin, 'FIN')];
  const configs = [{ key: 'floor', p: { rider: false } as Partial<Params> }, ...grid()].filter((_, k) => k % n! === i! - 1);
  const rows: Row[] = [];
  for (const c of configs) {
    const rs: WindowResult[] = windows.map((w) => runSlice(h, w, { ...PARAMS, ...c.p }));
    const row: Row = {
      key: c.key,
      rs: Object.fromEntries(rs.map((r) => [r.name, r.pnl])),
      dd: Math.max(...rs.map((r) => r.drawdown)),
      coins: Math.min(...rs.map((r) => r.counted)),
    };
    rows.push(row);
    console.log(JSON.stringify(row));
  }
  if (!shard) leaveOneOut(rows, windows.map((w) => w.name));
}
