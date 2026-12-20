# Local Testnet report worker

Run the API and worker against the same local SQLite database and environment. Back up the database before updating. Existing invoices retain addresses, receipts and results. The worker resumes existing provider orders by reading their status.

## Automatic receipt verification

Use the isolated service wallet for reports. Keep its viewing key in a private local file outside the repository and web directory, accessible only to the service account. The key reveals the wallet's activity. Use addresses belonging to this wallet in the one-use service address pool. Payroll wallet keys are outside this flow.

1. In the pinned Zingolib checkout from [wallet setup](wallet.md), copy `service/receipt_scan.rs` to `crates/zingolib/examples/hushroll_receipts.rs`. Build with `cargo +stable build --locked -p zingolib --example hushroll_receipts --features runtime-sapling-params` from the Zingolib root. On Windows use x64 Developer PowerShell for Visual Studio 2022.
2. Set `HUSHROLL_PAYMENT_MODE=wallet_scan`, `HUSHROLL_RECEIPT_SCANNER` to the absolute trusted executable path, `HUSHROLL_REPORT_UFVK_FILE` to the private file and `HUSHROLL_REPORT_BIRTHDAY` to the service wallet birthday at or before its first invoice. The existing address pool, DB and Overpay variables are still required. Use manual mode when these prerequisites are unavailable.
3. Start `python -m service.review_worker` in the project environment. Use `--once` for one pass. The worker verifies two public Testnet tips, syncs a temporary viewing-only wallet from its birthday via FastZ, and matches incoming Ironwood outputs to invoice receivers. A scan can take up to 120 seconds. Very old birthdays may require a persistent scanner in a future version. Only one exact confirmed receipt within the invoice window qualifies. Mismatches stop the order. Payments discovered after expiration require operator review.
4. Only start the worker with real credentials when authorized orders should execute. A paid order with a matching, unexpired automatic grant can place one metered inference order. Restart and duplicate processing use the same database reservation. Ordinary reads and refresh calls cannot place an inference order.

## Previously rejected paid invoice

Run `python -m service.operator authorize-retry --order-id <id>` locally with the original database and credentials. The command checks the existing provider order, requires explicit evidence of rejection and zero capture, displays the exact summary and cost ceiling, and asks for a fresh authorization. It keeps the original Testnet receipt. A single new provider session is allowed per eligible invoice. If any provider evidence is missing, stop and reconcile with the provider.

## Verification

Run `python -m unittest discover -s service` and `python -m unittest discover -s tests/backend`. Fixtures are offline. Production credentials, keys and wallet data are unnecessary for the suites. Live completion requires an actual delivered report and separate evidence for the incoming service payment.
