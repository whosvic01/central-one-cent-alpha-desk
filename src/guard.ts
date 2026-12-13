/**
 * Counterparty guard.
 *
 * Agents that pay in USDC face a risk most never check: Circle can
 * blacklist (freeze) any address, and can pause the token contract.
 * USDC sent to a blacklisted payee is stuck. Before signing, CENTRAL
 * asks the Base USDC contract itself — read-only eth_call, no key,
 * no gas — whether the pinned payee is blacklisted and whether the
 * token is paused, and returns a dated verdict:
 *
 *   PROCEED  payee clean, token live
 *   CAUTION  checks could not complete (RPC down) — payment allowed,
 *            verdict recorded; never crash on a read-only check
 *   HOLD     payee blacklisted or token paused — signing blocked
 */

import { toFunctionSelector } from "viem";
import { PINNED_ASSET, PINNED_PAYEE } from "./firewall.js";

export type GuardVerdict = "PROCEED" | "CAUTION" | "HOLD";

export interface GuardResult {
  verdict: GuardVerdict;
  payee: string;
  blacklisted: boolean | null;
  tokenPaused: boolean | null;
  checkedAt: string;
  detail: string;
}

export const BASE_RPC_URL = process.env.BASE_RPC_URL ?? "https://mainnet.base.org";

const IS_BLACKLISTED_SELECTOR = toFunctionSelector("isBlacklisted(address)");
const PAUSED_SELECTOR = toFunctionSelector("paused()");

function encodeAddressArg(address: string): string {
  return address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

async function ethCall(
  fetchImpl: typeof fetch,
  rpcUrl: string,
  to: string,
  data: string,
  timeoutMs: number,
): Promise<boolean> {
  const res = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "eth_call",
      params: [{ to, data }, "latest"],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const body = (await res.json()) as { result?: string; error?: { message?: string } };
  if (body.error || typeof body.result !== "string") {
    throw new Error(body.error?.message ?? "RPC returned no result");
  }
  return BigInt(body.result) !== 0n;
}

export interface GuardOptions {
  payee?: string;
  fetchImpl?: typeof fetch;
  rpcUrl?: string;
  timeoutMs?: number;
}

export async function checkCounterparty(opts: GuardOptions = {}): Promise<GuardResult> {
  const payee = opts.payee ?? PINNED_PAYEE;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const rpcUrl = opts.rpcUrl ?? BASE_RPC_URL;
  const timeoutMs = opts.timeoutMs ?? 5000;
  const checkedAt = new Date().toISOString();
  try {
    const [blacklisted, tokenPaused] = await Promise.all([
      ethCall(fetchImpl, rpcUrl, PINNED_ASSET, IS_BLACKLISTED_SELECTOR + encodeAddressArg(payee), timeoutMs),
      ethCall(fetchImpl, rpcUrl, PINNED_ASSET, PAUSED_SELECTOR, timeoutMs),
    ]);
    if (blacklisted) {
      return { verdict: "HOLD", payee, blacklisted, tokenPaused, checkedAt,
        detail: `Payee ${payee} is on Circle's USDC blacklist; funds sent there would freeze.` };
    }
    if (tokenPaused) {
      return { verdict: "HOLD", payee, blacklisted, tokenPaused, checkedAt,
        detail: "Base USDC contract is paused; transfers would revert." };
    }
    return { verdict: "PROCEED", payee, blacklisted, tokenPaused, checkedAt,
      detail: "Payee not blacklisted, USDC contract live (read-only eth_call, Base)." };
  } catch (err) {
    return { verdict: "CAUTION", payee, blacklisted: null, tokenPaused: null, checkedAt,
      detail: `Counterparty check could not complete (${err instanceof Error ? err.message : String(err)}); proceeding with caution.` };
  }
}

export class GuardHoldError extends Error {
  readonly code = "GUARD_HOLD";
  constructor(readonly guard: GuardResult) {
    super(`Counterparty guard HOLD: ${guard.detail}`);
    this.name = "GuardHoldError";
  }
}
