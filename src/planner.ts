import { RESOURCES, type CatalogResource } from "./catalog.js";

/**
 * Budget-aware spend planning.
 *
 * Most x402 demos pay first and think never. CENTRAL prices the
 * question before it spends: it scores each catalog resource against
 * the question, always anchors on the $0.01 brief, adds only the
 * resources the question actually calls for, and refuses a plan that
 * busts the session budget — explaining, in plain language, what it
 * would buy, what it costs, and what it is deliberately not buying.
 */

export interface SpendPlan {
  /** Resources the desk will pay for, cheapest-anchor first. */
  buy: CatalogResource[];
  /** Resources considered and skipped, with the reason. */
  skip: Array<{ resource: CatalogResource; reason: string }>;
  /** Estimated total, USD, at catalog prices. */
  estimatedUsd: number;
  /** Human-readable justification the agent can quote to the user. */
  rationale: string;
}

export function planSpend(
  question: string,
  opts: { budgetUsd: number; maxResources?: number } = { budgetUsd: 0.1 },
): SpendPlan {
  const q = ` ${question.toLowerCase()} `;
  const maxResources = opts.maxResources ?? 3;

  const scored = RESOURCES.map((resource) => {
    const hits = resource.triggers.filter((t) => q.includes(t)).length;
    return { resource, hits };
  });

  // The brief is the anchor: one cent, always worth it for market context.
  const brief = scored.find((s) => s.resource.id === "brief")!;
  const extras = scored
    .filter((s) => s.resource.id !== "brief" && s.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.resource.priceUsd - b.resource.priceUsd);

  const buy: CatalogResource[] = [];
  const skip: SpendPlan["skip"] = [];
  let estimatedUsd = 0;

  const consider = (resource: CatalogResource, why: string) => {
    if (buy.length >= maxResources) {
      skip.push({ resource, reason: `desk limit of ${maxResources} paid calls per question` });
      return;
    }
    if (estimatedUsd + resource.priceUsd > opts.budgetUsd + 1e-9) {
      skip.push({
        resource,
        reason: `$${resource.priceUsd.toFixed(2)} would bust the $${opts.budgetUsd.toFixed(2)} session budget`,
      });
      return;
    }
    buy.push(resource);
    estimatedUsd = Math.round((estimatedUsd + resource.priceUsd) * 1e6) / 1e6;
    void why;
  };

  consider(brief.resource, "anchor");
  for (const { resource } of extras) consider(resource, "triggered");
  for (const { resource, hits } of scored) {
    if (resource.id !== "brief" && hits === 0) {
      skip.push({ resource, reason: "question does not call for it" });
    }
  }

  const buyList = buy.map((r) => `${r.title} ($${r.priceUsd.toFixed(2)})`).join(", ");
  const rationale =
    buy.length === 1
      ? `One cent is enough: ${buyList}. Nothing else in the catalog earns its price for this question.`
      : `Worth $${estimatedUsd.toFixed(2)}: ${buyList}. ` +
        `Skipping ${skip.length} resource${skip.length === 1 ? "" : "s"} that would not change the answer.`;

  return { buy, skip, estimatedUsd, rationale };
}
