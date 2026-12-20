"""Review operator CLI for the same local SQLite database used by FastAPI."""

import argparse
import csv
import json
import sys
import time

from .overpay_review import ProviderError, configured_overpay
from .review_flow import generate_report, refresh_report, retry_failed
from .review_store import ReviewError, configured_store


def resume_order(store, order_id, provider, authorized_cents, wait_seconds):
    deadline = time.monotonic() + wait_seconds
    while True:
        order = refresh_report(store, order_id, provider)
        if order["state"] == "payment_confirmed" and authorized_cents is not None:
            if provider is None or not 0 < provider.cap_cents <= authorized_cents:
                raise ReviewError(400, "authorization_required", "Check the configured spending ceiling.")
            order = generate_report(store, order_id, provider)
        remaining = deadline - time.monotonic()
        if order["state"] not in {"awaiting_payment", "generating"} or remaining <= 0:
            return order
        time.sleep(min(5, remaining))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    show = commands.add_parser("invoice", help="Read the assigned address and amount for wallet verification.")
    show.add_argument("--order-id", required=True)
    confirm = commands.add_parser("confirm", help="Record a receipt independently verified in the operator wallet.")
    confirm.add_argument("--order-id", required=True)
    confirm.add_argument("--txid", required=True)
    confirm.add_argument("--received-zats", required=True, type=int)
    confirm.add_argument("--address", required=True)
    confirm.add_argument("--network", required=True, choices=("testnet",))
    confirm.add_argument("--attest-confirmed", required=True, action="store_true",
                         help="Attest that the separate incoming Testnet payment is confirmed in your wallet.")
    commands.add_parser("orders", help="List existing local order IDs and states for recovery.")
    resume = commands.add_parser("resume", help="Reconcile an existing order and retrieve its report.")
    resume.add_argument("--order-id", required=True)
    resume.add_argument("--wait-seconds", type=int, default=0, help="Poll this existing order for up to N seconds.")
    resume.add_argument("--authorize-cents", type=int, help="Permit one generation up to this many US cents.")
    retry = commands.add_parser("retry", help="Authorize one new credit spend for a verified failed attempt.")
    retry.add_argument("--order-id", required=True)
    retry.add_argument("--failed-provider-id", required=True)
    retry.add_argument("--authorize-cents", required=True, type=int)
    commands.add_parser("export", help="Write local aggregate reconciliation totals as CSV.")
    commands.add_parser("preflight", help="Check public Overpay listing, model and authorization ceiling.")
    retry = commands.add_parser("authorize-retry", help="Verify a rejected zero-charge attempt and authorize one recovery on the paid invoice.")
    retry.add_argument("--order-id", required=True)
    args = parser.parse_args()
    if args.command == "preflight":
        provider = configured_overpay(catalog_only=True)
        if provider is None:
            parser.exit(1, "Set OVERPAY_LISTING_ID, OVERPAY_MODEL and OVERPAY_AUTHORIZATION_CENTS.\n")
        try:
            provider.preflight()
        except ProviderError as exc:
            parser.exit(1, f"{exc}\n")
        print("Overpay catalog verified:", provider.listing_id, provider.model, f"cap {provider.cap_cents} cents")
        return

    try:
        store = configured_store()
        if args.command == "invoice":
            order = store.read(args.order_id)
            if order["state"] == "failed":
                print("Failed provider ID:", order["provider_order_id"])
            print("Network: testnet")
            print("State:", order["state"])
            print("Assigned address:", order["service_address"])
            print("Expected zats:", order["expected_zats"])
        elif args.command == "authorize-retry":
            order = store.read(args.order_id)
            provider = configured_overpay()
            if not provider or order["state"] != "failed" or not order["provider_order_id"]:
                parser.exit(1, "No eligible failed provider order.\n")
            try:
                provider.preflight()
                remote = provider.read(order["provider_order_id"])
            except ProviderError:
                parser.exit(1, "Existing provider order could not be verified.\n")
            if not rejected_without_charge(remote):
                parser.exit(1, "The provider did not verify rejection and zero capture.\n")
            print("Already paid in Testnet. Summary to share:",
                  json.dumps({"change_pct": order["change_pct"], "over_budget": bool(order["over_budget"])}))
            print("One Overpay call:", provider.model, "listing", provider.listing_id, "maximum cents", provider.cap_cents)
            if input("Type AUTHORIZE to allow one attempt within five minutes: ") != "AUTHORIZE":
                parser.exit(1, "Cancelled.\n")
            store.authorize_retry(args.order_id, order["provider_order_id"], (provider.model, provider.listing_id, provider.cap_cents))
            print("Recovery authorized. Run the review worker to process it.")
        elif args.command == "confirm":
            order = store.confirm(args.order_id, txid=args.txid, received_zats=args.received_zats,
                                  address=args.address, network=args.network)
            print(order["state"], order["verification"])
        elif args.command == "orders":
            for row in store.list_orders():
                print(row["id"], row["state"])
        elif args.command == "retry":
            order = retry_failed(store, args.order_id, configured_overpay(),
                                 args.failed_provider_id, args.authorize_cents)
            print(order["state"])
        elif args.command == "resume":
            order = resume_order(store, args.order_id, configured_overpay(), args.authorize_cents, args.wait_seconds)
            print(order["state"])
            if order["state"] == "completed":
                print(order["result_text"])
        else:
            writer = csv.writer(sys.stdout)
            writer.writerow(("state", "orders", "verified_zats"))
            writer.writerows(store.accounting())
    except ReviewError as exc:
        parser.exit(1, f"{exc.code}: {exc}\n")


def rejected_without_charge(remote):
    from decimal import Decimal, InvalidOperation
    if remote.get("fulfillment_status") != "rejected" or remote.get("payment_status") != "paid":
        return False
    try:
        return all(Decimal(str(remote.get(field))) == 0 for field in ("settled_amount_cents", "captured_cents")) and (
            "charged_cents" not in remote or Decimal(str(remote["charged_cents"])) == 0)
    except InvalidOperation:
        return False


if __name__ == "__main__":
    main()
