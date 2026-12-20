"""Offline service-wallet and paid-order recovery checks; no external calls."""

import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

from service.operator import resume_order
from service.review_store import ReviewError, ReviewStore
from service.test_review import ADDRESSES, SUMMARY, FakeOverpay


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.path = Path(root.name) / "orders.db"
        self.store = ReviewStore(self.path)
        self.order = self.store.create(SUMMARY, ADDRESSES)
        self.provider = FakeOverpay()
        self.provider.cap_cents = 25
        self.note = dict(address=ADDRESSES[0], amount=Decimal("0.001"), confirmations=1,
                         pool="orchard", change=False, txid="a" * 64)
        self.tx = dict(txid=self.note["txid"], confirmations=1, blocktime=self.order["created_at"])
        self.chain = "test"
        self.notes = [self.note]
        settings = patch.dict("os.environ", {"HUSHROLL_ZCASH_CLI": "offline-cli"})
        settings.start()
        self.addCleanup(settings.stop)
        rpc = patch("service.wallet_receipt.wallet_rpc", side_effect=self.rpc)
        rpc.start()
        self.addCleanup(rpc.stop)

    def rpc(self, binary, method, *args):
        return {"getblockchaininfo": {"chain": self.chain}, "z_listunspent": self.notes,
                "gettransaction": self.tx}[method]

    def resume(self, cap=None):
        return resume_order(ReviewStore(self.path), self.order["id"], self.provider, cap, 0)

    def test_concurrent_retries_get_the_same_last_address(self):
        def allocate(_):
            return ReviewStore(self.path).create(SUMMARY, ADDRESSES, browser="same-browser")["id"]

        with ThreadPoolExecutor(max_workers=4) as pool:
            ids = list(pool.map(allocate, range(4)))
        self.assertEqual(len(set(ids)), 1)
        self.assertEqual(self.store.recover_browser("same-browser", SUMMARY)["id"], ids[0])
        self.assertIsNone(self.store.recover_browser("other-browser", SUMMARY))

    def test_recover_after_expiry_and_restart(self):
        with patch("service.review_store.time.time", return_value=self.order["expires_at"] + 1):
            self.assertEqual(self.resume()["verification"], "provider_confirmed")
        self.assertEqual(self.provider.posts, 0)
        with self.assertRaises(ReviewError):
            self.resume(24)
        self.assertEqual(self.resume(25)["state"], "generating")
        self.assertEqual(self.resume()["state"], "completed")
        self.assertEqual(self.resume(25)["result_text"], "OFFLINE report")
        self.assertEqual(self.provider.posts, 1)
        self.assertEqual(len(self.store.list_orders()), 1)

    def test_wrong_or_ambiguous_receipts_never_generate(self):
        for changes in ({"amount": Decimal("0.002")}, {"confirmations": 0}, {"change": True}):
            self.notes = [{**self.note, **changes}]
            with self.subTest(changes=changes), self.assertRaises(ReviewError):
                self.resume(25)
        self.notes = [self.note, self.note]
        with self.assertRaises(ReviewError):
            self.resume(25)
        self.notes = [{**self.note, "address": ADDRESSES[1]}]
        self.assertEqual(self.resume(25)["state"], "awaiting_payment")
        self.notes = [self.note]
        self.chain = "main"
        with self.assertRaises(ReviewError):
            self.resume(25)
        self.chain = "test"
        self.tx["blocktime"] = self.order["expires_at"]
        with self.assertRaises(ReviewError):
            self.resume(25)
        self.assertEqual(self.provider.posts, 0)

    def test_wallet_change_after_confirmation_blocks_spending(self):
        self.assertEqual(self.resume()["state"], "payment_confirmed")
        for notes in ([], [self.note, self.note], [{**self.note, "amount": Decimal("0.002")}]):
            self.notes = notes
            with self.assertRaises(ReviewError):
                self.resume(25)
        self.assertEqual(self.provider.posts, 0)
        self.assertEqual(self.store.read(self.order["id"])["txid"], self.note["txid"])
