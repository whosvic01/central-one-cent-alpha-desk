/**
 * Session spend ledger.
 *
 * Every paid x402 call the desk makes is recorded here — endpoint, price
 * quoted by the server, amount actually paid, settlement tx hash, and
 * whether it was a dry run. The ledger is the desk's memory of what
 * information cost: it enforces the session budget before a signature is
 * produced and renders an auditable receipt at the end of a session.
 */

export interface LedgerEntry {
  /** ISO timestamp of the call. */
  at: string;
  /** Catalog resource id, e.g. "brief". */
  resource: string;
  /** Endpoint path that was called. */
  path: string;
  /** Price the server quoted in PAYMENT-REQUIRED, USD. */
  quotedUsd: number;
  /** Amount actually paid, USD (0 for dry runs and free resources). */
  paidUsd: number;
  /** Settlement tx hash, when the facilitator returned one. */
  txHash: string | null;
  dryRun: boolean;
}

export class BudgetExceededError extends Error {
  readonly code = "BUDGET_EXCEEDED";
  constructor(
    readonly neededUsd: number,
    readonly remainingUsd: number,
    readonly budgetUsd: number,
  ) {
    super(
      `Budget exceeded: call needs $${neededUsd.toFixed(4)} but only ` +
        `$${remainingUsd.toFixed(4)} of the $${budgetUsd.toFixed(4)} session budget remains`,
    );
    this.name = "BudgetExceededError";
  }
}

const EPSILON = 1e-9;

export class SpendLedger {
  readonly entries: LedgerEntry[] = [];

  constructor(readonly budgetUsd: number) {
    if (!(budgetUsd > 0)) throw new Error(`Session budget must be positive, got ${budgetUsd}`);
  }

  /** Total actually paid this session (dry runs excluded). */
  get spentUsd(): number {
    return round6(this.entries.reduce((sum, e) => sum + e.paidUsd, 0));
  }

  /** What the session would have cost had every call been paid. */
  get quotedUsd(): number {
    return round6(this.entries.reduce((sum, e) => sum + e.quotedUsd, 0));
  }

  get remainingUsd(): number {
    return round6(Math.max(0, this.budgetUsd - this.spentUsd));
  }

  get paidCallCount(): number {
    return this.entries.filter((e) => e.paidUsd > 0).length;
  }

  /**
   * Refuse, before signing, any call that would push the session over
   * budget. This is the second lock behind the per-call spend cap:
   * the cap stops a single price hike, the budget stops death by a
   * thousand one-cent cuts.
   */
  assertAffordable(amountUsd: number): void {
    if (amountUsd > this.remainingUsd + EPSILON) {
      throw new BudgetExceededError(amountUsd, this.remainingUsd, this.budgetUsd);
    }
  }

  record(entry: Omit<LedgerEntry, "at"> & { at?: string }): LedgerEntry {
    const full: LedgerEntry = { at: entry.at ?? new Date().toISOString(), ...entry };
    this.entries.push(full);
    return full;
  }

  /** One-line auditable summary, e.g. for the end of a desk report. */
  summaryLine(): string {
    const calls = this.entries.length;
    return (
      `${calls} call${calls === 1 ? "" : "s"} · quoted $${this.quotedUsd.toFixed(4)} · ` +
      `paid $${this.spentUsd.toFixed(4)} · budget $${this.budgetUsd.toFixed(2)} · ` +
      `remaining $${this.remainingUsd.toFixed(4)}`
    );
  }

  toJSON(): { budgetUsd: number; spentUsd: number; remainingUsd: number; entries: LedgerEntry[] } {
    return {
      budgetUsd: this.budgetUsd,
      spentUsd: this.spentUsd,
      remainingUsd: this.remainingUsd,
      entries: this.entries,
    };
  }
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
