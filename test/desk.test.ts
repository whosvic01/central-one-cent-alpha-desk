import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fetchPaidResource, cheapestBaseAmountUsd,
  SpendCapError, MissingKeyError, UpstreamError, TermsError,
} from "../src/biq.js";
import { resourceById, RESOURCES, FULL_SWEEP_USD } from "../src/catalog.js";
import { SpendLedger, BudgetExceededError } from "../src/ledger.js";
import { planSpend } from "../src/planner.js";
import { formatDeskReport, summarizePayload } from "../src/report.js";

function paymentRequiredHeader(amountBaseUnits: string): string {
  return Buffer.from(JSON.stringify({
    x402Version: 2,
    accepts: [
      { scheme: "exact", network: "eip155:8453", amount: amountBaseUnits, asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e" },
      { scheme: "exact", network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", amount: amountBaseUnits },
    ],
  })).toString("base64");
}
const resp402 = (amount: string) =>
  new Response("{}", { status: 402, headers: { "payment-required": paymentRequiredHeader(amount) } });

// ---------- catalog ----------
test("catalog: five priced tools, full sweep under a dime", () => {
  assert.equal(RESOURCES.length, 5);
  assert.ok(FULL_SWEEP_USD <= 0.1, `full sweep $${FULL_SWEEP_USD}`);
  assert.equal(resourceById("brief").priceUsd, 0.01);
  assert.throws(() => resourceById("nope"), /Unknown catalog resource/);
});

// ---------- ledger ----------
test("ledger: tracks quoted vs paid, dry runs cost nothing", () => {
  const ledger = new SpendLedger(0.1);
  ledger.record({ resource: "brief", path: "/brief", quotedUsd: 0.01, paidUsd: 0.01, txHash: "0xabc", dryRun: false });
  ledger.record({ resource: "calendar", path: "/calendar", quotedUsd: 0.03, paidUsd: 0, txHash: null, dryRun: true });
  assert.equal(ledger.spentUsd, 0.01);
  assert.equal(ledger.quotedUsd, 0.04);
  assert.equal(ledger.remainingUsd, 0.09);
  assert.equal(ledger.paidCallCount, 1);
  assert.match(ledger.summaryLine(), /paid \$0\.0100/);
});

test("ledger: budget refusal happens before signing", () => {
  const ledger = new SpendLedger(0.02);
  ledger.assertAffordable(0.02);
  assert.throws(() => ledger.assertAffordable(0.03), BudgetExceededError);
  ledger.record({ resource: "brief", path: "/brief", quotedUsd: 0.01, paidUsd: 0.01, txHash: null, dryRun: false });
  assert.throws(() => ledger.assertAffordable(0.02), /only \$0\.0100/);
  assert.throws(() => new SpendLedger(0), /must be positive/);
});

// ---------- planner ----------
test("planner: plain market question buys only the one-cent brief", () => {
  const plan = planSpend("What is the state of the crypto market right now?", { budgetUsd: 0.1 });
  assert.deepEqual(plan.buy.map((r) => r.id), ["brief"]);
  assert.equal(plan.estimatedUsd, 0.01);
  assert.match(plan.rationale, /One cent is enough/);
});

test("planner: stablecoin + calendar question buys the triggered shelf", () => {
  const plan = planSpend("How is USDC stablecoin supply and what macro calendar events are coming?", { budgetUsd: 0.1 });
  const ids = plan.buy.map((r) => r.id);
  assert.ok(ids.includes("brief") && ids.includes("stablecoins") && ids.includes("calendar"), ids.join(","));
  assert.ok(plan.estimatedUsd <= 0.1);
  assert.ok(plan.skip.length > 0);
});

test("planner: tight budget trims extras, never the anchor", () => {
  const plan = planSpend("stablecoin usdc calendar cpi market cap dominance x402 seller", { budgetUsd: 0.03 });
  assert.ok(plan.estimatedUsd <= 0.03);
  assert.equal(plan.buy[0].id, "brief");
  assert.ok(plan.skip.some((s) => /bust/.test(s.reason) || /limit/.test(s.reason)));
});

// ---------- payment client: retry + taxonomy ----------
test("probe retries on 5xx with backoff, then succeeds", async () => {
  let calls = 0;
  const sleeps: number[] = [];
  const mockFetch = async () => (++calls < 3 ? new Response("boom", { status: 503 }) : resp402("10000"));
  const result = await fetchPaidResource(resourceById("brief"), {
    dryRun: true, fetchImpl: mockFetch as typeof fetch,
    sleepImpl: async (ms) => { sleeps.push(ms); },
  });
  assert.equal(result.attempts, 3);
  assert.deepEqual(sleeps, [250, 500]);
  assert.equal(result.quotedUsd, 0.01);
});

test("probe gives up after retries with UpstreamError code", async () => {
  const mockFetch = async () => new Response("boom", { status: 503 });
  await assert.rejects(
    fetchPaidResource(resourceById("brief"), {
      dryRun: true, fetchImpl: mockFetch as typeof fetch, sleepImpl: async () => {},
    }),
    (err: unknown) => err instanceof UpstreamError && err.code === "UPSTREAM" && err.status === 503,
  );
});

test("network errors on probe are retried, not fatal", async () => {
  let calls = 0;
  const mockFetch = async () => {
    if (++calls === 1) throw new Error("ECONNRESET");
    return resp402("20000");
  };
  const result = await fetchPaidResource(resourceById("stablecoins"), {
    dryRun: true, fetchImpl: mockFetch as typeof fetch, sleepImpl: async () => {},
  });
  assert.equal(result.quotedUsd, 0.02);
  assert.equal(result.attempts, 2);
});

test("error taxonomy: terms, cap, missing key carry stable codes", async () => {
  assert.throws(() => cheapestBaseAmountUsd("not-base64-json!!"), TermsError);
  const noHeader = async () => new Response("{}", { status: 402 });
  await assert.rejects(
    fetchPaidResource(resourceById("brief"), { dryRun: true, fetchImpl: noHeader as typeof fetch }),
    (err: unknown) => err instanceof TermsError && err.code === "TERMS",
  );
  const priceHike = async () => resp402("5000000"); // $5
  await assert.rejects(
    fetchPaidResource(resourceById("brief"), { dryRun: true, fetchImpl: priceHike as typeof fetch }),
    (err: unknown) => err instanceof SpendCapError && err.code === "SPEND_CAP",
  );
  const saved = process.env.X402_PRIVATE_KEY;
  delete process.env.X402_PRIVATE_KEY;
  try {
    await assert.rejects(
      fetchPaidResource(resourceById("brief"), { fetchImpl: (async () => resp402("10000")) as typeof fetch }),
      (err: unknown) => err instanceof MissingKeyError && err.code === "MISSING_KEY",
    );
  } finally { if (saved) process.env.X402_PRIVATE_KEY = saved; }
});

test("ledger integration: budget blocks a call the cap would allow", async () => {
  const ledger = new SpendLedger(0.015);
  const ok = await fetchPaidResource(resourceById("brief"), {
    dryRun: true, ledger, fetchImpl: (async () => resp402("10000")) as typeof fetch,
  });
  assert.equal(ok.quotedUsd, 0.01);
  // Dry run recorded but not spent; simulate a paid entry, then refuse.
  ledger.record({ resource: "brief", path: "/brief", quotedUsd: 0.01, paidUsd: 0.01, txHash: "0x1", dryRun: false });
  await assert.rejects(
    fetchPaidResource(resourceById("stablecoins"), {
      dryRun: true, ledger, fetchImpl: (async () => resp402("20000")) as typeof fetch,
    }),
    BudgetExceededError,
  );
});

// ---------- report ----------
test("report: shows plan, buys, skips, ledger receipt", async () => {
  const ledger = new SpendLedger(0.1);
  const plan = planSpend("USDC stablecoin supply and market state?", { budgetUsd: 0.1 });
  const results = [];
  for (const r of plan.buy) {
    results.push(await fetchPaidResource(r, {
      dryRun: true, ledger,
      fetchImpl: (async () => resp402(String(Math.round(r.priceUsd * 1e6)))) as typeof fetch,
    }));
  }
  const report = formatDeskReport({ question: "USDC stablecoin supply and market state?", plan, results, ledger });
  assert.match(report, /CENTRAL — the one-cent alpha desk/);
  assert.match(report, /SPEND PLAN/);
  assert.match(report, /BUY\s+Market brief/);
  assert.match(report, /skip/);
  assert.match(report, /LEDGER/);
  assert.match(report, /not investment advice/);
});

test("summarizePayload: defensive on nested and scalar data", () => {
  assert.deepEqual(summarizePayload("hello"), ["hello"]);
  const lines = summarizePayload({ btc: { price: 100, change: 2 }, events: [1, 2, 3] });
  assert.ok(lines.some((l) => l.includes("btc.price: 100")));
  assert.ok(lines.some((l) => l.includes("events: 3 items")));
  assert.ok(summarizePayload({ a: { b: { c: { d: 1 } } } }).length <= 6);
});
