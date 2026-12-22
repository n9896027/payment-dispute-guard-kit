# Fixture contract

Each numbered JSON file is a complete stream. The array order is delivery order. A capture must establish one charge. Subsequent records refer to that same charge and at most one dispute. Unknown fields stop the replay. Identifiers are 1–64 ASCII letters, digits, underscores or hyphens.

| Style | Delivery ID | Action | Payload |
| --- | --- | --- | --- |
| Stripe | id | type | data.object |
| Paddle | event_id | event_type | data |
| Creem | id | eventType | object |

The action strings below are synthetic in all styles. A refund request represents a local command interleaved with incoming events. No raw vendor webhook is accepted.

| Action | Payload fields beyond charge and currency | Meaning |
| --- | --- | --- |
| charge.captured | amount, fee | Positive principal with a nonnegative fee up to the principal |
| dispute.open | dispute, revision | Put new credits on hold |
| dispute.won | dispute, revision | Resolve in favor of the merchant |
| dispute.lost | dispute, revision | Allocate the outstanding principal to loss and require review |
| refund.request | refund, amount | Attempt a credit with a logical request ID |

Amounts are major-unit decimal strings. Use exactly two decimals for USD, EUR and GBP, or whole digits for JPY. Up to 30 digits may precede the decimal point. Reject leading zeroes except the single zero, signs, exponent notation, numeric JSON amounts and whitespace. No rounding occurs. Invalid refund precision, zero amounts and supported but mismatched currencies produce a 422 denial. Invalid captures, unknown currencies, unrelated charges and malformed records abort the stream.

## Delivery rules

1. Require a unique delivery ID per distinct payload. A second ID for the same logical refund cannot post a second debit. Reusing either identity with changed data aborts replay.
2. Dispute revisions are positive safe integers scoped to the case. Older notices cannot rewind it. A terminal decision may arrive before its opening. Contradictory revisions abort. A win reported after loss is refused while review stays active. A loss reported after win aborts replay to prevent further credits on contradictory evidence.
3. A well-formed positive request in the charge currency during a hold returns HTTP 409 with `charge_dispute_open`. A denied request keeps its identity. After a win use a fresh request ID for a new decision. Retries of accepted credits never post again.
4. A new request after loss returns 409 with `manual_review`. A request above the available principal returns 409 with `exceeds_balance`. Denials leave monetary balances intact.

## Oracle

Each entry in [truth.json](truth.json) specifies provider, currency, ordered decision triples and final balances. A triple is `[status, reason, requestedMinor]`. The last field is null for non-refund events and amounts that cannot be compared in the charge currency. The oracle is authored separately from the engine. Never regenerate it by recording a run.

For case 10, 5,410 pence captured less 161 in fees and 410 refunded leaves 4,839. For case 13, 7,550 pence captured less 1,550 refunded leaves 6,000 in dispute loss and a net of −220 after fees. Check both the final value and the order of intermediate changes.
