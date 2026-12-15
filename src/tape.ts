// Market tape: what the bot knows about each coin from the replayed chain events alone.
//
// One CoinTape per coin created inside the run (a coin whose CreateEvent the bot never saw cannot be
// traded: the harness rejects it not_in_universe). Everything here is derived from TradeEvents in
// arrival order, so it is deterministic; prices are floats (SOL per token unit), used only for
// decisions, never for amounts sent to the harness.

import type { ChainEvent, TradeEventRecord } from '../vendor/makefun-bot.ts';

/** A trade folded into the rolling flow window. */
interface FlowTick {
  slot: number;
  /** Signed SOL: + buy, - sell. */
  sol: number;
}

export class CoinTape {
  readonly mint: string;
  readonly creator: string;
  readonly createdSlot: number;
  readonly createdTime: number;
  /** Latest post-trade price (virtual quote / virtual token) and real SOL reserve. */
  price = 0;
  realSol = 0;
  /** Highest price seen since creation, and its slot. */
  peak = 0;
  peakSlot = 0;
  trades = 0;
  buys = 0;
  sells = 0;
  /** Distinct wallets that bought, and SOL bought by the creator / sold by the creator. */
  readonly buyers = new Set<string>();
  creatorBought = 0;
  creatorSold = 0;
  /** Largest single buy as a share of all SOL bought (a whale or bundle-driven coin scores high). */
  biggestBuy = 0;
  boughtSol = 0;
  soldSol = 0;
  lastTradeSlot = 0;
  complete = false;
  #flow: FlowTick[] = [];

  constructor(mint: string, creator: string, slot: number, time: number) {
    this.mint = mint;
    this.creator = creator;
    this.createdSlot = slot;
    this.createdTime = time;
  }

  onTrade(e: TradeEventRecord): void {
    const vq = Number(e.virtual_quote_reserves);
    const vt = Number(e.virtual_token_reserves);
    if (vt > 0) this.price = vq / vt;
    this.realSol = Number(e.real_quote_reserves) / 1e9;
    if (this.price > this.peak) {
      this.peak = this.price;
      this.peakSlot = e.slot;
    }
    const sol = Number(e.sol_amount) / 1e9;
    this.trades++;
    this.lastTradeSlot = e.slot;
    if (e.is_buy) {
      this.buys++;
      this.boughtSol += sol;
      this.buyers.add(e.user);
      if (e.user === this.creator) this.creatorBought += sol;
      if (sol > this.biggestBuy) this.biggestBuy = sol;
    } else {
      this.sells++;
      this.soldSol += sol;
      if (e.user === this.creator) this.creatorSold += sol;
    }
    this.#flow.push({ slot: e.slot, sol: e.is_buy ? sol : -sol });
  }

  /** Net SOL bought over the last `slots` slots up to `now`; drops older ticks it no longer needs. */
  netFlow(now: number, slots: number, keep: number): number {
    const flow = this.#flow;
    let cut = 0;
    while (cut < flow.length && flow[cut].slot <= now - keep) cut++;
    if (cut > 0) flow.splice(0, cut);
    let net = 0;
    for (let i = flow.length - 1; i >= 0 && flow[i].slot > now - slots; i--) net += flow[i].sol;
    return net;
  }

  /** Trades inside the last `slots` slots (activity). */
  recentTrades(now: number, slots: number): number {
    let n = 0;
    for (let i = this.#flow.length - 1; i >= 0 && this.#flow[i].slot > now - slots; i--) n++;
    return n;
  }

  /** Share of the creator's own buys that it has since sold (0 = still holding, 1 = all out). */
  creatorExit(): number {
    return this.creatorBought > 0 ? Math.min(1, this.creatorSold / this.creatorBought) : this.creatorSold > 0 ? 1 : 0;
  }
}

/** Every coin the run has delivered a CreateEvent for, kept current from each batch's events. */
export class Tape {
  readonly coins = new Map<string, CoinTape>();
  /** Block time of the first event seen and of the latest one (unix seconds), for elapsed time. */
  firstTime: number | null = null;
  lastTime: number | null = null;

  apply(events: readonly ChainEvent[]): void {
    for (const e of events) {
      if (e.block_time !== null) {
        if (this.firstTime === null) this.firstTime = e.block_time;
        this.lastTime = e.block_time;
      }
      if (e.event === 'CreateEvent') {
        this.coins.set(e.mint, new CoinTape(e.mint, e.creator, e.slot, e.block_time ?? this.lastTime ?? 0));
      } else if (e.event === 'TradeEvent') {
        this.coins.get(e.mint)?.onTrade(e);
      } else {
        const c = this.coins.get(e.mint);
        if (c) c.complete = true;
      }
    }
  }

  /** Seconds since the first event of the run (0 before any). */
  elapsed(): number {
    return this.firstTime === null || this.lastTime === null ? 0 : this.lastTime - this.firstTime;
  }
}
