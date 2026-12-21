# Paid payroll review on Testnet

Hushroll allocates a separate invoice for 100,000 zats (0.001 TAZ). The local
operator verifies the receipt in the service wallet. After the user consents
and requests generation, Overpay receives the model and a fixed prompt
containing only the consented `change_pct` integer and `over_budget` boolean.
An opaque order reference goes in Overpay's buyer-side session field so a
timed-out request can be recovered without issuing a second paid POST.

## Configure and start

Run from the repository root with Python 3.11 or later. Install
`service/requirements-web.txt` for the application or
`service/requirements-test.txt` for the application and HTTP tests.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r service/requirements-test.txt
mkdir -p "$HOME/.config/hushroll"
export HUSHROLL_NETWORK=testnet HUSHROLL_PAYMENT_MODE=manual
export HUSHROLL_DB_PATH="$HOME/.config/hushroll/reviews.db"
export HUSHROLL_SERVICE_ADDRESSES_FILE="$HOME/.config/hushroll/service-addresses.txt"
```

Before creating invoices, generate and verify distinct Testnet Unified
Addresses in a dedicated Zingo wallet. Save one lowercase address per line in
the configured file, with no surrounding metadata. Hushroll checks the
address prefix and syntax. The operator verifies the addresses and shielded
route in Zingo. Each address is allocated once, even if the order expires.
Keep the same database across restarts and address pool updates. Keep it outside
the web root. It stores the local receipt, consented summary and report.
The FastAPI process and operator CLI must point to the same database.

For a live run, first check the public Overpay listing and its
`buyer_note_schema`, `delivered_content_schema`, model variants and metered
authorization bounds. The starter uses listing
`7d695e95-6c9c-5a26-a685-57fec7f8bfad` and Overpay's Python SDK docs use
`openai/gpt-5-mini` as an example. Confirm both in the live catalog.
Set `OVERPAY_LISTING_ID`, `OVERPAY_MODEL` and `OVERPAY_AUTHORIZATION_CENTS`
in whole US cents. The example below uses the catalog-tested 25-cent ceiling.
Before enabling paid generation, confirm the ceiling with the account owner.
Check the public catalog before accepting payment:

```sh
export OVERPAY_LISTING_ID=7d695e95-6c9c-5a26-a685-57fec7f8bfad
export OVERPAY_MODEL=openai/gpt-5-mini
export OVERPAY_AUTHORIZATION_CENTS=25
.venv/bin/python -m service.operator preflight
```

This command runs a public catalog GET without an Overpay token. When ready,
load the developer token from the local secret file into the server environment:

```sh
OVERPAY_TOKEN="$(cat "$HOME/.config/hushroll/overpay.key")" \
  .venv/bin/python -m uvicorn service.app:app --host 127.0.0.1 --port 8000 --no-access-log
```

Open `http://127.0.0.1:8000/`. Check that payments and inference are both
configured on the review page. Payments show as available while the pool
contains an unused address. The API checks the public listing before allocating
an invoice and again before generation. If the first check fails, the address
remains available and the buyer receives no payment request. Create an invoice after approving the exact
two summary fields. The buyer signs the separate payment in Zingo. Use the
operator commands from a terminal with `HUSHROLL_DB_PATH` set as above.

```sh
.venv/bin/python -m service.operator invoice --order-id="$order_id"
```

Independently verify a confirmed incoming payment in the operator's own
Testnet wallet. Check the assigned address, 100,000 zats and actual txid.
Use only a dedicated report payment. Then attest to the observed receipt:

```sh
.venv/bin/python -m service.operator confirm --order-id="$order_id" \
  --txid "$verified_txid" --received-zats 100000 --address "$received_address" \
  --network testnet --attest-confirmed
```

The UI displays `operator_verified` after refresh. Select **Generate** once
the single paid Overpay call is authorized. The old `service/report.py`
command previews a prompt. Paid generation now uses the report API and the
same receipt ledger throughout.

### Recovery and accounting

- Before a paid POST, the app reserves the paid order in SQLite. A second
  request reads the current state. A paid response persists the provider order
  ID before processing the result.
- If browser or provider communication fails, refresh the existing order.
  Hushroll queries the known provider ID or searches the opaque session
  reference after an ambiguous POST. A process interruption before the
  provider ID is saved triggers this search after 60 seconds. When the
  provider has no verifiable order, compare with the Overpay order and credits
  history and keep the local order in reconciliation. The app never replays
  the paid POST.
- For late, overpaid, or underpaid receipts, reconcile separately with the
  operator. Keep the invoice in its existing state. There are no automatic
  refunds.
- `.venv/bin/python -m service.operator export` writes a local CSV with counts
  and verified zats grouped by state. The 100,000-zat demo fee and the observed
  Overpay charge in USD cents are independent. The pricing hypothesis is to
  cover the actual inference cost after currency conversion. No margin is
  measured until an actual call and separate payment have been observed.

## Verification

```sh
python3 -m unittest discover -s service -v
.venv/bin/python -m unittest discover -s tests/backend -v
node test.cjs
node smoke.cjs
```

- **OFFLINE** — the storage and provider parsing tests exercise exact fee,
  unique receipts, expiry, concurrent paid requests, durable result reads
  and recovery after timeout or restart. HTTP tests exercise the same
  browser routes when the FastAPI test dependencies are installed.
- **CipherPay Testnet** — pending an authenticated real invoice and confirmed
  Testnet receipt with evidence of its exact address, amount and network. The
  manual operator flow is available for the demo.
- **Overpay live** — on December 20, 2026, the public catalog check verified
  the inference listing with `openai/gpt-5-mini` and a 25 US cent authorization
  ceiling. The adapter uses the documented HTTP endpoint to set an explicit
  timeout, authorization ceiling, idempotency key and recovery session label. The
  Python SDK documentation was reviewed. A paid order and an observed charge
  are pending.
- **Separate service payment** — pending an actual confirmed receipt in the
  operator's Testnet wallet. The macOS checkout has an empty review ledger
  and no configured invoice address pool. Add a fresh Unified Address from
  the dedicated Testnet wallet before creating the first live invoice.

References: [Overpay Orders](https://overpay.com/docs/reference/orders),
[Overpay Objects](https://overpay.com/docs/reference/objects),
[Overpay Python SDK](https://overpay.com/docs/sdks/python), and
[CipherPay Testnet](https://testnet.cipherpay.app/en/docs).

## Recover an existing paid order (#23)

After a reload, open the review page in the same browser profile, verify the
same two summary fields, consent and submit again. The API uses an opaque
30-day HttpOnly cookie to recover the matching order from SQLite. A confirmed
payment enables Generate. A completed report opens from storage. Resubmission
does not authorize an Overpay purchase. The browser treats identical summaries
as the same report even when different payrolls produce those values.

For an expired invoice, verify the original receipt before requesting a new
invoice. If cookies were cleared, the original order predates browser recovery,
or the summary changed, use the operator commands below with the original ID.

On the service machine, use the original SQLite database and run the following
commands from the repository root. The first prints local order IDs and states.
Select the original order. Recovery never allocates an invoice.

```sh
.venv/bin/python -m service.operator orders
.venv/bin/python -m service.operator resume --order-id="$order_id"
```

For automatic receipt checks, configure `HUSHROLL_ZCASH_CLI` with the path to
zcash-cli connected to a synced local Testnet zcashd wallet that can see the
dedicated service addresses. This optional adapter reads the node's network,
confirmed unspent shielded notes and wallet transaction metadata. Keep the
service receipt unspent until verified. It requires one external note to the
exact assigned address, the exact amount, and a confirmed block time within
the invoice window. Missing evidence, ambiguous receipts or a clock discrepancy
require operator review. Browser Refresh uses the same check. A Zingo PC-only
installation continues to use the operator confirmation procedure above.
See the [wallet RPC reference](https://zcash.github.io/rpc/z_listunspent.html).

With the owner's explicit authorization for this order, for example up to 25
US cents, the following command waits for payment, submits one generation and
polls for delivery for up to five minutes:

```sh
.venv/bin/python -m service.operator resume --order-id="$order_id" --authorize-cents 25 --wait-seconds 300
```

Without the authorization flag, resume only reconciles and retrieves. The flag
applies to this invocation. After interruption, a reserved order is reconciled
by provider ID or session without a second paid request. A completed order
prints its stored report. Wallet RPC and paid generation were tested offline
with synthetic responses; live receipt and charge verification remain pending.

### Retry a failed report without a new Testnet invoice

Only the local operator can request another paid attempt. First inspect the
existing invoice and check its failed provider ID against the Overpay order
and credit history. A failed delivery may still have cost credits.

```sh
.venv/bin/python -m service.operator invoice --order-id="$order_id"
```

Obtain fresh permission from the credit owner for the configured model and
spending limit. Set `failed_id` to the inspected provider ID and `limit` to
the newly approved ceiling in US cents. This command can spend credits.

```sh
.venv/bin/python -m service.operator retry --order-id="$order_id" --failed-provider-id="$failed_id" --authorize-cents "$limit"
```

The operator command checks the failure again with Overpay and atomically
reserves one attempt for that failed ID. The original invoice, receipt and
summary remain attached to the order. SQLite records the previous provider
ID, new session key, time and effective spending cap. A repeated command for
the same failed ID cannot authorize another purchase. Use `resume` without
an authorization flag to check delivery. An unknown outcome requires
reconciliation. Browser Generate and ordinary resume never retry a failure.

For wallet-confirmed orders, keep the original receipt unspent and the
service wallet accessible until generation succeeds. Before each purchase
the service checks the same confirmed Testnet note again. A missing,
changed or ambiguous receipt blocks generation pending operator review.
Manually verified receipts continue to rely on the operator's attestation.
