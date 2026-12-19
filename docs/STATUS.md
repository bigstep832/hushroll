# Hushroll status

| Item | Status | Evidence / next step |
|---|---|---|
| Existing local starter | offline-tested | `node test.cjs`, `node smoke.cjs` and Python starter tests passed on Windows |
| Browser UI | implemented | Mock DOM passed. Chrome headless exited after GPU process errors, and the desktop browser check timed out. Real browser and responsive checks remain pending |
| GitHub | implemented | Private repository, contributor instructions and separate desk/integration branches. The integration commit preserves the desk branch as its base on GitHub |
| Foundation / FastAPI | implemented | Same-origin static assets, health/config, strict order input and disabled review endpoints. PyPI connection blocked by the local sandbox, so runtime/API checks need the dependencies installed in an accessible environment |
| Zcash wallet | blocked | Need a running Zingo PC Testnet wallet, synced employer and two distinct recipients |
| ZIP-321 payroll draft | offline-tested | Exact indexed batch, single-recipient requests, total zats and validation passed `node test.cjs`. See [wallet handoff](wallet.md) |
| Wallet review snapshot | offline-tested | The employer desk uses `plan.prepareReview` to freeze values and validates the snapshot before copying a batch or fallback. Zingo PC checks are pending |
| Integrated desk preview | offline-tested | 28 mock-DOM and client checks passed. Node preview HTTP passed for the payroll deep link, all four assets, disabled API and rejection of private file paths |
| Actual batch transfer | blocked | Requires owner approval, a funded Testnet wallet and receipts in both recipient wallets |
| CipherPay Testnet | blocked | Public documentation opened; credentials and an actual invoice/receipt check are pending |
| Separate real report payment | blocked | Dedicated service wallet/order and confirmed receipt pending |
| Overpay live inference | blocked | Official inference docs confirm the order flow. Developer credits/token and an approved paid call are pending |
| Release and submission | blocked | Clean clone, CI evidence, live demo and judge access pending |

No real Testnet transfers or paid provider calls have been performed during kickoff.
