# Backend E2E checklist — `web/review-ui.js` against PR #19 (`feat/review`)

Scope: verify the static frontend client in `web/review-ui.js` (and its `web/ui.js` wiring) against
the real FastAPI review service on `http://127.0.0.1:8000`. No source under `service/*` is modified
by this branch. Missing local Python is the only reason these steps are not marked executed here.

## Setup

1. Use a scratch worktree/checkout containing the PR #19 `service/`, `docs/review.md` and
   `service/requirements-test.txt` **plus** this branch's `web/` files. Do not edit `service/*` for
   the test.
2. Python 3.11+ venv; install `service/requirements-test.txt` (`fastapi`, `uvicorn`, test client
   dependencies). Offline sanity: `python -m unittest discover -s service -v` and
   `python -m unittest discover -s tests/backend -v`.
3. Keep state outside the web root:
   - `HUSHROLL_NETWORK=testnet`, `HUSHROLL_PAYMENT_MODE=manual`
   - `HUSHROLL_DB_PATH=$HOME/.config/hushroll/reviews.db`
   - `HUSHROLL_SERVICE_ADDRESSES_FILE=$HOME/.config/hushroll/service-addresses.txt` with one real
     Testnet Unified Address per line (dedicated service wallet; each address is allocated once).
   - For paid generation only: `OVERPAY_LISTING_ID`, `OVERPAY_MODEL`,
     `OVERPAY_AUTHORIZATION_CENTS` and `OVERPAY_TOKEN` loaded from a local secret file. Never commit,
     log or screenshot the token. Run `python -m service.operator preflight` before accepting payment.
4. Start `python -m uvicorn service.app:app --host 127.0.0.1 --port 8000` and open **exactly**
   `http://127.0.0.1:8000/` → `/business/intelligence` (API enforces `Host: 127.0.0.1` and POSTs from
   `Origin: http://127.0.0.1:8000`). Keep DevTools → Network open.
5. `GET /api/config` shows `network: "testnet"`, `report_fee_zats: 100000`,
   `inference_configured` / `payments_configured` truthfully matching the env above. The fee is
   displayed from this response; no hardcoded fallback.

## 1. Happy path: `awaiting_payment → payment_confirmed → generating → completed`

- [ ] Without consent, `Unlock Report with ZEC` is disabled. After ticking consent, preview shows
      exactly `{"change_pct":5,"over_budget":false}` for the selected 3-employee fixture.
- [ ] Click `Unlock Report with ZEC`. `POST /api/review/orders` body is exactly
      `{"summary":{"change_pct":5,"over_budget":false},"consent":true}` → `200`.
      Order panel shows `Awaiting payment`, `expected_zats: 100000`, a `zcash:?address=…&amount=0.00100000`
      payment URI (copy works/fallback shown), and a formatted `Expires:` timestamp (no raw ISO).
      `Generate AI report` is absent/disabled before confirmation.
- [ ] Independently verify the incoming 100,000-zat Testnet receipt in the operator wallet, then
      attest with `python -m service.operator confirm --order-id <id> --txid <verified_txid>
      --received-zats 100000 --address <assigned_address> --network testnet --attest-confirmed`.
- [ ] Click `Refresh status` → `POST /api/review/orders/<id>/refresh` body `{}` → state
      `payment_confirmed`, `verification: "operator_verified"`, UI shows `Payment confirmed` /
      `Verified by operator`. `Generate AI report` is now available.
- [ ] Click `Generate AI report` **once** → `POST /api/review/orders/<id>/generate` body `{}`.
      If the response is `completed` immediately, the UI loads the result; if it is `generating`,
      the panel shows `Generating report` and the UI only polls `POST …/refresh` every 4 s
      (never another `/generate`). Confirm in Network there is exactly one `/generate` request.
- [ ] When state reaches `completed` (`result_available: true`), the UI calls free
      `GET /api/review/orders/<id>/result` and displays the escaped report text, model and observed
      `charged_cents` (or "Not reported by provider"). No second paid POST occurs; refreshing the
      page does not resubmit generation.

## 2. `needs_reconciliation` (no automatic retry)

- [ ] Create a fresh order and confirm payment as above. Make the next paid call uncertain, e.g.
      disconnect the network / block Overpay after clicking `Generate AI report`, or kill the
      connection mid-request. Backend must persist `needs_reconciliation` (or `generating` until the
      stale-recovery path marks it) and never replay the paid POST.
- [ ] In the UI, state shows `Needs reconciliation` with warning copy; `Generate AI report` is
      **hidden/absent** and only `Refresh status` remains. Reload, wait through poll intervals and
      click Refresh: verify no second `/generate` is sent. `GET …/result` returns `400 result_unavailable`
      until a reconciled order actually completes; after operator/Overpay reconciliation, Refresh may
      move it to `completed` and the free result loads.
- [ ] While state is `generating`, a manual `/generate` call must not create a second charge; backend
      returns the current order/`reconcile_if_stale` result rather than placing a new provider order.

## 3. Error matrix (UI alert + unchanged state)

All UI failures must render an alert/notice with `role="alert"` and not invent order state, payment
links, or reports. Use curl/PowerShell with headers for the cases the UI normally prevents.

| Case | Request | Expected | UI check |
|---|---|---|---|
| Invalid origin | Any POST without `Origin: http://127.0.0.1:8000` (e.g. from `:4173`) | `400 invalid_origin` | Same-origin page avoids it; manual curl only |
| Invalid content type | POST `/api/review/orders` without `Content-Type: application/json` | `400 invalid_content_type` | Manual only |
| Consent false | POST `/api/review/orders` `{summary:{change_pct:5,over_budget:false},consent:false}` | `400 consent_required` | Button disabled until consent; forced error shows alert |
| Payment not confirmed | POST `/api/review/orders/<awaiting_id>/generate` `{}` | `400 payment_required` | `Generate` not rendered yet; manual/fake-fetch only |
| Result not ready | GET `/api/review/orders/<non_completed_id>/result` | `400 result_unavailable` | `Load report` not offered before `completed` |
| Unknown order | GET/POST any `/api/review/orders/unknown12345…` | `404 unknown_order` | Stale/tampered id shows error alert, no crash |
| Schema violation | POST `/api/review/orders` with `change_pct: 5.5`/string, `over_budget: "false"`, extra field, or missing `consent` | `422 invalid_request` | Client `isExactSummary` blocks before network; server still rejects |
| Validation on empty body route | POST `…/refresh` or `…/generate` with extra JSON field | `422 invalid_request` | UI sends `{}` |
| Provider preflight failure | With payment confirmed and Overpay configured to fail preflight (bad listing/model/token or blocked network), click Generate | `502 provider_unavailable` | Alert shown; order stays `payment_confirmed`; no provider order created |
| Provider refresh failure | Active `generating`/`needs_reconciliation` order and failing provider GET, click Refresh | `502 provider_unavailable` | Alert shown; no retry of `/generate`; state kept local |
| Service not configured | Unset/invalid `HUSHROLL_DB_PATH`, wrong network/mode, empty address pool, or missing Overpay env at Generate | `503 not_configured` | `/api/config` degrades honestly; order attempt shows alert, no fake order/result |
| Storage unavailable | SQLite/OS error (e.g. unwritable DB path) | `503 storage_unavailable` | Alert shown, no fabricated success |

## 4. Evidence to capture

- DevTools request log (method, path, status, redacted bodies) for the happy path and the error cases
  actually exercised, showing exactly one `/generate` and free `/result` reads.
- UI screenshots at 1366×900 and 390×844 for `awaiting_payment`, `payment_confirmed`, `generating`,
  `completed`, and `needs_reconciliation` (no tokens, addresses, txids or secrets in screenshots).
- Any live Testnet receipt/Overpay call evidence is recorded separately in `docs/STATUS.md` by the
  lead/backend with wallet version, network, time and result; this checklist does not itself claim
  live verification.
