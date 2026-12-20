# Hushroll status

| Item | Status | Evidence / next step |
|---|---|---|
| Existing local starter | offline-tested | `node test.cjs`, `node smoke.cjs` and Python starter tests passed on Windows |
| Browser UI | implemented | Mock DOM passed. Chrome headless exited after GPU process errors, and the desktop browser check timed out. Real browser and responsive checks remain pending |
| GitHub | implemented | Private repository, contributor instructions and separate desk/integration/review branches. The offline Actions workflow is prepared in `feat/review`. DNS blocked remote PR and CI verification on December 20, 2026 |
| Foundation / FastAPI | offline-tested | Same-origin assets, health/config, strict JSON and disabled capabilities when unconfigured. Five API checks passed with FastAPI TestClient. The local sandbox denied a loopback listener |
| Paid review API | offline-tested | SQLite invoice allocation, operator receipt binding, one paid request per order, recovery and result retrieval tested with simulated receipts and a fake Overpay adapter. Thirteen service checks and five API checks passed |
| Zcash wallet | blocked | Need a running Zingo PC Testnet wallet, synced employer and two distinct recipients |
| ZIP-321 payroll draft | offline-tested | Exact indexed batch, single-recipient requests, total zats and validation passed `node test.cjs`. See [wallet handoff](wallet.md) |
| Wallet review snapshot | offline-tested | The employer desk uses `plan.prepareReview` to freeze values and validates the snapshot before copying a batch or fallback. Zingo PC checks are pending |
| Integrated desk preview | offline-tested | 28 mock-DOM and client checks passed. Node preview HTTP passed for the payroll deep link, all four assets, disabled API and rejection of private file paths |
| Actual batch transfer | blocked | Requires owner approval, a funded Testnet wallet and receipts in both recipient wallets |
| CipherPay Testnet | blocked | Public documentation opened; credentials and an actual invoice/receipt check are pending |
| Separate real report payment | blocked | Dedicated Testnet wallets are available to the team. Loading a service address into the invoice pool and observing a confirmed 0.001 TAZ receipt in Zingo remain pending |
| Overpay live inference | blocked | Public catalog `preflight` failed because the development environment could not resolve `overpay.com`. The listing, model and ceiling have yet to be verified live. No paid call was sent |
| Release and submission | blocked | Clean clone, CI evidence, live demo and judge access pending |

No real Testnet receipt or paid provider result has been recorded in this checkout.
