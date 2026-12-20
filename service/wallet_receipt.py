"""Read confirmed receipts from an explicitly configured local Testnet service wallet."""

import json
import os
import re
import subprocess
from decimal import Decimal

from .review_store import ReviewError


def wallet_rpc(binary, *args):
    try:
        result = subprocess.run(
            [binary, "-testnet", "-rpcconnect=127.0.0.1", *args],
            capture_output=True, check=True, timeout=12,
        )
        return json.loads(result.stdout, parse_float=Decimal)
    except (OSError, subprocess.SubprocessError, ValueError):
        raise ReviewError(503, "wallet_unavailable", "Could not read the Testnet service wallet.") from None


def reconcile_receipt(store, order):
    binary = os.environ.get("HUSHROLL_ZCASH_CLI")
    recheck = order["verification"] == "provider_confirmed"
    if recheck and not binary:
        raise ReviewError(503, "wallet_unavailable", "Reconnect the service wallet to verify this receipt.")
    if not recheck and (not binary or order["state"] not in {"awaiting_payment", "expired"}):
        return order
    chain = wallet_rpc(binary, "getblockchaininfo")
    if not isinstance(chain, dict) or chain.get("chain") != "test":
        raise ReviewError(503, "wrong_network", "The service wallet must use Testnet.")
    address = order["service_address"]
    notes = wallet_rpc(binary, "z_listunspent", "1", "9999999", "true", json.dumps([address]))
    if not isinstance(notes, list) or not all(isinstance(note, dict) for note in notes):
        raise ReviewError(502, "invalid_receipt", "Unexpected service wallet response.")
    received = [note for note in notes if note.get("address") == address]
    if not received and not recheck:
        return order
    if len(received) != 1:
        raise ReviewError(409, "ambiguous_receipt", "Multiple notes require operator reconciliation.")
    note = received[0]
    txid = note.get("txid")
    if (note.get("pool") not in ("orchard", "sapling") or note.get("change") is not False
            or type(note.get("confirmations")) is not int or note["confirmations"] < 1
            or type(note.get("amount")) not in (Decimal, int)
            or note["amount"] != Decimal(order["expected_zats"]).scaleb(-8)
            or not isinstance(txid, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", txid)):
        raise ReviewError(409, "receipt_mismatch", "The wallet receipt does not match this invoice.")
    tx = wallet_rpc(binary, "gettransaction", txid)
    if (not isinstance(tx, dict) or tx.get("txid") != txid
            or type(tx.get("confirmations")) is not int or tx["confirmations"] < 1
            or type(tx.get("blocktime")) is not int):
        raise ReviewError(409, "unconfirmed_receipt", "A confirmed wallet transaction is required.")
    if recheck:
        if (order["txid"] != txid.lower()
                or not order["created_at"] <= tx["blocktime"] < order["expires_at"]):
            raise ReviewError(409, "receipt_mismatch", "The original receipt could not be verified.")
        return order
    return store.confirm(order["id"], txid=txid, received_zats=order["expected_zats"],
                         address=address, network="testnet", wallet_blocktime=tx["blocktime"])
