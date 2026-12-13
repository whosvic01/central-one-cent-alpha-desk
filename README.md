# CENTRAL — the one-cent alpha desk

**An agent that prices the question before it spends a cent.**

CENTRAL is a budget-aware alpha desk built on the **Vercel AI SDK**. It pays
for its own market data over **x402** (USDC on Base) from the
[Blockchain IQ catalog](https://www.blockchainiq.co/api/x402/v1) — but unlike
the usual demo that pays first and thinks never, CENTRAL:

1. **Plans the spend.** Every question is priced against a five-resource
   paid toolset ($0.01–$0.03 each, verified live). It buys only what the
   question calls for and explains what it skipped and why.
2. **Enforces two locks before signing.** A per-call cap refuses price
   hikes; a session budget refuses death by a thousand one-cent cuts.
   Both checks run before any signature exists.
3. **Runs a pre-sign firewall + counterparty guard (v2).** Payee, asset,
   network, scheme, and catalog price are pinned — a redirected payee
   or a price spike is refused, never signed. Before paying, the desk
   also asks the Base USDC contract whether the payee is on Circle's
   blacklist or the token is paused (read-only, no key): PROCEED /
   CAUTION / HOLD, and HOLD blocks signing.
4. **Keeps a tamper-evident ledger.** Every call records quoted price,
   amount paid, and settlement tx hash, hash-chained to the previous
   entry — edit history and the chain breaks. Every report ends with
   the receipt and the chain verdict.
5. **Refuses to burn money twice.** Identical calls inside the cache
   TTL are served at $0 and noted in the ledger as cache hits.
6. **Treats paid data as untrusted.** Payloads are screened for
   prompt-injection patterns; suspicious fields are flagged in the
   result envelope, never executed.
7. **Justifies its spend.** In agent mode each tool call carries a
   one-sentence justification of why the data is worth its price, and the
   answer closes with a cost receipt. An agent that can explain what its
   information cost is the whole point of x402.

Entry for the Blockchain IQ Happy Holidays Build Contest, **Vercel AI SDK**
slot.

## Judge quickstart (60 seconds)

```bash
npm install
cp .env.example .env        # set X402_PRIVATE_KEY (dedicated wallet, ~$0.10 USDC on Base)
set -a; source .env; set +a
npm run brief               # one paid call: $0.01 Market brief, tx hash printed
```

No LLM key needed for `brief` or `desk`. No wallet handy? Verify the live
payment terms for free:

```bash
npm run dry-run             # probes the real endpoint, checks cap, pays nothing
BIQ_DRY_RUN=1 npm run desk -- "USDC supply and macro calendar this week?"
npm test                    # 30 tests
```

## The desk

```bash
npm run desk -- "USDC stablecoin supply, macro calendar events, and the state of the crypto market?"
```

Real output (dry-run against the live endpoints + live counterparty
guard, 2026-12-13):

```
════════════════════════════════════════════════════════════════════
  CENTRAL — the one-cent alpha desk
  Pays for its own data via x402 · USDC on Base · Blockchain IQ
════════════════════════════════════════════════════════════════════
  Q: USDC supply and macro calendar this week?

  SPEND PLAN
  Worth $0.06: Market brief ($0.01), Circle USDC and EURC snapshot ($0.02),
  Economic and crypto calendar ($0.03). Skipping 2 resources that would
  not change the answer.
    BUY   Market brief                           $0.0100  /api/x402/v1/brief
    BUY   Circle USDC and EURC snapshot          $0.0200  /api/x402/v1/stablecoins
    BUY   Economic and crypto calendar           $0.0300  /api/x402/v1/calendar
    skip  BIQ Market Cap                         $0.0200  (question does not call for it)
    skip  x402 seller roster                     $0.0200  (question does not call for it)

  DATA BOUGHT
  ▸ Market brief — quoted $0.0100, dry-run, $0 paid · guard PROCEED
  ▸ Circle USDC and EURC snapshot — quoted $0.0200, dry-run, $0 paid · guard PROCEED
  ▸ Economic and crypto calendar — quoted $0.0300, dry-run, $0 paid · guard PROCEED

────────────────────────────────────────────────────────────────────
  LEDGER  3 calls · quoted $0.0600 · paid $0.0000 · budget $0.10 · remaining $0.1000 · chain verified
  Market data and analysis, not investment advice. Source: Blockchain IQ.
════════════════════════════════════════════════════════════════════
```

Full agent mode (Vercel AI SDK + Gemini, priced tools, justified spend):

```bash
npm start -- ask "Is dry powder building up, and what events could move BTC this week?"
npm run catalog             # the priced toolset
```

## The toolset

Drawn from the live catalog (63 resources); CENTRAL stocks only the
cheapest useful shelf. A full sweep costs exactly **$0.10**.

| Price | Resource | Desk use |
|------:|----------|----------|
| $0.01 | Market brief | Opening call: BTC/ETH/SOL/XRP, moves, ranks, 48h events, risk flags |
| $0.02 | USDC/EURC snapshot | Dry-powder gauge across Ethereum, Base, Arbitrum |
| $0.02 | BIQ Market Cap | Size and dominance check |
| $0.03 | Economic calendar | CPI, jobs, PCE, crypto events — the week ahead |
| $0.02 | x402 seller roster | Meta-alpha: who sells data over x402 and passes conformance |

Catalog prices are planning estimates. The amount actually paid always
comes from the server's `PAYMENT-REQUIRED` header and is checked against
cap + budget before signing.

## CENTRAL vs a bare x402 wrapper

| Capability | Bare `@x402/fetch` wrapper | CENTRAL v2 |
|---|---|---|
| Pays for data via x402 | ✅ | ✅ |
| Prices the question, plans spend under a budget | ❌ pays first | ✅ planner + rationale |
| Per-call cap + session budget before signing | ❌ / cap only | ✅ both locks |
| Pinned payee / asset / network / scheme | ❌ signs what server says | ✅ firewall, checked twice (probe + signing fetch) |
| Price-spike refusal vs catalog price | ❌ | ✅ |
| Counterparty guard (Circle blacklist / token pause) | ❌ | ✅ PROCEED / CAUTION / HOLD |
| Anti-burn cache (repeat call = $0) | ❌ | ✅ TTL cache, ledger-noted |
| Tamper-evident audit ledger | ❌ | ✅ sha256 hash chain + verify |
| Prompt-injection screening of paid payloads | ❌ | ✅ flagged in envelope |
| Justified spend + cost receipt | ❌ | ✅ |

## Architecture

```mermaid
flowchart LR
    Q[Question] --> P[Planner<br/>prices the question]
    P -->|spend plan + rationale| A[Vercel AI SDK agent<br/>priced tools, justified calls]
    P -->|desk mode: no LLM| D[Desk runner]
    A --> C[x402 client]
    D --> C
    C -->|1 probe unpaid, retry 5xx only| S[Blockchain IQ API]
    S -->|402 PAYMENT-REQUIRED| C
    C -->|2 cap + budget check<br/>before signing| L[(Spend ledger)]
    C -->|3 EIP-3009 signature| F[x402 facilitator<br/>settles USDC on Base]
    F -->|4 data + PAYMENT-RESPONSE tx| R[Desk report<br/>plan · data · ledger receipt]
    L --> R
```

Safety order of operations, identical for every resource:

1. **Probe unpaid.** Retries with exponential backoff apply only here —
   retrying after a signature could double-pay, so it never happens.
2. **Firewall.** The Base (`eip155:8453`) option must match every pin:
   scheme `exact`, asset = Base USDC, payee = Blockchain IQ's pinned
   address (discovered from live 402 terms 2026-12-13), and price at
   or below catalog. Any mismatch refuses before signing — and the
   check runs again inside the signing fetch, on the exact 402 the
   client sees, so terms can't be swapped after the probe.
3. **Two locks + guard.** Per-call cap (`BIQ_MAX_SPEND_USD`, default
   $0.05) and session budget (`BIQ_BUDGET_USD`, default $0.10) refuse
   before signing; then the counterparty guard checks Circle's
   blacklist and the USDC pause flag via read-only `eth_call`. HOLD
   blocks; an RPC outage is CAUTION, never a crash.
4. **Sign and settle.** EIP-3009 `transferWithAuthorization` via the
   official `@x402/fetch` + `@x402/evm` client; the facilitator settles,
   so the payer needs **USDC only — no ETH for gas**.
5. **Screen + ledger.** The payload is screened for injection patterns
   and flagged in the envelope; quoted, paid, tx hash, guard verdict,
   and flags are recorded in the hash-chained ledger. Repeat calls
   inside the cache TTL (`BIQ_CACHE_TTL_MS`, default 5 min) skip all
   of this at $0.

Failures carry a stable error taxonomy (`FIREWALL`, `GUARD_HOLD`,
`SPEND_CAP`, `BUDGET_EXCEEDED`, `MISSING_KEY`, `TERMS`, `UPSTREAM`,
`PAYMENT`) so a redirected payee is never confused with a dead server.

## Security

- No secrets in this repository. The paying key comes from
  `X402_PRIVATE_KEY` in the environment; `.env` is gitignored.
- Use a dedicated low-balance wallet: ~$0.10 USDC on Base covers a full
  sweep or ten briefs. Even a compromised key can only lose that.
- The cap and budget are enforced client-side before signing, so a
  hostile or buggy server cannot drain the wallet by repricing.
- Payee/asset/network/scheme pins mean a compromised endpoint cannot
  redirect payment to a stranger's wallet; a legitimate payee rotation
  fails loudly until the pin is updated after out-of-band verification.
- Paid payloads are framed as untrusted data and screened for
  injection patterns before the model sees them.
- Dry-run mode verifies live terms with no key and no signature.

## Tests

```bash
npm test          # 30 tests
npm run typecheck
```

Coverage: price parsing, cap refusal on price hike, budget refusal,
ledger accounting, planner buy/skip logic under tight budgets, probe
retry/backoff, error taxonomy codes, report formatting, dry-run against
mocked 402s — plus v2: firewall pins (payee/asset/scheme/network/spike),
anti-burn cache hits and TTL, hash-chain tamper detection, counterparty
guard verdicts including RPC failure, and injection screening. The live
dry-run path is exercised against the real Blockchain IQ endpoints and
the real Base USDC contract.

## Layout

- `src/catalog.ts` — the priced toolset, verified against the live catalog.
- `src/planner.ts` — budget-aware spend planning with rationale.
- `src/ledger.ts` — hash-chained spend ledger and budget lock.
- `src/firewall.ts` — pre-sign pins: payee, asset, network, scheme, price.
- `src/guard.ts` — counterparty guard: Circle blacklist + USDC pause.
- `src/cache.ts` — anti-burn TTL cache.
- `src/framing.ts` — untrusted-data injection screening.
- `src/biq.ts` — x402 payment client: probe/retry, cap + budget checks,
  signed retry, receipt parsing, error taxonomy.
- `src/agent.ts` — CENTRAL: Vercel AI SDK agent with priced, justified tools.
- `src/report.ts` — formatted desk report with ledger receipt.
- `src/index.ts` — CLI: `brief` · `desk` · `ask` · `catalog`.
- `test/` — payment-safety and desk-behaviour tests.

## Notes

Market data and analysis, not investment advice. Data: Blockchain IQ.
License: MIT.
