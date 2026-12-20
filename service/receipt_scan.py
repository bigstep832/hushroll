"""Verify incoming payments using the operator's local viewing-only scanner."""
import json
import os
import subprocess
from pathlib import Path

from .review_store import WEB_ROOT, ReviewError
from .wallet_network import network_status


def scanner_path():
    files = []
    for name in ("HUSHROLL_RECEIPT_SCANNER", "HUSHROLL_REPORT_UFVK_FILE"):
        path = Path(os.environ.get(name, ""))
        if not path.is_absolute() or not path.is_file() or WEB_ROOT in path.resolve().parents:
            return None
        files.append(path)
    birthday = os.environ.get("HUSHROLL_REPORT_BIRTHDAY", "")
    return files[0] if birthday.isascii() and birthday.isdecimal() and int(birthday) > 0 else None


def apply_receipts(store, orders, report):
    if report.get("network") != "testnet" or not isinstance(report.get("receipts"), list):
        raise ValueError("Invalid scan result")
    for order in orders:
        matches = [record for record in report["receipts"] if record["id"] == order["id"]]
        if not matches:
            if order["verification"] == "wallet_verified":
                store.flag_payment(order["id"])
            continue
        if len(matches) != 1 or matches[0]["zats"] != order["expected_zats"]:
            store.flag_payment(order["id"])
            continue
        receipt = matches[0]
        if receipt["confirmed"] is not True:
            if order["verification"] == "wallet_verified":
                store.flag_payment(order["id"])
            continue
        if not order["created_at"] <= receipt["time"] < order["expires_at"]:
            store.flag_payment(order["id"])
            continue
        try:
            store.confirm(order["id"], txid=receipt["txid"], received_zats=receipt["zats"],
                          address=order["service_address"], network="testnet", verification="wallet_verified")
        except ReviewError:
            store.flag_payment(order["id"])


def scan_waiting(store):
    orders = store.waiting()
    if not orders:
        return
    scanner = scanner_path()
    if scanner is None:
        raise ValueError("Local receipt scanner is not configured")
    servers = network_status()["servers"]
    if len(servers) != 2 or any(s["status"] != "testnet" for s in servers):
        raise ValueError("Testnet reference unavailable")
    if servers[0]["branch"] != servers[1]["branch"] or abs(servers[0]["height"] - servers[1]["height"]) > 5:
        raise ValueError("Testnet indexers disagree")
    payload = {"tip": max(s["height"] for s in servers),
               "invoices": [{"id": o["id"], "address": o["service_address"]} for o in orders]}
    # Only the UFVK path and birthday are required by the native tool.
    env = {key: value for key, value in os.environ.items() if key.upper() in
           ("SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "HUSHROLL_REPORT_UFVK_FILE", "HUSHROLL_REPORT_BIRTHDAY")}
    result = subprocess.run([str(scanner)], input=json.dumps(payload), text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, timeout=130, check=True, env=env)
    apply_receipts(store, orders, json.loads(result.stdout))
