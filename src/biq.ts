import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";
import { resourceById, type CatalogResource } from "./catalog.js";
import type { SpendLedger } from "./ledger.js";

export const BIQ_BASE_URL = process.env.BIQ_BASE_URL ?? "https://www.blockchainiq.co";
export const BRIEF_PATH = "/api/x402/v1/brief";
/** Catalog price of the Market brief endpoint, verified 2026-12-13. */
export const BRIEF_PRICE_USD = 0.01;
/** Hard spend ceiling per call; the desk refuses anything above this. */
export const MAX_SPEND_USD = Number(process.env.BIQ_MAX_SPEND_USD ?? "0.05");

export interface PaidResult {
  resource: CatalogResource;
  data: unknown;
  txHash: string | null;
  /** Price the server quoted in PAYMENT-REQUIRED, USD. */
  quotedUsd: number;
  /** Amount actually paid, USD (0 on dry runs). */
  paidUsd: number;
  dryRun: boolean;
  /** Unpaid-probe attempts made (retries included). */
  attempts: number;
}
export type BriefResult = PaidResult;

/**
 * Error taxonomy: every failure carries a stable `code`, so callers
 * can tell a refused price hike from a dead server from a missing
 * key without parsing prose.
 */
export class SpendCapError extends Error {
  readonly code = "SPEND_CAP";
  constructor(message: string) { super(message); this.name = "SpendCapError"; }
}
export class PaymentError extends Error {
  readonly code: string = "PAYMENT";
  constructor(message: string) { super(message); this.name = "PaymentError"; }
}
export class MissingKeyError extends PaymentError {
  override readonly code = "MISSING_KEY";
  constructor() {
    super("X402_PRIVATE_KEY env var missing or malformed. Fund a dedicated wallet with ~$0.10 USDC on Base and set its key (see .env.example).");
    this.name = "MissingKeyError";
  }
}
export class UpstreamError extends PaymentError {
  override readonly code = "UPSTREAM";
  constructor(readonly status: number, url: string) {
    super(`Unexpected status ${status} from ${url}`);
    this.name = "UpstreamError";
  }
}
export class TermsError extends PaymentError {
  override readonly code = "TERMS";
  constructor(message: string) { super(message); this.name = "TermsError"; }
}

/** Parse PAYMENT-REQUIRED; return cheapest Base (eip155:8453) amount in USD. */
export function cheapestBaseAmountUsd(paymentRequiredHeader: string): number {
  let decoded: { accepts?: Array<{ network: string; amount: string }> };
  try {
    decoded = JSON.parse(Buffer.from(paymentRequiredHeader, "base64").toString("utf8"));
  } catch {
    throw new TermsError("PAYMENT-REQUIRED header is not valid base64 JSON");
  }
  const base = (decoded.accepts ?? []).filter((a) => a.network === "eip155:8453");
  if (!base.length) throw new TermsError("No Base payment option offered by server");
  return Math.min(...base.map((a) => Number(a.amount) / 1e6));
}

/** Enforce the per-call spend cap before any signature is produced. */
export function assertWithinCap(amountUsd: number, capUsd = MAX_SPEND_USD): void {
  if (!(amountUsd > 0) || amountUsd > capUsd) {
    throw new SpendCapError(`Refusing to pay $${amountUsd.toFixed(4)}: exceeds cap $${capUsd.toFixed(4)}`);
  }
}

function extractTxHash(res: Response): string | null {
  const header = res.headers.get("payment-response") ?? res.headers.get("x-payment-response");
  if (!header) return null;
  try {
    return (decodePaymentResponseHeader(header) as { transaction?: string }).transaction ?? null;
  } catch { return null; }
}

export interface FetchPaidOptions {
  privateKey?: string;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  ledger?: SpendLedger;
  capUsd?: number;
  /** Unpaid-probe retries on 5xx / network error. Default 2. */
  probeRetries?: number;
  backoffMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Fetch any catalog resource, paying via x402 (USDC on Base).
 * Safety order, identical for every resource:
 *  1. Probe unpaid; retry ONLY this step on 5xx/network errors
 *     (retrying after a signature could double-pay — never done).
 *  2. Parse PAYMENT-REQUIRED; cheapest Base option wins.
 *  3. Enforce per-call cap AND session budget, before signing.
 *  4. Sign EIP-3009 via official @x402/fetch; facilitator settles,
 *     so the payer needs USDC only, no gas ETH.
 *  5. Record in the ledger with settlement tx hash.
 * Dry run: steps 1-3 run live, nothing signed, no funds move.
 */
export async function fetchPaidResource(
  resource: CatalogResource,
  opts: FetchPaidOptions = {},
): Promise<PaidResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = `${opts.baseUrl ?? BIQ_BASE_URL}${resource.path}`;
  const retries = opts.probeRetries ?? 2;
  const backoffMs = opts.backoffMs ?? 250;
  const doSleep = opts.sleepImpl ?? sleep;

  let probe: Response | undefined;
  let attempts = 0;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    attempts++;
    try {
      probe = await fetchImpl(url);
      if (probe.status < 500) break;
      lastError = new UpstreamError(probe.status, url);
    } catch (err) { lastError = err; probe = undefined; }
    if (attempt < retries) await doSleep(backoffMs * 2 ** attempt);
  }
  if (!probe || probe.status >= 500) {
    throw lastError instanceof Error ? lastError : new UpstreamError(0, url);
  }

  const record = (quotedUsd: number, paidUsd: number, txHash: string | null, dryRun: boolean) =>
    opts.ledger?.record({ resource: resource.id, path: resource.path, quotedUsd, paidUsd, txHash, dryRun });

  if (probe.status === 200) {
    const result: PaidResult = {
      resource, data: await probe.json(), txHash: null,
      quotedUsd: 0, paidUsd: 0, dryRun: !!opts.dryRun, attempts,
    };
    record(0, 0, null, result.dryRun);
    return result;
  }
  if (probe.status !== 402) throw new UpstreamError(probe.status, url);

  const required = probe.headers.get("payment-required");
  if (!required) throw new TermsError("402 response missing PAYMENT-REQUIRED header");
  const amountUsd = cheapestBaseAmountUsd(required);
  assertWithinCap(amountUsd, opts.capUsd);
  opts.ledger?.assertAffordable(amountUsd);

  if (opts.dryRun) {
    record(amountUsd, 0, null, true);
    return {
      resource,
      data: { note: "Dry run: payment requirements verified, nothing signed or paid." },
      txHash: null, quotedUsd: amountUsd, paidUsd: 0, dryRun: true, attempts,
    };
  }

  const key = opts.privateKey ?? process.env.X402_PRIVATE_KEY;
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new MissingKeyError();
  const account = privateKeyToAccount(key as `0x${string}`);
  const client = new x402Client().register("eip155:8453", new ExactEvmScheme(account));
  const fetchWithPay = wrapFetchWithPayment(fetchImpl, client);

  const res = await fetchWithPay(url);
  if (!res.ok) {
    throw new PaymentError(`Paid call failed: HTTP ${res.status} ${await res.text()}`.slice(0, 500));
  }
  const txHash = extractTxHash(res);
  record(amountUsd, amountUsd, txHash, false);
  return {
    resource, data: await res.json(), txHash,
    quotedUsd: amountUsd, paidUsd: amountUsd, dryRun: false, attempts,
  };
}

/** The preserved one-command path: Market brief, $0.01 via x402. */
export async function fetchMarketBrief(opts: FetchPaidOptions = {}): Promise<PaidResult> {
  return fetchPaidResource(resourceById("brief"), opts);
}
