import { fetchMarketBrief, fetchPaidResource } from "./biq.js";
import { RESOURCES, FULL_SWEEP_USD } from "./catalog.js";
import { SpendLedger } from "./ledger.js";
import { planSpend } from "./planner.js";
import { formatDeskReport } from "./report.js";
import { runDesk } from "./agent.js";
import { ResponseCache } from "./cache.js";
import type { PaidResult } from "./biq.js";

const dryRun = process.env.BIQ_DRY_RUN === "1";
const [command, ...rest] = process.argv.slice(2);
const budgetUsd = Number(process.env.BIQ_BUDGET_USD ?? "0.10");

async function main(): Promise<void> {
  // One-command paid path, preserved exactly. No LLM key needed.
  // Clone, set X402_PRIVATE_KEY, `npm run brief`, one $0.01 call completes.
  if (command === "brief" || command === undefined) {
    const result = await fetchMarketBrief({ dryRun });
    console.log(JSON.stringify(result.data, null, 2));
    if (result.guard) console.log(`[guard] ${result.guard.verdict} — ${result.guard.detail}`);
    console.log(
      result.dryRun
        ? "\n[dry-run] Payment requirements verified. Nothing signed, nothing paid."
        : `\n[paid] $${result.paidUsd.toFixed(2)} USDC via x402 on Base. Tx: ${result.txHash ?? "(see wallet history)"}`,
    );
    return;
  }

  // The desk without an LLM: plan the spend, buy the data, print the
  // formatted report with ledger receipt. Judges can run this with
  // only a funded wallet — or with BIQ_DRY_RUN=1 and no wallet at all.
  if (command === "desk") {
    const question = rest.join(" ") || "What is the state of the crypto market right now?";
    const ledger = new SpendLedger(budgetUsd);
    const plan = planSpend(question, { budgetUsd });
    const results = [];
    const cache = new ResponseCache<PaidResult>();
    for (const resource of plan.buy) {
      results.push(await fetchPaidResource(resource, { dryRun, ledger, cache }));
    }
    console.log(formatDeskReport({ question, plan, results, ledger }));
    return;
  }

  // Full agent: Vercel AI SDK model, priced tools, justified spend.
  if (command === "ask") {
    const question = rest.join(" ") || "What is the state of the crypto market right now?";
    const run = await runDesk(question, { dryRun, budgetUsd });
    console.log(
      formatDeskReport({
        question, plan: run.plan, results: run.results, ledger: run.ledger, answer: run.answer,
      }),
    );
    return;
  }

  if (command === "catalog") {
    console.log("CENTRAL toolset (live Blockchain IQ x402 catalog, verified 2026-12-13):");
    for (const r of RESOURCES) {
      console.log(`  $${r.priceUsd.toFixed(2)}  ${r.title.padEnd(36)} ${r.path}`);
      console.log(`         ${r.deskUse}`);
    }
    console.log(`  Full sweep: $${FULL_SWEEP_USD.toFixed(2)} · session budget: $${budgetUsd.toFixed(2)}`);
    return;
  }

  console.error('Usage: npm run brief | npm run desk -- "question" | npm start -- ask "question" | npm run catalog');
  process.exit(1);
}

main().catch((err) => {
  const code = (err as { code?: string })?.code;
  console.error(`Error${code ? ` [${code}]` : ""}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
