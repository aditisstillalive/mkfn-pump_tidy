// Strategy engine: two sleeves over one account.
//
//   Rider sleeve: a graduation rider. A coin whose curve has filled to entryMinReal SOL with a broad
//   crowd gets a probe; each time its real SOL reserve climbs another addStepReal SOL with buying
//   still net positive, the position adds up to the size cap (1% of the real reserve per reply),
//   until maxCoinShare of capital. It exits when the reserve falls dropFromHigh below its high since
//   entry (the crowd leaving), on a hard price stop, or when it stalls; near graduation (holdReal) it
//   holds for the completion close, where the harness sells at the final reserves with the bot's
//   own impact scaled out. A spike banks part of the position.
//
//   Qualifier sleeve: the guardrail asks for a round trip of at least 0.01 SOL on 20 coins. Until
//   qualifyTarget coins have a completed round trip (or one in flight), it buys qualifySol on active
//   coins and sells on the next batch: about 0.0006 SOL of fees each. While it still needs coins,
//   the rider leaves it one open slot and the cash for the rest.
//
//   Every order carries its own client_id: a failed or rejected buy is undone in the bot's books.
//
// createBot(params) returns a fresh bot (its state lives in the closure), so the same code runs under
// the harness (main.ts) and in the in-process backtester (tools/backtest.ts).

import type { Batch, BotState, Bot, OrderInput, Pubkey } from '../vendor/makefun-bot.ts';
import { Tape, type CoinTape } from './tape.ts';

export interface Params {
  /** Run the rider sleeve at all (off: the qualifier sleeve alone, the guardrail floor). */
  rider: boolean;
  // ---- rider entry gate
  entryMinReal: number;
  entryMaxReal: number;
  /** Distinct buying wallets seen on the coin. */
  minBuyers: number;
  /** Net SOL bought over the last flowSlots slots must reach minFlow. */
  flowSlots: number;
  minFlow: number;
  /** Price within this share of its peak (no buying into a collapse). */
  maxBelowPeak: number;
  /** Largest single buy over all SOL bought: above it the coin is one wallet's. */
  maxWhaleShare: number;
  /** Skip a coin whose creator has sold more than this share of what it bought. */
  maxCreatorExit: number;
  // ---- rider sizing (SOL)
  probeSol: number;
  /** Most SOL put into one coin, as a share of starting capital. */
  maxCoinShare: number;
  /** Add each time the real reserve is this many SOL above the last fill's. */
  addStepReal: number;
  // ---- rider exits
  /** Sell all when the real reserve is this share below its high since entry. */
  dropFromHigh: number;
  /** Sell all when the price is this share below the first entry's. */
  stopLoss: number;
  /** Sell all when the real reserve made no new high for this many slots. */
  staleSlots: number;
  /** Sell bankShare of the tokens once the price reaches bankMult x the first entry (once). */
  bankMult: number;
  bankShare: number;
  /** From this real reserve the coin is near graduation: only a collapse (2 x dropFromHigh) sells. */
  holdReal: number;
  buySlippageBps: number;
  /**
   * Drawdown halt: once equity (cash plus held tokens at the tape price, net of the sell fee) is this
   * share below its peak, the rider stops for the rest of the run: it sells what it holds and opens
   * and adds nothing more. The qualifier sleeve carries on (its buys are 0.012 SOL).
   */
  haltDrawdown: number;
  // ---- qualifier sleeve
  qualifyTarget: number;
  qualifySol: number;
  /** Qualifier coins: real SOL reserve in [qualifyMinReal, qualifyMaxReal], at least qualifyMinBuyers buyers. */
  qualifyMinReal: number;
  qualifyMaxReal: number;
  qualifyMinBuyers: number;
  /** Seconds into the run after which, short of the target, any active coin of 1.5+ SOL qualifies. */
  qualifyWidenSec: number;
}

/** What the bot remembers about a coin it holds. */
interface Book {
  sleeve: 'rider' | 'qualifier';
  /** Tape price when the first buy was decided. */
  entryPrice: number;
  /** Real reserve at the latest buy decision, and the highest real reserve since entry (with slot). */
  lastAddReal: number;
  highReal: number;
  highSlot: number;
  banked: boolean;
  invested: number;
}

/** A buy in flight: what to undo if it fails or is rejected. */
interface Intent {
  kind: 'probe' | 'add' | 'qualifier';
  mint: Pubkey;
  /** SOL the decision booked into Book.invested. */
  sol: number;
  /** Book.lastAddReal before an add moved it. */
  prevLastAddReal: number;
}

const LAMPORTS = 1e9;
const MIN_COUNTED_BUY = 12_000_000n; // above the 0.01 SOL round-trip floor, with margin for rounding
/** Curve fee plus the harness's per-side fee (95 + 30 bps), used to value held tokens. */
const SELL_FEE = 0.0125;

export function createBot(p: Params): Bot & { tape: Tape } {
  const tape = new Tape();
  const books = new Map<Pubkey, Book>();
  /** Coins bought by the rider (one ride per coin), and by either sleeve. A failed buy undoes both. */
  const ridden = new Set<Pubkey>();
  const touched = new Set<Pubkey>();
  /** Coins with a filled buy of at least MIN_COUNTED_BUY, and those with a round trip completed after it. */
  const countedBuy = new Set<Pubkey>();
  const counted = new Set<Pubkey>();
  /** Qualifier coins bought and not yet closed: on their way to `counted`. */
  const qualifying = new Set<Pubkey>();
  /** Buys sent, by client_id, so a failed or rejected one can be undone. */
  const intents = new Map<string, Intent>();
  let peakEquity = 0;
  let halted = false;

  const lamports = (sol: number): bigint => BigInt(Math.floor(sol * LAMPORTS));

  function riderGate(c: CoinTape, slot: number): boolean {
    if (c.complete || c.realSol < p.entryMinReal || c.realSol > p.entryMaxReal) return false;
    if (c.buyers.size < p.minBuyers) return false;
    if (c.price < c.peak * (1 - p.maxBelowPeak)) return false;
    if (c.boughtSol > 0 && c.biggestBuy / c.boughtSol > p.maxWhaleShare) return false;
    if (c.creatorExit() > p.maxCreatorExit) return false;
    return c.netFlow(slot, p.flowSlots, 4 * p.flowSlots) >= p.minFlow;
  }

  function qualifierGate(c: CoinTape): boolean {
    if (c.complete || c.price < c.peak * 0.8) return false;
    // Safety valve: a quiet window must not cost the guardrail, so late in the run the gate widens.
    if (tape.elapsed() >= p.qualifyWidenSec) return c.realSol >= 1.5 && c.buyers.size >= 3;
    if (c.realSol < p.qualifyMinReal || c.realSol > p.qualifyMaxReal) return false;
    return c.buyers.size >= p.qualifyMinBuyers;
  }

  return {
    tape,
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      tape.apply(batch.events);
      const slot = batch.slot;
      for (const f of batch.fills) {
        const it = intents.get(f.client_id);
        intents.delete(f.client_id);
        if (f.side === 'buy') {
          if (f.status === 'filled') {
            if (BigInt(f.quote_lamports) >= MIN_COUNTED_BUY) countedBuy.add(f.mint);
          } else if (it !== undefined) {
            // Failed or rejected: nothing was bought, so undo what the decision booked.
            if (it.kind === 'add') {
              const b = books.get(it.mint);
              if (b !== undefined) {
                b.invested -= it.sol;
                b.lastAddReal = it.prevLastAddReal;
              }
            } else {
              touched.delete(it.mint);
              ridden.delete(it.mint);
              qualifying.delete(it.mint);
            }
          }
        } else if (f.status === 'filled') {
          // A sell closed the coin (ours, or the harness's completion or flatten close): the round
          // trip counts if a counted buy came first. A write-off sells nothing, so it does not count.
          if (countedBuy.has(f.mint) && !f.client_id.startsWith('_writeoff')) counted.add(f.mint);
          qualifying.delete(f.mint);
        }
      }
      const busy = new Set<Pubkey>();
      for (const o of state.pending.values()) busy.add(o.order.mint);
      // Forget books of positions no longer held (sold, completed, written off), unless a buy is in flight.
      for (const mint of [...books.keys()]) if (!state.positions.has(mint) && !busy.has(mint)) books.delete(mint);

      const orders: OrderInput[] = [];
      const maxOrders = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      let free = state.freeCashLamports();
      const capital = Number(state.hello.capital.lamports) / LAMPORTS;

      // ---- drawdown halt (one way: once tripped, the rider is done for the run)
      let equity = Number(state.cash) / LAMPORTS;
      for (const [mint, h] of state.positions) {
        const c = tape.coins.get(mint);
        if (c !== undefined) equity += ((Number(h.token_amount) * c.price) / LAMPORTS) * (1 - SELL_FEE);
      }
      if (equity > peakEquity) peakEquity = equity;
      if (p.rider && !halted && equity < peakEquity * (1 - p.haltDrawdown)) halted = true;

      // ---- what the guardrail still needs: cash and one open slot held back from the rider
      const need = Math.max(0, p.qualifyTarget - counted.size - qualifying.size);
      const reserve = BigInt(need) * (lamports(p.qualifySol) + tx) + BigInt(qualifying.size) * tx;
      const sell = (mint: Pubkey, amount: bigint): void => {
        orders.push({ side: 'sell', client_id: state.clientId(), mint, token_amount: amount, max_slippage_bps: 10_000 });
        free -= tx;
      };

      // ---- manage what is held, pass 1: every exit, so none waits behind an add at the order cap
      const adds: { mint: Pubkey; c: CoinTape; b: Book }[] = [];
      for (const [mint, h] of state.positions) {
        if (orders.length >= maxOrders) break;
        if (busy.has(mint)) continue;
        const c = tape.coins.get(mint);
        const b = books.get(mint);
        if (c === undefined || c.complete) continue;
        const sellAll = (): void => sell(mint, h.token_amount);
        if (b === undefined || b.sleeve === 'qualifier' || halted) {
          sellAll();
          continue;
        }
        if (c.realSol > b.highReal) {
          b.highReal = c.realSol;
          b.highSlot = slot;
        }
        const drop = 1 - c.realSol / b.highReal;
        if (c.realSol >= p.holdReal) {
          if (drop >= 2 * p.dropFromHigh) sellAll();
          continue;
        }
        if (drop >= p.dropFromHigh || c.price <= b.entryPrice * (1 - p.stopLoss) || slot - b.highSlot > p.staleSlots) {
          sellAll();
          continue;
        }
        if (!b.banked && c.price >= b.entryPrice * p.bankMult) {
          b.banked = true;
          const part = (h.token_amount * BigInt(Math.round(p.bankShare * 1000))) / 1000n;
          if (part > 0n) {
            sell(mint, part);
            continue;
          }
        }
        // Pyramid: one more step of reserve, buying still net positive, room left in the coin.
        if (c.realSol >= b.lastAddReal + p.addStepReal && b.invested < p.maxCoinShare * capital) {
          if (c.netFlow(slot, p.flowSlots, 4 * p.flowSlots) > 0) adds.push({ mint, c, b });
        }
      }

      // ---- pass 2: adds, from the cash left after exits and the qualifier reserve
      for (const { mint, c, b } of adds) {
        if (orders.length >= maxOrders) break;
        const room = lamports(p.maxCoinShare * capital - b.invested);
        const capNow = state.maxBuyLamports(mint);
        const amount = room < capNow ? room : capNow;
        if (amount < MIN_COUNTED_BUY || free - reserve < amount + tx) continue;
        const client_id = state.clientId();
        orders.push({ side: 'buy', client_id, mint, quote_lamports: amount, max_slippage_bps: p.buySlippageBps });
        intents.set(client_id, { kind: 'add', mint, sol: Number(amount) / LAMPORTS, prevLastAddReal: b.lastAddReal });
        free -= amount + tx;
        b.lastAddReal = c.realSol;
        b.invested += Number(amount) / LAMPORTS;
      }

      // ---- open new positions: riders first, then qualifiers while the guardrail needs them.
      // While it needs any, the rider leaves one open slot and the reserve cash to the qualifier.
      let open = state.hello.caps.max_open_positions - state.committedPositionCount();
      const seen = new Set<Pubkey>();
      for (const e of batch.events) {
        if (orders.length >= maxOrders || open <= 0) break;
        if (e.event !== 'TradeEvent' || seen.has(e.mint)) continue;
        seen.add(e.mint);
        if (busy.has(e.mint) || state.positions.has(e.mint)) continue;
        const c = tape.coins.get(e.mint);
        if (c === undefined) continue;
        const capNow = state.maxBuyLamports(e.mint);
        let sleeve: Book['sleeve'] | null = null;
        let want = 0n;
        const stillNeeded = p.qualifyTarget - counted.size - qualifying.size;
        if (p.rider && !halted && !ridden.has(e.mint) && (stillNeeded <= 0 || open >= 2) && riderGate(c, slot)) {
          sleeve = 'rider';
          want = lamports(p.probeSol);
        } else if (stillNeeded > 0 && !touched.has(e.mint) && qualifierGate(c)) {
          sleeve = 'qualifier';
          want = lamports(p.qualifySol);
        }
        if (sleeve === null) continue;
        const amount = want < capNow ? want : capNow;
        const held = sleeve === 'rider' && stillNeeded > 0 ? BigInt(stillNeeded) * (lamports(p.qualifySol) + tx) + BigInt(qualifying.size) * tx : 0n;
        if (amount < MIN_COUNTED_BUY || free - held < amount + tx) continue;
        const client_id = state.clientId();
        orders.push({ side: 'buy', client_id, mint: e.mint, quote_lamports: amount, max_slippage_bps: p.buySlippageBps });
        intents.set(client_id, { kind: sleeve === 'rider' ? 'probe' : 'qualifier', mint: e.mint, sol: Number(amount) / LAMPORTS, prevLastAddReal: 0 });
        free -= amount + tx;
        open--;
        touched.add(e.mint);
        if (sleeve === 'rider') ridden.add(e.mint);
        else qualifying.add(e.mint);
        books.set(e.mint, {
          sleeve,
          entryPrice: c.price,
          lastAddReal: c.realSol,
          highReal: c.realSol,
          highSlot: slot,
          banked: false,
          invested: Number(amount) / LAMPORTS,
        });
      }
      return orders;
    },
  };
}
