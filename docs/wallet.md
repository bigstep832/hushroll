# Zcash Testnet payroll handoff

The payroll desk prepares ZIP-321 text locally. A batch uses the unindexed `address` and `amount` pair for the first recipient and numbered pairs for the rest. Each fallback uses the single-recipient form. `plan` returns eight-decimal TAZ strings and decimal zat strings. It rounds each payment to the nearest zat, with ties upward, then sums the rounded payments. Wallet fees are separate. See [ZIP-321](https://zips.z.cash/zip-0321).

## Browser review

The wallet module exposes `plan.prepareReview(rows, rate)` for the employer desk. It captures the quote, recipient order, addresses and reviewed amounts. It provides exact pre-fee totals as `total_taz` and `total_zats`. Keep the returned object in memory and clear it when an input changes.

Use `review.batchRequest(currentRows, currentRate)` when copying the reviewed batch. For the fallback, first ask the employer to check the wallet history and verify the batch was never broadcast. After explicit confirmation, use `review.fallbackRequest(currentRows, currentRate, index, true)` for one recipient at a time. Both methods reject changed inputs. If the batch status is unknown, stop and reconcile before continuing.

The integrated employer desk uses the snapshot methods when copying requests and clears the fallback list when confirmation is withdrawn.

## Testnet server for the demo

Set **Settings → Wallet → Server → Custom** for the employer and both recipient wallets. Use `https://testnet.fastz.cash:443` for the demonstrated setup. `https://testnet.zec.rocks:443` also returned the confirmed batch in a read-only NU8 chain check. Verify the network is Testnet, the wallet is synced, and the active server is the one you selected.

The team used Custom mode for the successful live run. An earlier server rejected our NU8 transaction with `invalid consensus branch id`. Auto-selected servers have no successful send evidence in this run. If a send fails, inspect History for pending or confirmed transactions before changing servers or retrying.

[Published NU8 Testnet endpoints](https://zakura.com/bonsai-testnet/#endpoints)

## Verify with Zingo PC

1. Install the signed Windows release of [Zingo PC](https://github.com/zingolabs/zingo-pc/releases) or open an existing installation. Record its actual version. Create or open Testnet wallets for an employer and two distinct recipients, and wait for sync. Keep all seeds and keys in the wallets. If funding is needed, the employer can approve a [Testnet faucet](https://fauzec.com/) request for their own wallet.
2. Use two synthetic rows, for example 300 and 600 KZT at a demo quote of 300,000 KZT/TAZ. Import each recipient's wallet-generated `utest1` address locally. The values should be 0.00100000 and 0.00200000 TAZ, for 300,000 zats before fees. Recreate the draft after editing the quote, amount or address.
3. Open the funded Testnet wallet and use **Wallet → Pay URI** (`Ctrl+Shift+P` on Windows). Paste the batch locally. Compare every destination and amount, and check the shielded route, fee and available funds before the owner approves signing and sending. Zingo PC documents multi-recipient ZIP-321 support; the installed build still needs this import and send check. See [Zingo PC documentation](https://github.com/zingolabs/zingo-pc).
4. Wait for confirmation and open each recipient wallet independently. Compare the received amount with its row and verify both receipts refer to the same confirmed transaction before claiming a successful batch.
5. If import is rejected, verify the request never reached broadcast before preparing separate transfers. If the outcome is uncertain, check the employer's transaction history and both recipients before taking any further payment action.

Record timestamp, Testnet, installed wallet version, recipient count, fee and result in [STATUS.md](STATUS.md). Keep addresses, ZIP-321 text, screenshots with private details, seeds and viewing keys out of the repository and recordings.

## Current evidence

Offline tests cover amounts, indexed request fields, the single payment fallback format, rounding, limits, immutable snapshots, edits after review and rejection of fallback without explicit confirmation. Tests use synthetic format strings. Wallet decoding, route review, signing, broadcast and recipient confirmation are pending.
## Scheduled payroll journal

In Payroll, open **Review & Pay All → Plan a scheduled payout**. Check the local time window and fee cap, then download the unsigned JSON if needed. The download contains individual amounts and addresses. Keep it on the employer device. Demo recipients are marked in the file. The cap applies to the draft. A separate immediate handoff to Zingo requires checking the wallet's actual fee.

**Check Custom servers** reads public chain names and heights using the fixed Testnet endpoints and the [lightwalletd protocol](https://github.com/zcash/lightwallet-protocol/blob/main/walletrpc/service.proto). Results are cached for 15 seconds. These heights describe the servers. The employer still checks local wallet sync in Zingo.

Run the offline unit checks from the repository root with `python -m unittest payroll_executor.test_reservations payroll_executor.test_proposal`.

`payroll_executor/reservations.py` provides a local SQLite journal for the dedicated wallet process. Use one journal per employer wallet, outside the repository, with restrictive filesystem permissions. The wallet must generate a fresh random approval tag for each approved instruction and bind it in its own protected store to the exact outputs, Testnet, fee cap and execution window. The journal holds opaque IDs and state, plus the TXID after submission.

The wallet process must hold exclusive access to the wallet, verify the proposal against the approved instruction, and claim a run before attempting submission. On recovery, while holding that same lock, move an unfinished attempt to `needs_reconciliation` and inspect wallet history. The journal provides no signing, scheduling service, provider connection or chain confirmation. Keep automation unavailable until the wallet adapter is verified.

`payroll_executor/proposal.py` checks the actual wallet proposal against the local approval before claiming a run. The adapter must derive the network, sync status, account, input pools, exact external Ironwood receivers, change ownership and fee from the same proposal under the wallet lock. It must never populate those facts using browser assertions or copy them from the intended payment. If Zingolib cannot supply any required fact, stop before claiming. A mismatch does not consume an attempt.

### Native proposal inspection

`payroll_executor/zingolib/inspect.rs` is a read-only inspection step for proposals from the dedicated Testnet wallet. It checks the actual selected input pools, payment indices, outputs, change pool and fee using the types returned by Zingolib. The caller still has to verify wallet sync, hold exclusive access to the approved account and bind the inspected proposal to the stored instruction. A website JSON draft is never an approval.

Compile the inspector in a separate checkout at Zingolib revision `a71bd053d4d5d177d787066d9abaf2552ec1753d`. The example uses the upstream lockfile and runs without loading a wallet. The feature selects runtime Sapling parameters to avoid fetching them during the build.

```powershell
Copy-Item -LiteralPath payroll_executor/zingolib/inspect.rs -Destination ../zingolib-source/crates/zingolib/examples/hushroll_inspect.rs
cargo +stable check --locked --manifest-path ../zingolib-source/Cargo.toml -p zingolib --example hushroll_inspect --features runtime-sapling-params
```

For a live, read-only integration check, take the current height from **Check Custom servers** and pass it as the last argument. Run once with `fastz` and once with `rocks`. For example:

```powershell
cargo +stable run --locked --manifest-path ../zingolib-source/Cargo.toml -p zingolib --example hushroll_inspect --features runtime-sapling-params -- fastz 4765579
```

On Windows, run the build from an x64 Visual Studio 2022 Developer PowerShell if multiple Visual Studio toolchains are installed.

The probe creates a fresh wallet in a temporary directory, syncs it from the selected Testnet indexer and asks Zingolib for a read-only proposal preview. Success requires a completed sync and an explicit insufficient-funds result. This tests the live wallet connection and the empty-wallet rejection. A funded wallet is required to evaluate a successful proposal. The probe does not expose a seed, read an existing wallet, or sign a transaction.

Live check on 2026-12-20, Windows x64, Rust 1.100.1, Zingolib 9.0.0 at the pinned revision above. Both FastZ and zec.rocks synced independent temporary wallets through Testnet block 4,765,651 and scanned 116 blocks each. Both returned insufficient funds at proposal preview. Funded proposal inspection and scheduled execution remain pending.

At this revision, Zingolib can calculate a stored proposal and transmit a calculated transaction separately. This could avoid unattended access to a signing key for a short execution window. Expiry depends on height and consensus branch. Holding a signed transaction is spending authority for that transaction, so this path needs separate lifecycle and cancellation checks before it can be used.
