import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cheapestBaseAmountUsd,
  assertWithinCap,
  fetchMarketBrief,
  SpendCapError,
  PaymentError,
} from "../src/biq.js";

function paymentRequiredHeader(amountBaseUnits: string): string {
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepts: [
        { scheme: "exact", network: "eip155:8453", amount: amountBaseUnits, asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e" },
        { scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: amountBaseUnits },
      ],
    }),
  ).toString("base64");
}

test("cheapestBaseAmountUsd converts USDC base units to dollars", () => {
  assert.equal(cheapestBaseAmountUsd(paymentRequiredHeader("10000")), 0.01);
  assert.equal(cheapestBaseAmountUsd(paymentRequiredHeader("250000")), 0.25);
});

test("spend cap refuses over-cap and zero amounts", () => {
  assertWithinCap(0.01, 0.05);
  assert.throws(() => assertWithinCap(0.5, 0.05), SpendCapError);
  assert.throws(() => assertWithinCap(0, 0.05), SpendCapError);
});

test("dry-run verifies 402 terms and pays nothing", async () => {
  const mockFetch = async () =>
    new Response(JSON.stringify({ error: "Payment required" }), {
      status: 402,
      headers: { "payment-required": paymentRequiredHeader("10000") },
    });
  const result = await fetchMarketBrief({ dryRun: true, fetchImpl: mockFetch as typeof fetch });
  assert.equal(result.dryRun, true);
  assert.equal(result.paidUsd, 0);
  assert.equal(result.txHash, null);
});

test("dry-run still enforces the cap on a price hike", async () => {
  const mockFetch = async () =>
    new Response("{}", {
      status: 402,
      headers: { "payment-required": paymentRequiredHeader("5000000") }, // $5.00
    });
  await assert.rejects(
    fetchMarketBrief({ dryRun: true, fetchImpl: mockFetch as typeof fetch }),
    SpendCapError,
  );
});

test("missing wallet key fails with a clear, actionable error", async () => {
  const mockFetch = async () =>
    new Response("{}", {
      status: 402,
      headers: { "payment-required": paymentRequiredHeader("10000") },
    });
  const saved = process.env.X402_PRIVATE_KEY;
  delete process.env.X402_PRIVATE_KEY;
  try {
    await assert.rejects(
      fetchMarketBrief({ fetchImpl: mockFetch as typeof fetch }),
      PaymentError,
    );
  } finally {
    if (saved) process.env.X402_PRIVATE_KEY = saved;
  }
});

test("unexpected status is surfaced, not swallowed", async () => {
  const mockFetch = async () => new Response("boom", { status: 503 });
  await assert.rejects(
    fetchMarketBrief({ dryRun: true, fetchImpl: mockFetch as typeof fetch }),
    /503/,
  );
});
