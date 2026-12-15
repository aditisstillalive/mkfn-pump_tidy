// Research: the ceiling of the pyramid mechanics. The bot sees only coins that later complete
// (a look-ahead no real bot has), so its PnL is what perfect selection would earn with these
// sizing and exit rules, per 6-hour window.
// Usage: node research/oracle.ts <harness-src-dir> <kit-dir> ['{"param":value}']
import { loadHarness, loadEvents, slices, sampleOf, wholeKit, fmt } from '../tools/backtest.ts';
import { BotState, type Batch } from '../vendor/makefun-bot.ts';
import { createBot } from '../src/strategy.ts';
import { PARAMS } from '../main.ts';

const [harnessDir, kit, holdout, override] = process.argv.slice(2);
const h = await loadHarness(harnessDir);
const events = loadEvents(kit);
const params = { ...PARAMS, ...(override ? JSON.parse(override) : {}) };
for (const s of [...slices(events, 6, 6, sampleOf(kit)), wholeKit(holdout, 'FIN')]) {
  const grads = new Set(s.events.filter((e) => e.event === 'CompleteEvent').map((e) => e.mint));
  const hello = h.makeHello({ seed: '7', sample: s.sample, fees: { priority_fee_lamports: '100000', failed_tx_bps: 200 } });
  const engine = new h.ReplayEngine({ sha256: '0'.repeat(64), events: s.events, end_slot: s.endSlot }, hello, { schemaCheck: false });
  const state = new BotState(JSON.parse(JSON.stringify(hello)));
  const bot = createBot(params);
  for (let batch: Batch | null; (batch = engine.nextBatch()) !== null; ) {
    const b = JSON.parse(JSON.stringify(batch)) as Batch;
    state.applyBatch(b);
    const seen = { ...b, events: b.events.filter((e) => grads.has(e.mint)) };
    const orders = state.toOrders(bot.onBatch(state, seen));
    state.recordOrders(orders);
    engine.submit({ type: 'reply', seq: b.seq, orders });
  }
  const { run } = engine.finish();
  const pnl = Number(BigInt(run.final_account.cash_lamports) - BigInt(run.start_lamports)) / 1e9;
  console.log(`${s.name} graduates ${grads.size} oracle pnl ${pnl.toFixed(3)}`);
}
void fmt;
