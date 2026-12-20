# Hushroll · Private payroll desk

One payroll. Private paydays.

Zcash Build Weekend prototype for [Payments, Finance & Commerce](https://buildz.cash/category/payments-finance-commerce) and [Overpay Open for Business](https://buildz.cash/). Use fictional payroll on Zcash Testnet.

## Team

- `bigstep832` · Lead, Zcash wallet integration, shared API contract and release.
- `Rakhichhh` · Backend & AI, separate report payment, verification and Overpay inference.
- `aruzhanbay17-byte` (Aruzhan) · Frontend & Product, employer desk, report experience and demo.

See [team handoffs](docs/TEAM-PROMPTS.md) and the [issue backlog](docs/BACKLOG.md).

## Project Description

An employer enters KZT salaries and a manual demo quote. The browser calculates TAZ amounts and prepares payment requests for review in an external wallet. The optional budget review is designed to share two summary fields after consent and use a separate Testnet payment. See the [architecture and API contract](docs/CONTRACT.md).

## Zcash Integration

The browser prepares [ZIP-321 payment requests](https://zips.z.cash/zip-0321) for [Zingo PC](https://github.com/zingolabs/zingo-pc). Wallets hold their own signing keys and display the recipient list, amounts, shielded route and fee for approval. Payroll data and request text stay in the browser until the employer manually transfers the request to the wallet.

## Installation

Requires Python 3.11+ and Node.js 18+ for the checks. In Windows PowerShell, from the repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r service/requirements-test.txt
```

On macOS or Linux:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r service/requirements-test.txt
```

Use `service/requirements-web.txt` for the minimum server install. The legacy operator CLI has a separate optional dependency in `service/requirements.txt`.

## Running the Project

Start the local application from the repository root:

```powershell
.\.venv\Scripts\python.exe -m uvicorn service.app:app --host 127.0.0.1 --port 8000 --no-access-log
```

On macOS or Linux:

```sh
.venv/bin/python -m uvicorn service.app:app --host 127.0.0.1 --port 8000 --no-access-log
```

Open `http://127.0.0.1:8000/business/payroll`. The local health and capability endpoints are `/api/health` and `/api/config`.

To preview the employer desk without Python packages, run `node dev-server.cjs` and open `http://127.0.0.1:4173/`. This preview serves local assets and disables paid reviews.

Use separate Zingo PC Testnet wallets for an employer and recipients. Prepare one request, open **Wallet → Pay URI** in Zingo PC, and compare the review screen with the payroll. Approve directly in the wallet after verifying the network, shielded route, amounts and fee. Verify individual receipts in the recipient wallets. A separate request is a fallback only after the employer confirms the batch was never broadcast.

The live payroll demo used **Testnet → Custom** with `https://testnet.fastz.cash:443`. See the [wallet runbook](docs/wallet.md) and the [recorded batch evidence](docs/STATUS.md). Use **Check receipts** after the recipients see their confirmed payment histories. The browser compares the entered values locally.

The report flow requires a separate Testnet service wallet and an Overpay developer token. See [paid review setup](docs/review.md) for the address pool, local SQLite ledger, and operator commands. With the default configuration, the report screen previews the exact two-field summary and invoice creation stays disabled. When configured, the server checks the public Overpay listing before issuing an invoice. A local operator verifies the separate receipt before inference is available.
The paid-review API issues a separate 0.001 TAZ Testnet invoice and stores the order in local SQLite. A local operator verifies the receipt in a dedicated Zingo wallet before the buyer can request an Overpay report. The employer desk previews the exact two-field summary before asking for consent. See the [paid review setup and operator commands](docs/review.md) for the address pool, catalog check and Overpay configuration. Unconfigured services return `503 not_configured`.

Optional local saving remembers only the selection of built-in demo employees.

## Testing

```powershell
node test.cjs
node smoke.cjs
.\.venv\Scripts\python.exe -m unittest discover -s service
.\.venv\Scripts\python.exe -m unittest discover -s tests/backend
```

The GitHub Actions workflow runs the same offline checks without wallet or provider credentials. See [verification status](docs/STATUS.md) and [live acceptance scenarios](docs/ACCEPTANCE.md).

## Project Limitations

This is a single-user local Testnet demo. The manual exchange quote is illustrative. Address screening in the browser checks format; Zingo verifies the actual address and route. ZIP-321 text contains recipient addresses and amounts, so keep it local, clear it from the clipboard after use and keep it out of recordings.

The separate Testnet report payment was verified through the operator flow. The first live Overpay order ended without a usable report. See [verification status](docs/STATUS.md) for the evidence to date.

The project uses an AI-generated ChatGPT/Codex starter and subsequent Codex-assisted development. The team built the employer interface, wallet handoff, local receipt matching, and separate report flow. FastAPI and Uvicorn run the local service. Zingo PC is an external wallet.
