"""Offline integration tests. Temporary database, synthetic receipts, fake Overpay."""
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from service.receipt_scan import apply_receipts
from service.review_store import ReviewError, ReviewStore
from service.review_worker import tick
from service.test_review import FakeOverpay, SUMMARY, ADDRESSES


class AutomationTests(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.store = ReviewStore(Path(temp) / "orders.db")
        self.provider = FakeOverpay()
        self.provider.model = "offline"
        self.provider.listing_id = "offline-listing"
        self.provider.cap_cents = 2
        self.grant = ("offline", "offline-listing", 2, int(time.time()) + 600)
        self.enterContext(patch.dict("os.environ", {"HUSHROLL_PAYMENT_MODE": "manual"}))

    def create(self, key="x" * 32, grant=True):
        return self.store.create(SUMMARY, ADDRESSES, key, self.grant if grant else None)

    def receive(self, order, zats=100000, confirmed=True):
        record = {"id": order["id"], "txid": "a"*64, "zats": zats,
                  "time": order["created_at"], "confirmed": confirmed}
        apply_receipts(self.store, [order], {"network":"testnet","receipts":[record]})

    def test_concurrent_recovery(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            orders = list(pool.map(lambda _: self.create()["id"], range(2)))
        self.assertEqual(orders[0], orders[1])
        self.assertEqual(self.store.current()["id"], orders[0])
        with self.assertRaises(ReviewError):
            self.create("y"*32)
        with self.assertRaises(ReviewError):
            self.create(grant=False)

    def test_background_result_and_single_charge(self):
        order = self.create()
        self.receive(order, confirmed=False)
        tick(self.store, self.provider)
        self.assertEqual(self.provider.posts, 0)
        self.receive(order)
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(lambda _: tick(self.store, self.provider), range(2)))
        tick(self.store, self.provider)
        self.assertEqual(self.store.current()["state"], "completed")
        self.assertEqual(self.provider.posts, 1)

    def test_overpayment(self):
        order = self.create()
        self.receive(order, 200000)
        tick(self.store, self.provider)
        self.assertEqual(self.store.current()["state"], "payment_exception")
        self.assertEqual(self.provider.posts, 0)

    def test_revocation_and_changed_cap(self):
        order = self.create()
        self.receive(order)
        self.provider.cap_cents = 3
        tick(self.store, self.provider)
        self.provider.cap_cents = 2
        self.store.revoke(order["id"])
        tick(self.store, self.provider)
        self.assertEqual(self.provider.posts, 0)

    def test_legacy_payment_is_never_auto_redeemed(self):
        self.receive(self.create(grant=False))
        tick(self.store, self.provider)
        self.assertEqual(self.provider.posts, 0)

    def test_recovery_keeps_payment_and_reserves_new_provider_session(self):
        from service.operator import rejected_without_charge
        remote = {"fulfillment_status":"rejected","payment_status":"paid","captured_cents":0,"settled_amount_cents":"0.0"}
        self.assertTrue(rejected_without_charge(remote))
        self.assertFalse(rejected_without_charge({**remote, "captured_cents": None}))
        self.assertFalse(rejected_without_charge({**remote, "charged_cents": 1}))
        order = self.create()
        self.receive(order)
        tick(self.store, self.provider)
        self.store.finish(order["id"], "failed", request_key=order["id"])
        self.store.authorize_retry(order["id"], "provider-order-1", self.grant[:3])
        self.assertNotEqual(self.store.provider_session(order["id"]), order["id"])
        self.assertEqual(self.store.current()["txid"], "a"*64)
        with self.assertRaises(ReviewError):
            self.store.authorize_retry(order["id"], "provider-order-1", self.grant[:3])
