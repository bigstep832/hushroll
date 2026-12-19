# Acceptance / demo / release

## Offline checks
- Run node test.cjs and node smoke.cjs (mock DOM), python -m unittest discover -s service, plus any new unit/API tests. Use actual browser when available; verify UI at widths 390 and 1366 and no console errors.
- Base payroll fixture: 400000, 350000, 300000 KZT. Total 1050000, prior 1000000 => +5%; cap 1100000 => false. At example rate 300000 KZT per TAZ, total 3.50000000 TAZ before fees. Increase first by 100000 => +15%, cap exceeded. For live wallet test use small actual TAZ amounts, not fictional spend.
- Invalid address/network, duplicate recipient, zero, negative, invalid quote, empty list, >10 recipients, edit after snapshot, fallback only before broadcast. Full address/route validation in actual wallet. No automatic transaction spending.
- No fields names, address, amount, raw URI in review POST or Overpay prompt. Test extra JSON fields rejection. Consent false cannot create order. DOM safely escapes user/AI text.
- No API key in client JS, committed files, errors or recordings. Local server binds loopback, no permissive CORS. Offline fixtures clearly labeled.
- Duplicate service transaction across orders, underpayment, wrong network/address, expired, unknown state, generate before confirmation, duplicate/concurrent generation, provider timeout. Replay returns stored result or a safe status. Manual verification does not claim automated verification.
- No production claims or real payroll compliance advice.

## Mandatory live evidence
Record actual result separately from offline passes in docs/STATUS.md; use synthetic alias, version and safe test metadata. Do not commit secrets or private wallet dumps or project teammates' personal contacts.
1. Two distinct Testnet recipient wallets, pay with Zingo PC. Confirm actual receipts. If only separate transfers succeeded, say so plainly.
2. Check actual shielded transfer in wallet; show what public explorer can and cannot see. Use test data and don't show seed, viewing key, sensitive URI or personal details on screen.
3. One additional real test payment for AI to dedicated service address/invoice. Verify amount, address, network and confirmation. Unpaid order blocks generation. If verified manually, display manual verification.
4. One actual Overpay inference order using sponsored credits with the user's approval. Show only the two fields sent, actual output, model and observed charge if returned. Prove result retrieval without extra spend. If inference or payment is blocked, document it honestly. Finance can still be submitted independently if ready.
5. Clean clone on teammate's laptop, follow README without contacting lead except for access/credentials. Actual installation/version issues go into README.

## 2m50s demo (example)
- 0:00–0:20 User and problem: confidential payment of teams already receiving cryptocurrency. Public ledger exposure, scope and why Zcash.
- 0:20–0:55 Employer edits fictional payroll, demonstrates validation and exact calculations, prepares wallet request.
- 0:55–1:35 Zingo shows reviewed shielded transfer and receipts at recipient. Label any edited waiting period. One batch only if proved.
- 1:35–2:05 Buyer pays separate report invoice in testnet; show actual confirmation and its source.
- 2:05–2:35 Show exact AI summary, consent, actual report and observed inference cost. Budget example +5% vs cap. Summarize business hypothesis with no claim of real testnet revenue.
- 2:35–2:50 Clear privacy boundary, limitations and future Personal module. No presentation slides required.

## Submission checklist
Official deadline December 20, 2026 23:59 UTC+5. Aim to finish 21:30. Verify current official rules before sending.
[Main rules](https://buildz.cash/) · [Finance](https://buildz.cash/category/payments-finance-commerce) · [Overpay rules](https://overpay.com/zcash-build) · [Submission](https://buildz.cash/submit).
- [ ] Three separate Luma registrations and exact emails, Kazakhstan submitter phone number.
- [ ] README English with Team, Project Description, Zcash Integration, Installation, Running the Project, Testing, Project Limitations. Include prior work, AI-generated starter, contributors and license attribution. Update actual test status and limitations.
- [ ] Access for judges verified. Private GitHub remains private until authorized access route chosen; review repo for secrets before any public switch. Don't include personal contact details in README.
- [ ] Final CI and clean clone.
- [ ] Exact SHA from git rev-parse HEAD and URL.
- [ ] Demo video <=3 minutes, understandable speech/text, real tested flow, no keys. Post to official Submission topic, copy exact message link.
- [ ] Submit same repository, commit and demo URL for Finance, then for Overpay challenge separately if conditions met. Verify form confirmation, record receipt.
- [ ] Freeze submitted code after deadline.
