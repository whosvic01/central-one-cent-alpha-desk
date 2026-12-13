/**
 * Pre-sign payment firewall.
 *
 * A bare x402 wrapper signs whatever PAYMENT-REQUIRED says. CENTRAL
 * pins every term that matters — payee, asset, network, scheme, and
 * price — and refuses to sign on any mismatch. The check runs twice:
 * on the unpaid probe, and again inside the fetch handed to
 * @x402/fetch, on the exact 402 response the signing client sees, so
 * terms cannot be swapped between probe and signature (TOCTOU).
 */

export const PINNED_NETWORK = "eip155:8453"; // Base mainnet
export const PINNED_SCHEME = "exact";
/** Circle USDC on Base. */
export const PINNED_ASSET = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/**
 * Blockchain IQ's Base payee, discovered from the live 402 terms of
 * GET /api/x402/v1/brief on 2026-12-13 (accepts[network=eip155:8453]
 * .payTo) and pinned here. If Blockchain IQ rotates its receiving
 * wallet, payments refuse loudly instead of paying a stranger —
 * update this constant after verifying the new address out-of-band.
 */
export const PINNED_PAYEE = "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e";

export class FirewallError extends Error {
  readonly code = "FIREWALL";
  constructor(message: string) {
    super(message);
    this.name = "FirewallError";
  }
}

export interface PaymentAccept {
  scheme?: string;
  network?: string;
  amount?: string;
  asset?: string;
  payTo?: string;
  [key: string]: unknown;
}

export interface ValidatedTerms {
  accept: PaymentAccept;
  amountUsd: number;
  payee: string;
}

const eqAddr = (a: string | undefined, b: string) =>
  typeof a === "string" && a.toLowerCase() === b.toLowerCase();

/** Decode a PAYMENT-REQUIRED header into its accepts list. */
export function parseAccepts(paymentRequiredHeader: string): PaymentAccept[] {
  let decoded: { accepts?: PaymentAccept[] };
  try {
    decoded = JSON.parse(Buffer.from(paymentRequiredHeader, "base64").toString("utf8"));
  } catch {
    throw new FirewallError("PAYMENT-REQUIRED header is not valid base64 JSON");
  }
  if (!Array.isArray(decoded.accepts) || decoded.accepts.length === 0) {
    throw new FirewallError("PAYMENT-REQUIRED offers no payment options");
  }
  return decoded.accepts;
}

/**
 * Validate the Base payment option against every pin and the catalog
 * price. Returns the cheapest fully-valid Base accept; throws
 * FirewallError naming the first mismatch otherwise. A Base accept
 * that fails any pin poisons the whole response: a server offering
 * one honest and one redirected Base option is not honest.
 */
export function validateTerms(
  accepts: PaymentAccept[],
  opts: { catalogPriceUsd: number; allowPriceIncrease?: boolean },
): ValidatedTerms {
  const base = accepts.filter((a) => a.network === PINNED_NETWORK);
  if (!base.length) {
    throw new FirewallError(`No ${PINNED_NETWORK} (Base) payment option offered; refusing other networks`);
  }
  let best: ValidatedTerms | undefined;
  for (const accept of base) {
    if (accept.scheme !== PINNED_SCHEME) {
      throw new FirewallError(`Refusing scheme "${accept.scheme}": pinned to "${PINNED_SCHEME}"`);
    }
    if (!eqAddr(accept.asset, PINNED_ASSET)) {
      throw new FirewallError(`Refusing asset ${accept.asset ?? "(missing)"}: pinned to Base USDC ${PINNED_ASSET}`);
    }
    if (!eqAddr(accept.payTo, PINNED_PAYEE)) {
      throw new FirewallError(
        `Refusing payee ${accept.payTo ?? "(missing)"}: pinned to Blockchain IQ ${PINNED_PAYEE}`,
      );
    }
    const amountUsd = Number(accept.amount) / 1e6;
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
      throw new FirewallError(`Refusing malformed amount "${accept.amount}"`);
    }
    if (!opts.allowPriceIncrease && amountUsd > opts.catalogPriceUsd + 1e-9) {
      throw new FirewallError(
        `Refusing price spike: quoted $${amountUsd.toFixed(4)} above catalog price ` +
          `$${opts.catalogPriceUsd.toFixed(4)} (set BIQ_ALLOW_PRICE_INCREASE=1 to accept a repricing)`,
      );
    }
    if (!best || amountUsd < best.amountUsd) {
      best = { accept, amountUsd, payee: PINNED_PAYEE };
    }
  }
  return best!;
}

/** Convenience: header -> validated terms in one step. */
export function validatePaymentRequired(
  header: string,
  opts: { catalogPriceUsd: number; allowPriceIncrease?: boolean },
): ValidatedTerms {
  return validateTerms(parseAccepts(header), opts);
}
