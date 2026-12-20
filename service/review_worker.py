"""Local worker for explicitly authorized inference and read-only reconciliation."""
import argparse
import os
import subprocess
import time

from .overpay_review import configured_overpay
from .review_flow import generate_report, refresh_report
from .review_store import ReviewError, configured_store
from .receipt_scan import scan_waiting


def tick(store, provider):
    if os.getenv("HUSHROLL_PAYMENT_MODE") == "wallet_scan":
        try:
            scan_waiting(store)
        except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
            print("Service wallet verification unavailable.", flush=True)
            return
    for row in store.pending_work():
        try:
            if row["state"] == "payment_confirmed":
                generate_report(store, row["id"], provider, automated=True)
            else:
                refresh_report(store, row["id"], provider)
        except ReviewError as exc:
            print("Review processing paused:", exc.code, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    store = configured_store()
    provider = configured_overpay()
    if provider is None:
        parser.exit(1, "Configure the local Overpay environment first.\n")
    while True:
        tick(store, provider)
        if args.once:
            return
        time.sleep(15)


if __name__ == "__main__":
    main()
