# Hushroll — frontend desk (feat/desk)

Frontend & UI/UX implementation for **Hushroll · One payroll. Private paydays.**
Owner: `aruzhanbay17-byte` (Aruzhan) · Branch: `feat/desk`

> The repository was still empty when this branch was created, so the frontend was built against
> the contracts published in the issues: `docs/CONTRACT.md` and `docs/ACCEPTANCE.md` (#14),
> `README.md` / `AGENTS.md` (#15), `CODEX-START.md` (#16), and the role handoff (#17).
> Where the UI specification suggested fabricated numbers (wallet balances, transactions),
> the API contract and acceptance rules win: nothing is shown as real until verified.

## Files

| File | Purpose |
|---|---|
| `web/index.html` | App shell, no external fonts/scripts/analytics, CSP-friendly |
| `web/styles.css` | Dark premium fintech design system (`#0B0F14` / `#141B23` / `#B8F34A`), responsive 390–1366+ |
| `web/ui.js` | Routes, controllers, reusable render components, payroll/employee/draft/personal pages |
| `web/review-ui.js` | Same-origin client for `/api/config` and `/api/review/orders…` (contract v1) |
| `web/pay.js` | Shared wallet module for exact arithmetic, network screening and guarded review snapshots |
| `smoke.cjs` | Offline checks, `node smoke.cjs` (28 checks, zero dependencies) |
| `dev-server.cjs` | Static preview server with SPA fallback; `/api/*` returns honest `503 not_configured` |

The initial desk came from `feat/desk` commit `325365ed`. Integration uses the lead's wallet module
and calls `plan(rows, rate)`, `plan.prepareReview(rows, rate)` and the snapshot's request methods.

## Run locally

```powershell
# from the repository root
node dev-server.cjs            # http://127.0.0.1:4173/
node smoke.cjs                 # offline tests
```

With the FastAPI foundation on `http://127.0.0.1:8000` serve `web/` as the same-origin frontend
(root `web/index.html`, assets `styles.css`, `pay.js`, `review-ui.js`, `ui.js`).
Both local servers support direct navigation to `/business/payroll` and the other desk routes.

## Routes

| Route | Page | Priority |
|---|---|---|
| `/` | Landing (Hero, Features, How it works, Privacy, Powered by Zcash & Overpay) | P1 |
| `/onboarding` | Business / Personal account choice | P1 |
| `/business` | Business Overview | P0 |
| `/business/payroll` | Payroll management + Review modal | P0 |
| `/business/employees` | Employees table, add/edit/details/delete | P0 |
| `/business/transactions` | Transactions (verified only) | P0 |
| `/business/intelligence` | AI Intelligence / Overpay report flow | P0 |
| `/business/settings` | Settings | P2 |
| `/personal` | Personal Overview | P1 |
| `/personal/salary` | My Salary | P1 |
| `/personal/wallet` | Wallet (no fabricated balance) | P2 |
| `/personal/send` | Send & Receive | P2 |
| `/personal/transactions` | Personal transactions | P2 |
| `/personal/settings` | Personal settings | P2 |

## Honest states (contract boundaries)

- **Payroll statuses:** `Draft`, `Ready`, `Needs attention`, `Wallet handoff`, and
  `Receipts matched locally`. Receipt matching compares the entered TAZ amounts, the shared
  transaction ID, and the user's confirmation from each Zingo wallet. It runs in memory and
  does not query the chain. The live verification is recorded separately in [STATUS.md](STATUS.md).
- **Snapshot:** `Review & Pay All` freezes values with `plan.prepareReview`; edits clear the review
  and invalidate copying (`review.batchRequest` refuses changed rows).
- **Fallback:** single requests require the checkbox "I checked in Zingo PC that the batch was
  never broadcast" (`walletConfirmed === true`).
- **Demo addresses:** the synthetic fixture uses `utest1qqqq…` placeholders. They are valid in
  format only, flagged in the table, and the review modal shows a warning before handoff.
- **Wallet balance:** shown as `—` ("Zingo PC wallet not connected"). No invented ZEC/USD figures.
- **Transactions / personal history:** empty states only; no fictional transactions as real.
- **AI report:** the exact two fields `{"change_pct":5,"over_budget":false}` are previewed and
  require a consent checkbox. Fee comes from `/api/config` (`report_fee_zats`) or the order
  (`expected_zats`); it is never hardcoded. `POST /api/review/orders` sends only
  `{summary:{change_pct,over_budget}, consent:true}`.
  `Generate AI report` appears only in `payment_confirmed`, calls `POST …/generate` once, and
  never retries `needs_reconciliation`. Results are fetched with the free `GET …/result` and
  rendered as escaped plain text. `checkout_url` must be HTTPS; unsafe URLs are dropped.
- **AI output:** escaped, shown as advisory only; provider model/charged_cents shown when present,
  otherwise "Not reported by provider".
- **Demo selection (#11):** opt-in only. It stores which demo employees were selected.
  Toggle off or reset removes the saved selection.

## 2m50s demo script (frontend parts)

- **0:00–0:20 — Problem & product.** Landing `/`: "Payroll without compromising privacy." Open
  `Explore Product` → Business Overview. Mention Testnet badge and synthetic data.
- **0:20–0:55 — Payroll desk.** `Payroll`: edit the first salary `400000 → 500000` (or add
  `100000`) to show exact totals `3.50000000 → 3.83333334 TAZ` (per-row half-up rounding:
  `1.66666667 + 1.16666667 + 1.00000000`), budget `+5% Within budget → +15%
  Over budget` (cap 1,100,000 KZT). Show invalid-address / duplicate-address error, then undo to the
  fixture `400000 / 350000 / 300000` = `1,050,000 KZT`, `+5%`, within budget.
- **0:55–1:35 — Wallet handoff.** `Review & Pay All` → modal shows recipients, `3.50000000 TAZ`,
  demo quote `300,000 KZT/TAZ`, network `Zcash Testnet`, privacy `Shielded · ZIP-321`.
  Replace placeholder demo addresses with real Testnet UAs from Zingo PC (warning disappears).
  Copy ZIP-321 request → status `Wallet handoff`. Show Zingo PC approval + receipt in a
  recipient wallet separately (lead's evidence). Mention fallback gating if needed.
- **1:35–2:05 — Paid report invoice.** `AI Intelligence`: show Payroll Analysis `+5%`, Budget
  Health `Within budget`, consent preview `{"change_pct":5,"over_budget":false}`. Tick consent →
  `Unlock Report with ZEC` → invoice appears only if the local service is configured (price from
  `/api/config`). Show `Awaiting payment` and manual-verification note. After operator confirms,
  `Refresh status` → `Payment confirmed · Verified by operator`.
- **2:05–2:35 — AI report.** Click `Generate AI report` once → `Report ready` → actual Overpay
  text, model and observed charge (or "Not reported"). Emphasise that only two aggregate fields
  were shared and the payroll transaction was never used for payment.
- **2:35–2:50 — Privacy & limits.** Sidebar → Personal Dashboard (no fabricated balances),
  settings/local draft opt-in, Testnet + synthetic-data disclaimer.

## Finance demo with the verified batch

Use this path if the separate Overpay run is still pending. Keep the video within three minutes.

1. Show the exact KZT-to-TAZ fixture, then demonstrate a duplicate address error and fix it.
2. Show wallet handoff with fictional fixture data and the warning for placeholder addresses. Keep the raw ZIP-321 request out of the recording.
3. Switch to the two existing recipient histories in Zingo PC. Identify them as receipts from the verified Testnet run. Show the received amounts of 0.001 and 0.002 TAZ and that both histories refer to the same transaction. Hide seed phrases, keys, unrelated wallet activity, full addresses, and the full transaction ID.
4. Return to Hushroll and explain that **Check receipts** compares values entered from those histories. If demonstrating the comparison, use the same two recipients and the reviewed amounts from that verified run. Show only the result after entering the receipt details off-camera.
5. Close with the privacy boundary. The browser prepares the request, Zingo PC signs, and the employer checks the recipient receipts.

## Test coverage (`node smoke.cjs`)

- `plan` rounding (BigInt, ties upward), batch/singles ZIP-321 format, input rejection.
- Frozen snapshot, edit detection, fallback gating.
- Deterministic summary (`+5% / false`, `+15% / true`, ≥3 rows, baseline > 0).
- Payroll & employee validation: bad/duplicate address, zero/negative, empty list, >10 rows, bad quote.
- All 15 routes render with escaped user data, Testnet indicator, no fabricated balances/history.
- Wallet handoff flow (copy → `Awaiting signature`), clipboard failure fallback text, edit clears review.
- Employee CRUD via modal, XSS escaping, delete.
- Local drafts opt-in/restore/reset/opt-out and absence of secrets.
- AI flow with fake fetcher: config fee, exact consent body, disabled generate before confirmation,
  refresh → `operator_verified`, single generate, escaped result, repeated generate refused.
- 503/unavailable service, provider timeout → `needs_reconciliation` without retry.
- Mock-DOM boot (`initApp`) with click routing and History push.

Live evidence (real Zingo PC payout, real report payment, real Overpay call) must be recorded in
`docs/STATUS.md` by the lead/backend separately; this branch makes no claim of live verification.
