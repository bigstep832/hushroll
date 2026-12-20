# Hushroll · MVP interfaces v1

### Report automation extensions

The single-user loopback service supports `GET /api/review/current`. It returns the active order, otherwise the most recent order, 404 for an empty store, or 409 when older data contains multiple active orders. Never infer payment from the existence of an order.

Clients may send a random 24–128 character base64url `Idempotency-Key` header when creating an invoice. Reusing a key with identical terms recovers its invoice. Changing terms or opening a second active checkout returns 409. Recovery is available without spending credits.

Optional `auto_generate` fields are `model`, `listing_id`, `max_charge_cents`, `fee_zats` and `expires_at` (Unix seconds, at most 30 minutes ahead). Show the exact two-field summary, model, fee, deadline and ceiling and obtain separate explicit consent for one call. Quote model, listing and cap from configured service config. The new fields are local order metadata and never enter the inference prompt. Legacy consent does not enable background generation. Revoke using `POST /api/review/orders/{id}/revoke` with an empty JSON object before reservation. An expired or revoked authorization cannot trigger inference.

In `wallet_scan` mode the worker may return `wallet_verified` or `payment_exception`. The latter blocks further payment on that checkout and requires reconciliation. An empty or timed-out scan is never positive evidence. See [worker setup](review-worker.md).

Use this contract in all three feature branches. Coordinate any breaking change with the lead in a separate PR. Everything runs on Zcash Testnet with synthetic data. The integrated product is a local employer demo. It is not a bank or custody service.

## Browser boundary
`plan(rows, rate)` in web/pay.js remains the pure shared entry point.
- rows: array of [integer amount_kzt, string testnet unified address], 1–10.
- rate: positive safe integer KZT per TAZ, illustrative manual quote. No live exchange or conversion implied.
- output: {batch: string, singles: string[], amounts: string[]} with eight decimal places. Can add optional amount_zats and total_zats as *decimal strings*, not BigInt in JSON. Never float-convert blockchain amounts. Round each line to nearest zat (ties upward). Rate, amount and address must be re-reviewed if edited. Wallet verifies address and shielded route.
- payroll total is sum of computed per-line zats; fees separate and only confirmed by wallet.
- local-only employee table; do not put addresses, names, salaries, raw URI or wallet transaction list into backend requests. No analytics/tracking, external fonts, prompt messages or persistent records containing private amounts.
- baseline default 1,000,000 KZT, budget cap 1,100,000. Current 1,050,000 => change_pct 5, over_budget false. Next scenario 1,150,000 => 15, true. Summary for export after consent, >=3 rows: {change_pct: int, over_budget: boolean}. No other summary fields. If baseline <=0 no report. Bookkeeping calculations are deterministic, AI reviews only.

## Server
Same-origin frontend on http://127.0.0.1:8000. FastAPI app at service/app.py; serving assets after API routes. Bind loopback. Only app origin accepted for write endpoints, require JSON, guard Host, no CORS wildcard. Local single-user demo with fictional data. Do not expose to the internet. Public deployment would require authentication and tenant isolation.

The foundation serves the existing payroll page and reports both paid-review capabilities as disabled. The review routes return `503 not_configured` until the backend branch wires a real order store, verification and inference. Invalid JSON or request fields use sanitized errors. Import and extend the foundation app from the backend branch.

Shared client routes and exact shape:
| Method | Path | Purpose |
|---|---|---|
| GET | /api/health | Local server basic status |
| GET | /api/config | Public config and capabilities |
| POST | /api/review/orders | Allocate one report invoice |
| GET | /api/review/orders/{id} | Read current order state |
| POST | /api/review/orders/{id}/refresh | Refresh confirmation via configured provider (manual mode retains state) |
| POST | /api/review/orders/{id}/generate | Request one AI review after payment confirmation |
| GET | /api/review/orders/{id}/result | Read final result if present |

```json
{"ok": true, "mode":"testnet"}
```
Config response example (values depend on actual setup, never imply configured if not):
```json
{"network":"testnet", "payment_mode":"manual", "report_fee_zats":100000, "inference_configured":false, "payments_configured":false}
```
Create order request (strict schema, extra fields forbidden, consent checked):
```json
{"summary":{"change_pct":5,"over_budget":false},"consent":true}
```
Create order, read and refresh responses return a common shape:
```json
{
  "id":"<opaque random order id>",
  "state":"awaiting_payment",
  "network":"testnet",
  "expected_zats":100000,
  "payment_mode":"manual",
  "payment_uri":null,
  "checkout_url":null,
  "verification":null,
  "expires_at":"<UTC ISO timestamp>",
  "message":"<short UI-safe status>",
  "result_available":false
}
```
Fields payment_uri or checkout_url become non-null only after actual allocation of a valid Testnet service address/invoice. The manual fallback is pre-provisioned, separate verified address per order. If no address pool/provider is configured, 503, no fictitious invoice. URLs from provider validated (HTTPS + known host). Order identifiers high entropy; local mode only.
```json
{"error":{"code":"payment_required","message":"Confirmed service payment required."}}
```
Status codes: 400 bad request / state; 404 unknown order; 409 idempotency conflict/reused payment; 422 invalid schema; 503 integration not configured; 502 provider failure. Sanitize provider errors. No raw tokens or payload echoes. Existing FastAPI validation shape can temporarily be handled by UI; never echo sensitive values.
generate request empty JSON; repeated calls while generating/completed return current state and do not place another order. On documented provider timeout return needs_reconciliation. Client refreshes/reads; no auto-regeneration. Do not invent completion if unavailable.
Result 200 only when completed:
```json
{"id":"<order id>","text":"<actual Overpay answer>","model":null,"charged_cents":null}
```
Optional metadata only from verified provider response. Escape as plain text, no unsafe innerHTML. Display untrusted output as advisory review. A repeated GET is free and has no effect. Render error if generation fails.

## State machine and ownership
```mermaid
stateDiagram-v2
    [*] --> awaiting_payment
    awaiting_payment --> payment_confirmed
    awaiting_payment --> expired
    payment_confirmed --> generating
    generating --> completed
    generating --> needs_reconciliation
    generating --> failed
    needs_reconciliation --> completed
    needs_reconciliation --> failed
```
verification is null or "provider_confirmed"/"operator_verified". No paid state based on client input. Require provider confirmation in the assigned invoice and matching network, address and amount (fail closed if unable to verify). If provider cannot validate these directly, manual mode. Handle underpayment, duplicate, expired and late payments by operator reconciliation, never automatically refund. A single report payment may be redeemed once, never use payroll payout tx as service payment.

SQLite minimum:
- review_orders(id PRIMARY KEY, created_at, expires_at, state, expected_zats, service_address UNIQUE, provider_invoice_id UNIQUE, txid UNIQUE, verification, change_pct, over_budget, provider_order_id UNIQUE, result_text, model, charged_cents)
- Local secrets not in DB. If using separate receipt table enforce its unique txid + binding to one order. For batch payroll tracking the txid MAY legitimately be shared across distinct recipients; uniqueness is for the separate report payment.
- Durable transaction/CAS reserve generation BEFORE Overpay order call. Persist provider_order_id as soon as known. On SDK exception with unknown order outcome mark needs_reconciliation. Do not retry another paid POST without adjudication. Reads of an existing provider order okay with limits. No concurrent late webhook may overwrite completed state. Tests use temp DB and fakes, labeled OFFLINE.
- Manual operator commands are separate CLI using same local SQLite DB, require explicit review of incoming confirmed payment in own Zingo account. For example `python -m service.operator confirm --order-id <ID> --txid <real-confirmed-id> --received-zats 100000` after checking address and network. Implement such command and doc exact syntax; prompts must say manual trust. No browser endpoint to mark paid. The operator can reconcile expired/failed after reading actual wallet and provider order. A duplicate txid must fail.
- For automated mode configure provider API credentials + a read-only dedicated service wallet if needed. Confirm via authenticated server-side status and bind exact invoice. Never trust webhook body alone; validate signatures and/or fetch authenticated status, implement idempotently. Testnet sandbox simulation is an offline test, not proof of an on-chain payment.

## Environment
The example file lists names with empty values. The foundation defaults to Testnet and manual verification and does not load environment files. Configure the values below only when the corresponding integration is implemented:
```dotenv
HUSHROLL_NETWORK=testnet
HUSHROLL_PAYMENT_MODE=manual
HUSHROLL_DB_PATH=
HUSHROLL_SERVICE_ADDRESSES_FILE=
OVERPAY_TOKEN=
OVERPAY_MODEL=
OVERPAY_LISTING_ID=
CIPHERPAY_BASE_URL=
CIPHERPAY_API_KEY=
```
No mainnet values allowed. If adding .env loading, include dependency/pin install docs. Credentials are never sent to frontend. Provider API base URL and model values verify against actual docs when selecting. Rate and fee clearly demo values.
