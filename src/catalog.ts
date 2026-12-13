/**
 * The desk's paid toolset, drawn from the live Blockchain IQ x402
 * catalog (GET /api/x402/v1, 63 resources, prices verified 2026-12-13).
 *
 * CENTRAL deliberately stocks only the cheapest useful shelf: every
 * tool costs $0.01–$0.03, so a full multi-source desk report costs
 * less than a dime and a judge's test wallet never gets surprised.
 * Prices here are expectations for planning only — the amount actually
 * paid always comes from the server's PAYMENT-REQUIRED header and is
 * checked against the per-call cap and the session budget before signing.
 */

export interface CatalogResource {
  id: string;
  path: string;
  title: string;
  /** Catalog price at verification time, USD. Planning estimate only. */
  priceUsd: number;
  /** What the desk uses it for. */
  deskUse: string;
  /** Question keywords that make this resource worth its price. */
  triggers: string[];
}

export const RESOURCES: CatalogResource[] = [
  {
    id: "brief",
    path: "/api/x402/v1/brief",
    title: "Market brief",
    priceUsd: 0.01,
    deskUse: "The opening call: BTC/ETH/SOL/XRP prices, 24h/7d/30d moves, ranks, next-48h events, risk flags.",
    triggers: ["market", "price", "btc", "bitcoin", "eth", "ethereum", "sol", "xrp", "today", "moved", "state", "brief", "crypto"],
  },
  {
    id: "stablecoins",
    path: "/api/x402/v1/stablecoins",
    title: "Circle USDC and EURC snapshot",
    priceUsd: 0.02,
    deskUse: "Dry-powder gauge: USDC/EURC supply across Ethereum, Base and Arbitrum.",
    triggers: ["stablecoin", "usdc", "eurc", "circle", "liquidity", "dry powder", "supply"],
  },
  {
    id: "market-cap",
    path: "/api/x402/v1/market-cap",
    title: "BIQ Market Cap",
    priceUsd: 0.02,
    deskUse: "Size check: market caps and dominance for the covered majors.",
    triggers: ["market cap", "marketcap", "dominance", "size", "valuation", "rank"],
  },
  {
    id: "calendar",
    path: "/api/x402/v1/calendar",
    title: "Economic and crypto calendar",
    priceUsd: 0.03,
    deskUse: "The week ahead: CPI, jobs, PCE and crypto events that can move the tape.",
    triggers: ["calendar", "event", "cpi", "jobs", "fed", "fomc", "week ahead", "upcoming", "schedule", "macro"],
  },
  {
    id: "x402-market",
    path: "/api/x402/v1/x402-market",
    title: "x402 seller roster",
    priceUsd: 0.02,
    deskUse: "Meta-alpha: who is actually selling data over x402 and passing conformance.",
    triggers: ["x402", "seller", "micropayment", "agent economy", "conformance"],
  },
];

export function resourceById(id: string): CatalogResource {
  const found = RESOURCES.find((r) => r.id === id);
  if (!found) throw new Error(`Unknown catalog resource: ${id}`);
  return found;
}

/** Cheapest possible full desk sweep, USD. */
export const FULL_SWEEP_USD = RESOURCES.reduce((s, r) => s + r.priceUsd, 0);
