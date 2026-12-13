import type { PaidResult } from "./biq.js";
import type { SpendLedger } from "./ledger.js";
import type { SpendPlan } from "./planner.js";

/**
 * The desk report: a formatted terminal briefing that shows its work —
 * what was bought, what it cost, what was skipped and why, and the
 * auditable ledger receipt. In a contest where judges clone and run
 * the thing, the output IS the pitch.
 */

const WIDTH = 68;
const rule = (ch = "─") => ch.repeat(WIDTH);

function money(n: number): string {
  return `$${n.toFixed(4)}`;
}

/** Pull a few human lines out of an unknown payload, defensively. */
export function summarizePayload(data: unknown, maxLines = 6): string[] {
  if (data === null || typeof data !== "object") return [String(data)];
  const obj = data as Record<string, unknown>;
  const lines: string[] = [];
  const walk = (value: unknown, prefix: string, depth: number) => {
    if (lines.length >= maxLines || depth > 2) return;
    if (Array.isArray(value)) {
      lines.push(`${prefix}: ${value.length} item${value.length === 1 ? "" : "s"}`);
      if (value.length && typeof value[0] === "object") walk(value[0], `${prefix}[0]`, depth + 1);
      return;
    }
    if (value !== null && typeof value === "object") {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (lines.length >= maxLines) return;
        if (v === null || typeof v !== "object") lines.push(`${prefix}${k}: ${String(v).slice(0, 72)}`);
        else if (Array.isArray(v)) walk(v, `${prefix}${k}`, depth + 1);
        else walk(v, `${prefix}${k}.`, depth + 1);
      }
      return;
    }
    lines.push(`${prefix}${String(value).slice(0, 72)}`);
  };
  walk(obj, "", 0);
  return lines.slice(0, maxLines);
}

export function formatDeskReport(args: {
  question: string;
  plan: SpendPlan;
  results: PaidResult[];
  ledger: SpendLedger;
  answer?: string;
}): string {
  const { question, plan, results, ledger, answer } = args;
  const out: string[] = [];
  out.push(rule("═"));
  out.push("  CENTRAL — the one-cent alpha desk");
  out.push("  Pays for its own data via x402 · USDC on Base · Blockchain IQ");
  out.push(rule("═"));
  out.push(`  Q: ${question}`);
  out.push("");
  out.push("  SPEND PLAN");
  out.push(`  ${plan.rationale}`);
  for (const r of plan.buy) {
    out.push(`    BUY   ${r.title.padEnd(38)} ${money(r.priceUsd)}  ${r.path}`);
  }
  for (const s of plan.skip) {
    out.push(`    skip  ${s.resource.title.padEnd(38)} ${money(s.resource.priceUsd)}  (${s.reason})`);
  }
  out.push("");
  out.push("  DATA BOUGHT");
  for (const result of results) {
    const tag = result.cacheHit
      ? "cache hit, $0 paid"
      : result.dryRun ? "dry-run, $0 paid" : `paid ${money(result.paidUsd)}`;
    out.push(`  ▸ ${result.resource.title} — quoted ${money(result.quotedUsd)}, ${tag}` +
      (result.txHash ? `, tx ${result.txHash}` : "") +
      (result.guard ? ` · guard ${result.guard.verdict}` : "") +
      (result.framing.suspicious
        ? ` · ⚠ ${result.framing.flags.length} injection flag(s): ${result.framing.flags.map((f) => f.pattern).join(", ")}`
        : ""));
    for (const line of summarizePayload(result.data)) out.push(`      ${line}`);
  }
  if (answer) {
    out.push("");
    out.push("  DESK NOTE");
    for (const line of answer.split("\n")) out.push(`  ${line}`);
  }
  out.push("");
  out.push(rule());
  out.push(`  LEDGER  ${ledger.summaryLine()}`);
  out.push("  Market data and analysis, not investment advice. Source: Blockchain IQ.");
  out.push(rule("═"));
  return out.join("\n");
}
