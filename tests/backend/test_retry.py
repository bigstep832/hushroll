"""Offline retries with synthetic wallet receipts and a fake Overpay buyer."""
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock

from service.overpay_review import ProviderError
from service.review_flow import generate_report, refresh_report, retry_failed
from service.review_store import ReviewError, ReviewStore, public_order
from service.test_review import ADDRESSES, SUMMARY, DELIVERED, PROVIDER_ORDER

FAILED = dict(PROVIDER_ORDER, fulfillment_status="failed")
NEXT = dict(PROVIDER_ORDER, id="next-attempt")


class RetryTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.path = Path(root.name) / "reviews.db"
        self.store = ReviewStore(self.path)
        self.order_id = self.store.create(SUMMARY, ADDRESSES, "browser")["id"]
        self.store.confirm(self.order_id, address=ADDRESSES[0], network="testnet",
                           txid="b" * 64, received_zats=100000)
        self.provider = Mock(cap_cents=5)
        self.provider.place.return_value = FAILED
        self.original = generate_report(self.store, self.order_id, self.provider)
        self.provider.read.return_value = FAILED
        self.provider.place.return_value = NEXT

    def retry(self, cap=5):
        return retry_failed(ReviewStore(self.path), self.order_id, self.provider, FAILED["id"], cap)

    def test_requires_new_authorization_and_verified_failure(self):
        for cap in (None, 0, 4):
            with self.assertRaises(ReviewError):
                self.retry(cap)
        for response in (DELIVERED, PROVIDER_ORDER, dict(FAILED, id="other")):
            self.provider.read.return_value = response
            with self.assertRaises(ReviewError):
                self.retry()
        self.provider.read.side_effect = ProviderError()
        with self.assertRaises(ReviewError):
            self.retry()
        self.assertEqual(generate_report(self.store, self.order_id, self.provider)["state"], "failed")
        self.assertEqual(self.provider.place.call_count, 1)

    def test_concurrent_retries_and_late_results(self):
        def attempt(_):
            try:
                return self.retry()["state"]
            except ReviewError as exc:
                return exc.code

        with ThreadPoolExecutor(max_workers=4) as pool:
            states = list(pool.map(attempt, range(4)))
        self.assertEqual(states.count("generating"), 1)
        self.assertEqual(states.count("retry_conflict"), 3)
        self.assertEqual(self.provider.place.call_count, 2)
        self.store.finish(self.order_id, "failed", request_key=self.order_id)
        self.store.mark_uncertain(self.order_id, request_key=self.order_id)
        recovered = self.store.recover("browser", SUMMARY)
        self.assertEqual(recovered["state"], "generating")
        self.assertEqual(recovered["provider_order_id"], NEXT["id"])
        self.assertIsNone(public_order(recovered)["payment_uri"])
        for field in ("id", "txid", "received_zats", "service_address", "verification", "confirmed_at"):
            self.assertEqual(recovered[field], self.original[field])
        self.assertEqual(len(self.store.list_orders()), 1)

    def test_timeout_reconciles_only_the_new_session(self):
        self.provider.place.side_effect = ProviderError()
        attempt = self.retry()
        self.assertEqual(attempt["state"], "needs_reconciliation")
        self.assertNotEqual(attempt["request_key"], self.order_id)
        with self.assertRaises(ReviewError):
            self.retry()
        self.provider.find.return_value = FAILED["id"]
        with self.assertRaises(ReviewError):
            refresh_report(self.store, self.order_id, self.provider)
        self.provider.find.return_value = NEXT["id"]
        self.provider.read.return_value = dict(DELIVERED, id=NEXT["id"])
        final = refresh_report(ReviewStore(self.path), self.order_id, self.provider)
        self.provider.find.assert_called_with(attempt["request_key"])
        self.assertEqual(final["state"], "completed")
        self.assertEqual(self.provider.place.call_count, 2)

    def test_previous_consent_cannot_be_replayed_after_a_second_failure(self):
        self.provider.place.return_value = dict(NEXT, fulfillment_status="failed")
        self.assertEqual(self.retry()["state"], "failed")
        with self.assertRaises(ReviewError):
            self.retry()
        self.assertEqual(self.provider.place.call_count, 2)
    def test_legacy_retry_migration(self):
        with sqlite3.connect(self.path) as db:
            self.addCleanup(db.close)
            db.execute("DROP TABLE review_retries")
            db.execute("CREATE TABLE review_retries (order_id TEXT PRIMARY KEY, rejected_provider_id TEXT UNIQUE NOT NULL, session_id TEXT UNIQUE NOT NULL, authorized_at INTEGER NOT NULL)")
            db.execute("UPDATE review_attempts SET cap=25 WHERE order_id=?", (self.order_id,))
            db.execute("INSERT INTO review_retries VALUES (?, ?, ?, ?)", (self.order_id, "legacy-provider", "legacy-session", 1))
        self.assertEqual(self.store.read(self.order_id)["request_key"], "legacy-session")
        with sqlite3.connect(self.path) as db:
            self.addCleanup(db.close)
            row = db.execute("SELECT previous_provider_id, request_key, authorized_cents FROM review_retries").fetchone()
        self.assertEqual(row, ("legacy-provider", "legacy-session", 25))