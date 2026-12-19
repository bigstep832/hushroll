# Initial issue backlog

Lead may create these GitHub issues once after foundation. Use title prefixes to avoid label-creation overhead. Assign only verified GitHub usernames provided by lead. Close after acceptance, not when a placeholder is created.

Use `[P0]` or `[P1]` before the role prefix when publishing an issue. The definition of done is the acceptance criterion. Branch ownership and runnable handoff instructions are in [TEAM-PROMPTS.md](TEAM-PROMPTS.md). Integration and release depend on a real Testnet receipt and a separate verified report payment.

| Priority | Owner | Issue title | Definition of done |
|---|---|---|---|
| P0 | Lead | [Foundation] Initialize GitHub and CI | private repo, working initial commit, tests, quick start, contract, participants instructed |
| P0 | Lead | [Wallet] Testnet Zingo spike | synced funded employer and separate recipient wallets, real small payout checked, version recorded |
| P0 | Lead | [Wallet] ZIP-321 payroll request | review snapshot, exact amounts, batch/fallback tested, addresses validated in wallet, evidence |
| P0 | Backend | [Review] Overpay live spike | documented API installed, tiny paid test call approved, actual provider answer, cost observed if available |
| P0 | Backend | [Review] Report order + verified payment | real separate test payment, unique binding, receipt and transitions, manual operator fallback |
| P0 | Backend | [Review] Paid inference + recovery | one request per payment, summary only, state durable, correct result or clear error |
| P0 | Frontend | [Desk] Payroll management UI | edit rows, calculations, validation, budget, wallet handoff, responsive |
| P0 | Frontend | [Desk] Paid report UI | exact consent preview, real API flow, invoice and true states, result/error |
| P0 | Lead + all | [Integration] End-to-end and security | payroll receipts, separate paid report, negative cases, clean clone |
| P0 | Lead + frontend | [Release] README and demo | actual features and known issues, <3 min video outline, submission checklist |
| P1 | Frontend | [Desk] Local payroll drafts | opt-in local save/reset; no secrets; synthetic only |
| P1 | Lead | [Wallet] Employee payday view | only independently verified own-wallet data; otherwise use wallet UX |
| P1 | Backend | [Review] Accounting export | summary-only local reconciliation and documented price hypothesis |
