# Hushroll status

| Item | Status | Evidence / next step |
|---|---|---|
| Existing local starter | offline-tested | `node test.cjs`, `node smoke.cjs` and Python starter tests passed on Windows |
| Browser UI | implemented | Mock DOM passed. Chrome headless exited after GPU process errors, and the desktop browser check timed out. Real browser and responsive checks remain pending |
| GitHub | blocked | The offline Actions workflow is committed locally in `feat/review`. A push from the developer terminal reached GitHub and returned HTTP 403 for repository write access. PR and remote CI are pending |
| Foundation / FastAPI | offline-tested | Same-origin assets, health/config, strict JSON and disabled capabilities when unconfigured. Five API checks passed with FastAPI TestClient. The local sandbox denied a loopback listener |
| Paid review API | offline-tested | Thirteen service checks and five API checks passed. A separate offline run exercised invoice creation, the operator CLI, one fake Overpay call, repeated result retrieval and the accounting export |
| Zcash wallet | blocked | Need a running Zingo PC Testnet wallet, synced employer and two distinct recipients |
| ZIP-321 payroll draft | offline-tested | Exact indexed batch, single-recipient requests, total zats and validation passed `node test.cjs`. See [wallet handoff](wallet.md) |
| Wallet review snapshot | offline-tested | The employer desk uses `plan.prepareReview` to freeze values and validates the snapshot before copying a batch or fallback. Zingo PC checks are pending |
| Integrated desk preview | offline-tested | 28 mock-DOM and client checks passed. Node preview HTTP passed for the payroll deep link, all four assets, disabled API and rejection of private file paths |
| Actual batch transfer | blocked | Requires owner approval, a funded Testnet wallet and receipts in both recipient wallets |
| CipherPay Testnet | blocked | Public documentation opened; credentials and an actual invoice/receipt check are pending |
| Separate real report payment | blocked | Dedicated Testnet wallets are available to the team. Loading a service address into the invoice pool and observing a confirmed 0.001 TAZ receipt in Zingo remain pending |
| Overpay catalog | live-verified | On December 20, 2026, public `preflight` in the developer terminal verified listing `7d695e95-6c9c-5a26-a685-57fec7f8bfad` for `openai/gpt-5-mini` with a 25 US cent authorization ceiling |
| Overpay live inference | blocked | Awaiting a confirmed Testnet report receipt and a paid Overpay order. No paid call or observed charge has been recorded |
| Local release snapshot | offline-tested | A fresh local Git clone of `c60592a` passed ZIP-321 checks, 28 smoke checks, 13 service tests, 5 API tests and `pip check` on macOS using the existing virtual environment. A GitHub clone and fresh dependency installation remain pending |
| Release and submission | blocked | Clean clone, CI evidence, live demo and judge access pending |

No real Testnet receipt or paid provider result has been recorded in this checkout.
