# Team handoff prompts

**После завершения текущих задач** переходите к [инструкциям по автоматизации](automation/README.md). Ветки и команды ниже относятся к первому этапу. Для следующего этапа используйте базу `feat/automation` и свою карточку — [bigstep832](automation/bigstep832.md), [Rakhichhh](automation/Rakhichhh.md), [aruzhanbay17-byte](automation/aruzhanbay17-byte.md).

Each person uses their own clone and GitHub account. Paste the assigned prompt into a coding assistant from the clone root. Keep tokens and real payroll data out of assistants. Branch names and file ownership follow AGENTS.md.

| Participant | GitHub account | Role | Branch |
|---|---|---|---|
| 1 | `bigstep832` | Technical lead, Zcash wallet and integration | `feat/wallet` |
| 2 | `Rakhichhh` | Backend & AI | `feat/review` |
| 3 | `aruzhanbay17-byte` | Frontend & Product (Aruzhan) | `feat/desk` |

## Commands for teammates

```sh
git clone https://github.com/bigstep832/hushroll.git
cd hushroll
git switch main
git pull --ff-only
# Backend only:
git switch -c feat/review
# OR frontend only (not both):
git switch -c feat/desk
```

Wait for the lead to publish the code and confirm the foundation is ready. If the assigned branch already exists remotely, use `git switch --track origin/feat/review` or `git switch --track origin/feat/desk`. If the branch already exists locally, switch to it. Verify git status before changes. Read AGENTS.md, CODEX-START.md, docs/CONTRACT.md and docs/ACCEPTANCE.md first. Do not use one shared working directory.

## bigstep832 — wallet / integration
Ты помогаешь тимлиду Hushroll. Прочитай AGENTS.md, CODEX-START.md, docs/CONTRACT.md, PLAN.md. Текущая роль: lead/wallet, branch feat/wallet. Реализуй и протестируй подготовку приватной многополучательной выплаты ZIP-321, корректные расчёты BigInt, demo quote, snapshot и сверку. Проверь реальную совместимость с установленным Zingo PC Testnet, не подставляй фантазийные действительные адреса, не импортируй seed. Пользователь вручную подписывает платёж. Покажи конкретный контрольный результат у 2 получателей, либо точный блокер. Отдельные URI fallback только если batch точно не отправлен. Не маркируй приготовленный URI как paid. Область web/pay.js, web/wallet.js, test.cjs, docs/wallet.md. Добавь негативные тесты и текущее evidence. Работу frontend и review веток не переписывай. Давай точный дифф, тесты, commit, PR. После merge проверь весь workflow. Работай непосредственно с файлами, а не просто советуй.

## Rakhichhh — payments + Overpay
Ты backend/AI инженер в Hushroll, ветка feat/review, владеешь service/, tests/backend/, docs/review.md. Прочитай AGENTS.md, CODEX-START.md, docs/CONTRACT.md, PLAN.md, docs/ACCEPTANCE.md. Реализуй локальный FastAPI review service по точному контракту и SQLite. Создание отдельного счёта на 0.001 TAZ, реальная проверка платежа через CipherPay Testnet при доступности, резервный локальный операторский confirm по реальному зачислению. Не доверяй supplied txid, событию клиента или simulate; оператор проверяет в собственном кошельке. Только server/provider status или operator attestation. Используй новый адрес для каждого отчёта и уникальный txid, переходы состояний, atomic reservation against replays, защита повторной платной генерации. Прочитай официальные docs Overpay inference orders API, проверь SDK и выбранную модель. Используй пользовательский token только из env, не выводи его. По согласованию сделай один настоящий недорогой test-call. В AI передавай исключительно change_pct и over_budget после согласия, никакого raw payroll. Сохрани provider order id и фактический результат. Не повторяй платный POST при timeout, реализуй reconciliation state. Если провайдер заблокирован, доделай независимые тесты, покажи точный blocker и не выдавай симуляцию за success. Тесты offline: schema rejects extra fields, underpayment/mismatched network, duplicate tx, generation before confirmed, concurrent duplicate generate, provider timeout, actual order status parsing. Не меняй web/ и общий контракт без согласования. Запусти тесты, обнови docs/review.md, сделай небольшой commit и PR.

## aruzhanbay17-byte — product desk
Ты frontend/product инженер Hushroll, ветка feat/desk. Прочитай AGENTS.md, CODEX-START.md, docs/CONTRACT.md и docs/ACCEPTANCE.md. Твои файлы web/index.html, web/styles.css, web/ui.js, web/review-ui.js, smoke.cjs, docs/demo.md. Сделай оригинальную английскую адаптивную fintech UI для Hushroll. Стиль сдержанный, тёмно-зелёный/graphite и светлый фон, акцент на функциональных статусах, удобная таблица. Не копируй конкретный банковский интерфейс. Main navigation Payroll, Review, Help. Ведомость employer: редактируемые синтетические работники, сумма KZT, TAZ, курс marked demo, total/previous/budget, clear errors. Actual call plan from pay.js, не переписывай математику и не отправляй ведомость в API. Review & Pay: freeze preview, локальный URI copy, wallet instructions и честный state (draft/prepared, wallet approval externally, verified by operator if реально подтверждено), не фейковый wallet balance. Delete/clear sensitive clipboard & local data user action. AI: показать exact two summary fields перед consent, POST /api/review/orders, реальный invoice, polling via refresh until status, separate Generate click after payment_confirmed, show actual result text/error/cost. Не давай клиенту устанавливать paid=true. Не выдумывай данные и не вставляй API-ключи. Если backend ещё не готов, UI показывает pending/not configured; local mock допускается только в тестах. HTML escape untrusted data, keyboard navigation, accessible validation and mobile at 390px. Проверь Desktop 1366/390, пустой ввод, дубли, недоплату/ошибку API. Обнови smoke tests + сценарий demo.md. Сохрани contract и не меняй service/pay.js. Покажи работающий интерфейс, тесты, commit и PR.

## Merge cadence
After local checks:
```sh
git fetch origin
git merge origin/main
# Run own tests and shared smoke checks before staging.
git status --short
git diff
git add <owned files only>
git commit -m "feat: describe completed change"
git push -u origin HEAD
gh pr create --base main --fill
```
Replace the placeholder with actual paths. Use gh only after authentication. Keep brief PR notes describing real tests and blockers. Lead merges after review. Do not add .env, wallet data, SQLite or caches. For another contributor's bug, open an issue or ask the lead to coordinate ownership. Keep each PR small.
