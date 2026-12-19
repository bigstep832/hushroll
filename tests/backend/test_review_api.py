"""OFFLINE API contract tests with a temporary DB and fake Overpay."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from service.app import ORIGIN, app
from service.overpay_review import ProviderError
from service.review_store import configured_store
from service.test_review import ADDRESSES, SUMMARY, FakeOverpay


class ReviewApiTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        addresses = root / "addresses.txt"
        addresses.write_text("\n".join(ADDRESSES), encoding="ascii")
        env = patch.dict(os.environ, {
            "HUSHROLL_DB_PATH": str(root / "review.db"),
            "HUSHROLL_SERVICE_ADDRESSES_FILE": str(addresses),
            "HUSHROLL_NETWORK": "testnet",
            "HUSHROLL_PAYMENT_MODE": "manual",
        })
        env.start()
        self.addCleanup(env.stop)
        self.provider = FakeOverpay()
        provider = patch("service.app.configured_overpay", return_value=self.provider)
        provider.start()
        self.addCleanup(provider.stop)
        self.client = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
        self.addCleanup(self.client.close)

    def test_unconfigured_or_unverified_provider_does_not_issue_invoice(self):
        body = {"summary": SUMMARY, "consent": True}
        with patch("service.app.configured_overpay", return_value=None):
            response = self.client.post("/api/review/orders", json=body)
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json()["error"]["code"], "not_configured")
        with patch.object(self.provider, "preflight", side_effect=ProviderError):
            response = self.client.post("/api/review/orders", json=body)
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json()["error"]["code"], "provider_unavailable")
        self.assertEqual(configured_store().accounting(), [])
        self.assertEqual(self.provider.posts, 0)

    def test_paid_review_through_real_routes(self):
        config = self.client.get("/api/config").json()
        self.assertTrue(config["payments_configured"])
        self.assertTrue(config["inference_configured"])
        created = self.client.post("/api/review/orders", json={"summary": SUMMARY, "consent": True})
        self.assertEqual(created.status_code, 200)
        order = created.json()
        self.assertEqual(order["state"], "awaiting_payment")
        self.assertTrue(order["payment_uri"].startswith("zcash:?address="))
        self.assertTrue(order["payment_uri"].endswith("&amount=0.00100000"))
        path = "/api/review/orders/" + order["id"]
        self.assertEqual(self.client.get(path).json(), order)
        self.assertEqual(self.client.post(path + "/refresh", json={}).json(), order)
        self.assertEqual(self.client.post(path + "/generate", json={}).json()["error"]["code"], "payment_required")
        self.assertEqual(self.client.post(path + "/refresh", json={"paid": True}).status_code, 422)
        self.assertEqual(self.client.get(path + "/result").status_code, 400)

        store = configured_store()
        address = store.read(order["id"])["service_address"]
        store.confirm(order["id"], txid="b" * 64, received_zats=100_000, address=address, network="testnet")
        confirmed = self.client.post(path + "/refresh", json={}).json()
        self.assertEqual(confirmed["verification"], "operator_verified")
        self.assertIsNone(confirmed["payment_uri"])
        self.assertEqual(self.client.post(path + "/generate", json={}).json()["state"], "generating")
        self.assertEqual(self.client.post(path + "/generate", json={}).json()["state"], "generating")
        self.assertEqual(self.client.post(path + "/refresh", json={}).json()["state"], "completed")
        response = self.client.get(path + "/result")
        self.assertEqual(response.json(), {"id": order["id"], "text": "OFFLINE report",
                                           "model": "fake-model", "charged_cents": 0.012})
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(self.provider.posts, 1)
        self.assertEqual(self.client.get("/api/review/orders/unknown").status_code, 404)
