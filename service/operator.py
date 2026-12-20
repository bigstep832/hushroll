"""Review operator CLI for the same local SQLite database used by FastAPI."""

import argparse
import csv
import json
import sys

from .overpay_review import ProviderError, configured_overpay
from .review_store import ReviewError, configured_store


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
