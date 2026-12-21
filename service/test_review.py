"""OFFLINE tests. Addresses and receipts are synthetic. Overpay never receives a request."""

import json
import os
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path
from threading import Event
from unittest.mock import patch

from service.overpay_review import Overpay, ProviderError, configured_overpay, interpret_order
from service.review_flow import generate_report, refresh_report
from service.review_store import FEE_ZATS, ORDER_LIFETIME, POST_GRACE, ReviewError, ReviewStore, public_order

ADDRESSES = ("utest1" + "a" * 60, "utest1" + "c" * 60)
SUMMARY = {"change_pct": 5, "over_budget": False}
PROVIDER_ORDER = {"id": "provider-order-1", "fulfillment_status": "processing", "payment_status": "paid"}
DELIVERED = {
    **PROVIDER_ORDER,
    "fulfillment_status": "delivered",
    "delivered_content": '{"description":"OFFLINE report","model":"fake-model"}',
    "settled_amount_cents": Decimal("0.012"),
}


class FakeOverpay:
    def __init__(self):
        self.posts = 0
        self.timeout = False
        self.started = Event()
        self.release = Event()
        self.release.set()

    def preflight(self):
        pass

    def place(self, order):
        self.posts += 1
        self.started.set()
        if not self.release.wait(5) or self.timeout:
            raise ProviderError()
        return PROVIDER_ORDER

    def find(self, session):
        return PROVIDER_ORDER["id"]

    def read(self, identifier):
        if identifier != PROVIDER_ORDER["id"]:
            raise ProviderError()
        return DELIVERED


class ReviewFlowTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "review.db"
        self.store = ReviewStore(self.path)
        self.provider = FakeOverpay()

    def order(self):
        return self.store.create(SUMMARY, ADDRESSES)

    def confirm(self, order, **changes):
        return self.store.confirm(order["id"], **{
            "txid": "a" * 64, "received_zats": FEE_ZATS, "address": order["service_address"],
            "network": "testnet", **changes,
        })

    def test_invoice_allocation_is_atomic_and_never_reuses_address(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = pool.map(lambda _: self.order(), range(2))
        self.assertNotEqual(first["service_address"], second["service_address"])
        self.assertEqual(public_order(first)["payment_uri"],
                         f'zcash:?address={first["service_address"]}&amount=0.00100000')
        with self.assertRaisesRegex(ReviewError, "No unused"):
            self.order()

    def test_receipt_binding_and_case_insensitive_replay(self):
        order = self.order()
        for changes in ({"received_zats": FEE_ZATS - 1}, {"received_zats": FEE_ZATS + 1},
                        {"network": "mainnet"}, {"address": "wrong"}, {"txid": "bad"}):
            with self.subTest(changes=changes), self.assertRaises(ReviewError):
                self.confirm(order, **changes)
        self.assertEqual(self.store.read(order["id"])["state"], "awaiting_payment")
        confirmed = self.confirm(order)
        self.assertEqual(confirmed["verification"], "operator_verified")
        self.assertEqual(self.confirm(order, txid="A" * 64)["confirmed_at"], confirmed["confirmed_at"])
        with self.assertRaises(ReviewError) as error:
            self.confirm(self.order(), txid="A" * 64)
        self.assertEqual(error.exception.code, "reused_payment")
        self.assertEqual([tuple(row) for row in self.store.accounting()],
                         [("awaiting_payment", 1, 0), ("payment_confirmed", 1, FEE_ZATS)])

    def test_unpaid_and_expired_orders_never_generate(self):
        with patch("service.review_store.time.time", return_value=1_000_000):
            order = self.order()
            with self.assertRaises(ReviewError) as error:
                generate_report(self.store, order["id"], self.provider)
            self.assertEqual(error.exception.code, "payment_required")
        with patch("service.review_store.time.time", return_value=1_000_000 + ORDER_LIFETIME):
            with self.assertRaisesRegex(ReviewError, "invoice is closed"):
                self.confirm(order)
            self.assertEqual(self.store.read(order["id"])["state"], "expired")
            self.assertIsNone(public_order(self.store.read(order["id"]))["payment_uri"])
        self.assertEqual(self.provider.posts, 0)

    def test_concurrent_generate_reserves_one_paid_call_and_result_survives_restart(self):
        order = self.order()
        order_id = order["id"]
        self.confirm(order)
        self.provider.release.clear()
        with ThreadPoolExecutor(max_workers=1) as pool:
            first = pool.submit(generate_report, self.store, order_id, self.provider)
            try:
                self.assertTrue(self.provider.started.wait(3))
                second = generate_report(self.store, order_id, self.provider)
                self.assertEqual(second["state"], "generating")
                self.assertEqual(self.provider.posts, 1)
            finally:
                self.provider.release.set()
            self.assertEqual(first.result(timeout=3)["provider_order_id"], PROVIDER_ORDER["id"])
        restarted = ReviewStore(self.path)
        self.assertEqual(refresh_report(restarted, order_id, self.provider)["state"], "completed")
        result = generate_report(restarted, order_id, self.provider)
        self.assertEqual(result["result_text"], "OFFLINE report")
        self.assertEqual(result["charged_cents"], "0.012")
        self.assertEqual(self.provider.posts, 1)

    def test_timeout_reconciles_by_session_without_retrying_post(self):
        order = self.order()
        self.confirm(order)
        self.provider.timeout = True
        self.assertEqual(generate_report(self.store, order["id"], self.provider)["state"], "needs_reconciliation")
        self.assertEqual(generate_report(self.store, order["id"], self.provider)["state"], "needs_reconciliation")
        self.assertEqual(refresh_report(self.store, order["id"], self.provider)["state"], "completed")
        self.assertEqual(self.provider.posts, 1)

    def test_stale_reservation_after_restart_reconciles_without_posting(self):
        order = self.order()
        self.confirm(order)
        with patch("service.review_store.time.time", return_value=1_000_000):
            self.store.reserve(order["id"])
        with patch("service.review_store.time.time", return_value=1_000_000 + POST_GRACE):
            restarted = ReviewStore(self.path)
            self.assertEqual(refresh_report(restarted, order["id"], self.provider)["state"], "completed")
        self.assertEqual(self.provider.posts, 0)

    def test_terminal_state_survives_a_concurrent_late_status(self):
        order = self.order()
        self.confirm(order)
        generate_report(self.store, order["id"], self.provider)
        refresh_report(self.store, order["id"], self.provider)
        self.assertEqual(self.store.finish(order["id"], "failed", request_key=order["id"])["state"], "completed")
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM review_orders").fetchone()[0], 1)


class OverpayTests(unittest.TestCase):
    def test_catalog_check_does_not_need_or_load_a_token(self):
        settings = {"OVERPAY_LISTING_ID": "test-listing", "OVERPAY_MODEL": "example-model",
                    "OVERPAY_AUTHORIZATION_CENTS": "2"}
        with patch.dict(os.environ, settings, clear=True):
            self.assertIsNone(configured_overpay())
            self.assertEqual(configured_overpay(catalog_only=True).cap_cents, 2)
        with patch.dict(os.environ, {**settings, "OVERPAY_TOKEN": "test-token"}, clear=True):
            catalog = configured_overpay(catalog_only=True)
            self.assertEqual(catalog.token, "")
            with self.assertRaisesRegex(ProviderError, "authentication"):
                catalog.read("existing-order")

    def test_documented_order_status_and_subcent_charge(self):
        self.assertIsNone(interpret_order(PROVIDER_ORDER))
        self.assertEqual(interpret_order({**PROVIDER_ORDER, "fulfillment_status": "rejected"}), ("failed",))
        self.assertEqual(interpret_order(DELIVERED), ("completed", "OFFLINE report", "fake-model", "0.012"))
        rejection = {**DELIVERED, "delivered_content": '{"reason_code":"authorization_too_low"}'}
        self.assertEqual(interpret_order(rejection), ("failed",))
        for content in ("bad JSON", '{"description":""}', '{"description":42}'):
            with self.subTest(content=content), self.assertRaises(ProviderError):
                interpret_order({**DELIVERED, "delivered_content": content})

    def test_paid_payload_is_capped_and_has_exact_summary(self):
        provider = Overpay("test-token", "test-listing", "openai/gpt-5-mini", 2)
        with patch.object(provider, "_request", return_value=PROVIDER_ORDER) as request:
            provider.place({"id": "local-order", "request_key": "attempt-2", "txid": "private", "service_address": "private", **SUMMARY})
        payload = request.call_args.kwargs["payload"]
        self.assertEqual(payload["authorization_cents"], 2)
        self.assertEqual(payload["client_session_id"], "attempt-2")
        self.assertEqual(payload["pay"], "merchant_credits")
        self.assertEqual(payload["client_session_id"], request.call_args.kwargs["idempotency_key"])
        note = json.loads(payload["buyer_note"])
        self.assertEqual(set(note), {"model", "prompt"})
        self.assertEqual(json.loads(note["prompt"].rsplit("Data ", 1)[1]), SUMMARY)
        self.assertNotIn("local-order", note["prompt"])
        self.assertNotIn("private", note["prompt"])

    def test_preflight_rejects_fixed_price_and_checks_model_ceiling(self):
        listing = {"id": "test-listing", "pricing_mode": "metered", "variant_field": "model",
                   "variants": [{"key": "openai/gpt-5-mini", "min_authorization_cents": 2}]}
        provider = Overpay("test-token", "test-listing", "openai/gpt-5-mini", 2)
        with patch.object(provider, "_request", return_value=listing) as request:
            provider.preflight()
            request.assert_called_once_with("/listings/test-listing", authenticated=False)
        for invalid in ({**listing, "pricing_mode": "fixed"},
                        {**listing, "variants": [{"key": "another-model"}]},
                        {**listing, "variants": [{"key": provider.model, "min_authorization_cents": 3}]}):
            with self.subTest(invalid=invalid), patch.object(provider, "_request", return_value=invalid):
                with self.assertRaises(ProviderError):
                    provider.preflight()
