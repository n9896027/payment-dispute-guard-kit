# Payment Dispute Guard Kit

Replay a refund request that arrives while a charge is disputed. Inspect the response, the money that moved and the exact delivery that changed the ledger. This source-only lab runs offline with Node.js and synthetic data. It has no runtime dependencies.

![An open dispute blocks a refund and leaves the ledger unchanged](evidence/1440-hold.png)

## Try a three-event race

Use Node.js 22 or later. The recorded run used Node.js 26 on macOS arm64. No package installation or service account is needed.

```sh
node bin/dispute-guard.mjs replay 01-open
node bin/dispute-guard.mjs verify --json
node bin/dispute-guard.mjs bench --rounds 100 --json
```

The first command shows what happens to a USD 42.00 request against a USD 120.00 capture with a USD 3.60 fee.

```text
1 charge.captured HTTP 200 captured amount=- net=11640
2 dispute.open HTTP 200 opened amount=- net=11640
3 refund.request HTTP 409 charge_dispute_open amount=4200 net=11640
```

Here HTTP 409 represents the response of a **simulated refund endpoint**. Webhook delivery acknowledgments are outside this model. No payment, account operation or HTTP response is actually sent by the CLI.

Open [dist/dashboard.html](dist/dashboard.html) from disk in a browser. Choose a risk and an envelope style, reverse the order or select any step. **Replay** starts at the capture. The ledger and normalized event follow the selected step. On a phone, use **Browse scenarios** to change cases.

## Cases worth trying

| Family | IDs | Question |
| --- | --- | --- |
| Open dispute | 01–05 | Can two agents, a retry or a final cent slip through the hold? |
| Delivery order | 06–10 | Can a repeated credit or stale opening change the outcome? |
| Resolution | 11–15 | Does a win release the hold and a loss require human review? |
| Refund cap | 16–20 | What survives a split refund, an excessive debit or a value beyond safe integers? |
| Currency | 21–25 | Are extra decimals, fractional yen and mixed currencies rejected? |

All 25 fixtures use invented identifiers. Stripe, Paddle and Creem describe illustrative envelope shapes only. The event names, revisions, amounts and policies are lab conventions. They carry no claim of compatibility or endorsement. See [the fixture contract](scenarios/README.md) and [independent expected results](scenarios/truth.json).

## Read the results

- `replay 11-resolution --json` verifies a named scenario, including the first blocked attempt and a fresh request after a win.
- `replay scenarios/11-resolution.json --json` simulates a file and returns `verified: false`. Pass synthetic local files only.
- `verify` enforces the complete inventory. It compares each status, reason and attempted minor amount, reconstructs every intermediate balance from the independent decisions and checks the final state.
- `bench` verifies once, then times in-memory replays. Use 1 to 9,999 rounds. Results exclude file reads, the oracle check, database contention and network latency.
- Every command supports `--json`. Exit 1 indicates a malformed stream, invalid invocation or failed verification. A modeled denial can be a correct outcome. Inspect individual statuses before interpreting the result.

All stored monetary results are **strings in minor units**. Arithmetic uses BigInt. The lab retains the original fee and assigns outstanding principal to loss when a dispute is lost.

```text
gross = refunded + loss + fee + net
0 <= refunded + loss <= gross
```

Net may be negative after a full refund. No currency conversion, fee reversal, dispute fee, tax, payout or account suspension is modeled. A loss always sets `manualReview: true` and `accountAction: "none"`.

## Reproduce the evidence

```sh
node scripts/build.mjs --check
node --test --test-reporter=spec tests/*.test.mjs
node scripts/negative.mjs
shasum -a 256 -c SHA256SUMS
```

[Verification](evidence/verify.json) covers 102 deliveries. [Negative controls](evidence/negative.json) forge successful receipts during a hold and alter individual requests by one cent or yen. [CLI tests](tests/cli.test.mjs) disable the hold in a disposable copy and require a failing exit. [Browser measurements](evidence/browser.json) cover desktop and simulated mobile layouts. See [CONTRIBUTING.md](CONTRIBUTING.md) to rebuild the page or repeat browser checks.

## Scope and data handling

This is a sequential, in-memory regression model for one charge. It cannot guarantee atomicity across workers or validate authentic provider notifications. Review [SECURITY.md](SECURITY.md) before adapting a fixture. The CLI reads local files and prints results. The page embeds verified traces and uses no telemetry, remote resources or persistent storage.

For the separate task of reviewing bank statements offline, see [StatementLocal](https://statementlocal.app/). The kit has no integration with that product.

[MIT license](LICENSE)
