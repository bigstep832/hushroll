# Demo cheat sheet — 0:20–2:35

Quick cue card for the three interactive segments. Full script: `docs/demo.md`.
Truthfulness rules: Testnet only, synthetic payroll fixture, and only claim a payment/report is
confirmed when the wallet or local service actually returned that state.

## 0:20–0:55 — Payroll desk (`/business/payroll`)

- **Baseline fixture (3 selected):** `400,000 + 350,000 + 300,000 = 1,050,000 KZT`.
  At demo quote `300,000 KZT/TAZ`: `1.33333333 + 1.16666667 + 1.00000000 = 3.50000000 TAZ`.
  Status: **Within budget** (cap `1,100,000 KZT`), **+5%** vs `1,000,000 KZT` baseline.
- **Live edit:** change Alex's salary `400000 → 500000` (or add `100000`). First row becomes
  `1.66666667 TAZ`; total **`3.83333334 TAZ`**, `1,150,000 KZT`, **+15%**, **Over budget**.
  Any edit invalidates the prepared review.
- **Validation to show (then undo):** replace an address with `bad` → “must be a Zcash Testnet
  unified address”, **Needs attention**, `Review & Pay All` disabled; duplicate addresses are also
  rejected. Placeholder demo addresses are flagged in the table.
- **Optional Save Selection:** tick the opt-in in the **Local draft** card, click **Save Selection**
  → toast + formatted “Last saved locally: …”. It stores only selected demo employees
  (`hushroll.desk.draft.v2`); salary/rate edits stay in the session. **Reset** restores the fixture;
  opting out removes the draft.
- **Reset before next segment:** salary back to `400000` → `3.50000000 TAZ`, `+5%`, Within budget.

## 0:55–1:35 — Review & Zingo handoff (`/business/payroll` → Review modal)

1. Click **Review & Pay All**. Modal shows: `Ready`, `Zcash Testnet`, `Shielded · ZIP-321`,
   3 recipients, `3.50000000 TAZ`, `1,050,000 KZT at demo quote 300,000 KZT/TAZ`, fee
   “Estimated by the wallet…”, and the **placeholder demo address warning**.
2. For a real Zingo demo, replace fixture addresses with real Testnet unified addresses from your own
   Zingo PC and reopen the modal — warning disappears. For a UI-only pass, keep the placeholders and
   say the URI is for UI demonstration only.
3. Click **Copy ZIP-321 request** → status becomes **Awaiting signature**; URI stays local.
   If clipboard is blocked, the manual-copy box appears instead.
4. In **Zingo PC → Wallet → Pay URI (`Ctrl+Shift+P`)**, paste, compare network **Testnet**, shielded
   route, every recipient/amount and the fee, then approve in the wallet. Show the receipt in the
   recipient wallet separately. Hushroll stops at **Awaiting signature**; it never auto-claims
   `Confirmed`.
5. **Fallback only if the batch was never broadcast:** tick “I checked in Zingo PC that the batch was
   never broadcast” to enable **Prepare single requests**; it builds 3 individual requests for manual
   payment. Never combine fallback with an already-broadcast batch.
6. `Escape` closes the modal and returns focus to the trigger. `Copy` again only repeats the local
   request; it does not pay.

## 1:35–2:35 — Paid AI report (`/business/intelligence`)

1. Baseline screen: **Payroll Analysis +5%**, **Budget Health Within budget** (`1,050,000 KZT`).
   If you skipped the payroll reset, it honestly reflects your current draft (e.g. `+15%` /
   `Over budget`).
2. In **AI Payroll Review**, point out the privacy note and exact consent preview:
   `{"change_pct":5,"over_budget":false}` — only two fields, never names/salaries/addresses.
   Fee is shown from `GET /api/config` (`100,000 zats = 0.001 TAZ` with the backend configured;
   static `dev-server.cjs` shows **Not available** and returns honest `503` on order creation).
3. Tick consent → **Unlock Report with ZEC**. With the FastAPI service on
   `http://127.0.0.1:8000`, the order card shows **Awaiting payment**, `expected_zats: 100000`,
   a separate `zcash:?address=…&amount=0.00100000` payment URI, and a locally formatted expiry.
   This payment is separate from the payroll payout.
4. Operator verifies the Testnet receipt in the dedicated service wallet, then records it with
   `python -m service.operator confirm --order-id <id> --txid <txid> --received-zats 100000
   --address <address> --network testnet --attest-confirmed`.
5. Click **Refresh status** → **Payment confirmed · Verified by operator**. **Generate AI report**
   appears only now.
6. Click **Generate AI report** **once**. `generating` → **Report ready**; the free result endpoint
   loads the escaped report, model, and observed charge (or “Not reported by provider”).
   If the outcome is uncertain, the UI shows **Needs reconciliation** and does not retry; stop and
   refresh/reconcile only. Do not claim a live report unless Overpay actually returned it.
