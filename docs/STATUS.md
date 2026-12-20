# Hushroll status

| Item | Status | Evidence / next step |
|---|---|---|
| Existing local starter | offline-tested | `node test.cjs`, `node smoke.cjs` and Python starter tests passed on Windows |
| Browser UI | offline-tested | Visible Windows Chrome loaded the local payroll desk. The review dialog showed 3.50000000 TAZ for the synthetic fixture and flagged placeholder addresses |
| GitHub | implemented | Private repository, contributor instructions and separate desk/integration branches. The integration commit preserves the desk branch as its base on GitHub |
| Foundation / FastAPI | offline-tested | Four API tests passed. Uvicorn served the payroll deep link and Testnet health on 127.0.0.1:8000. A valid consented order returned 503 not_configured with both paid capabilities disabled |
| Zcash wallet | implemented | Zingo PC Windows x64 3.1.1 (build 210) started on December 19, 2026 after release digest and Authenticode checks |
| Zingo PC batch import | implemented | Owner report logged December 19, 2026 at 23:01 UTC+5. Testnet preview showed two recipients at 0.00100000 and 0.00200000 TAZ, 0.00300000 TAZ total before fees, and a shielded route indicated by the wallet. The employer balance was 0 TAZ at preview |
| Paid review API | offline-tested | Thirteen service checks and five API checks passed. A separate offline run exercised invoice creation, the operator CLI, one fake Overpay call, repeated result retrieval and the accounting export |
| ZIP-321 payroll draft | offline-tested | Exact indexed batch, single-recipient requests, total zats and validation passed `node test.cjs`. See [wallet handoff](wallet.md) |
| Wallet review snapshot | offline-tested | The employer desk uses `plan.prepareReview` to freeze values and validates the snapshot before copying a batch or fallback. Zingo PC checks are pending |
| Integrated desk preview | offline-tested | 28 mock-DOM and client checks passed. Node preview HTTP passed for the payroll deep link, all four assets, disabled API and rejection of private file paths |
| Employer faucet funding | blocked | Fauzec reported 1.00000000 TAZ confirmed at block 4755409. Independent compact-block reads from FastZ and zec.rocks Testnet NU8 did not contain the faucet transaction, and the synced wallet was reported to have no incoming history. Current-chain funding remains unverified |
| Actual batch transfer | live-verified | Verified 2026-12-20 01:40 UTC+5 on Zcash Testnet with FastZ and zec.rocks. Both nodes found the same transaction in block 4763528 with 52 confirmations and Ironwood actions. The owner reported two incoming receipts of 0.00100000 and 0.00200000 TAZ in separate Zingo PC 3.1.1 build 210 wallets and supplied matching transaction identifiers |
| Testnet server mode | live-verified | The team reported that the confirmed payout ran with Custom server selection. An earlier indexer rejected the NU8 consensus branch. The demo runbook specifies Custom and records the Testnet endpoints checked |
| CipherPay Testnet | blocked | Public documentation opened; credentials and an actual invoice/receipt check are pending |
| Integrated paid-review backend | offline-tested | Local API tests verify that missing configuration or a failed catalog check issues no invoice. A separate offline test exercises operator verification, one paid-call reservation, and repeated result reads with a fake provider |
| Separate real report payment | live-verified | On December 20, 2026, FastZ and zec.rocks independently located the report transaction in Testnet block 4763952 with 10 confirmations at the time of the check. The owner reported exactly 0.00100000 TAZ in the dedicated Hushroll Reports wallet in Zingo PC 3.1.1 (build 210), with a matching transaction ID. The operator recorded 100,000 zats against the second invoice, and the live local API returned `payment_confirmed` / `operator_verified` |
| Overpay live inference | blocked | On December 20, 2026, the public catalog verified the metered model `openai/gpt-5-mini`. The owner approved one merchant-credits order with a 2-cent ceiling. The provider recorded `fulfillment_status=rejected`, with 0 cents settled and 0 cents captured. It returned no report or reason code. Hushroll returned `result_unavailable` and did not place another paid order |
| Overpay catalog | live-verified | On December 20, 2026, public `preflight` in the developer terminal verified listing `7d695e95-6c9c-5a26-a685-57fec7f8bfad` for `openai/gpt-5-mini` with a 25 US cent authorization ceiling |
| Local release snapshot | offline-tested | A fresh local Git clone of `c60592a` passed ZIP-321 checks, 28 smoke checks, 13 service tests, 5 API tests and `pip check` on macOS using the existing virtual environment. A GitHub clone and fresh dependency installation remain pending |
| Release and submission | blocked | Clean clone, CI evidence, live demo and judge access pending |

The Testnet payroll batch and the second invoice's separate report payment are confirmed. Receipt amounts are based on the recipient wallet views reported by the owner. An earlier overpayment was kept separate and did not qualify the first invoice as paid. The single live Overpay attempt returned no usable report.

## Backend integration, 20 December 2026

| Component | Status | Evidence |
|---|---|---|
| Order recovery | offline-tested | A SQLite backup of the real demo database recovered the operator-verified 100000-zat receipt, failed inference state and absence of a payment link. No change to the original DB. |
| Repeated checkout, background inference and revocation | offline-tested | Temporary DB and fake provider tests cover concurrency, changed terms, exact payment, overpayment, revocation, zero-charge recovery and free result retrieval. |
| Incoming report scanner | implemented | Windows x64 executable built against Zingolib 9.0.0. Live receipt detection requires a local service-wallet UFVK and its birthday. |
| Overpay delivery | blocked | The existing paid Testnet invoice is recoverable. A new paid provider attempt requires fresh authorization. No delivered report has been observed. |
